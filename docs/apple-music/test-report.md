# Apple Music 接入 · 测试报告

> 执行日期：2026-12-03 · 机器：macOS 27.2.1（arm64）· Node：随 Harness 的 `DSH_NODE_EXECUTABLE` / 系统 node · 全部命令在仓库根目录执行，exit code 0

## 1. 命令与结果

| 命令 | 覆盖 | 结果 |
|---|---|---|
| `node tests/apple-sync-test.mjs` | 本次新增（6 组 / 48 项，见下） | **48 / 48 通过** |
| `node scripts/client-render-smoke.mjs` | 真实加载 client 的渲染冒烟（设置页 / 喜欢页 / 歌单 / 历史等） | **447 / 447 通过**（原 435，新增 12 项 Apple 块） |
| `node tests/packaging-check.mjs` | files 白名单、locale、icon、package.json | 16 / 16 |
| `node tests/liked-sync-test.mjs` · `tests/liked-sync-client-test.mjs` | 既有网易云 / QQ 同步（回归） | 31 / 31 · 21 / 21 |
| `node tests/ingest*.mjs` · `tests/match-test.mjs` · `tests/source-scan-test.mjs` · `tests/download-service-client-test.mjs` · `tests/icon-route-test.mjs` · `tests/download-queue-test.mjs` · `tests/verify-rank-test.mjs` | 既有入库 / 匹配 / 音源扫描 / 下载（回归） | 全部通过 |
| `node --test tests/binary-resolver-test.mjs tests/bundled-spotify-sync-test.mjs tests/client-diagnostic-routes-test.mjs tests/cold-start-sections-test.mjs tests/download-resilience-test.mjs tests/lock-and-sync-discovery-test.mjs tests/media-core-search-test.mjs tests/new-releases-refresh-test.mjs tests/platform-verify-test.mjs` | 既有 node:test 脚本（回归） | fail 0 |

## 2. `tests/apple-sync-test.mjs` 明细（48 项）

| 组 | 项 | 关键断言 |
|---|---|---|
| ① 文件导入解析 | 6 | RFC4180 CSV（BOM / CRLF / 引号内逗号 / `Yes`-`No`-`Y`）；`Play Activity` / `Track Play History` 被拒绝 `history-only`；`Library Activity.json` 递归提取；本插件导出 `.dsh-music.json` 优先且 `complete:true`；坏文件返回 errors |
| ② Music.app 输出解析 | 6 | `\x1f` / `\x1e` 分隔 fixture；`Application isn't running (-600)` → `not-running`；30 个语言的收藏歌单名识别；非 darwin 不 spawn |
| ③ 书签脚本（vm 沙箱跑真实 `pageMain`） | 4 | 假 `MusicKit` 返回 `tags:['favorited']` 歌单 + 重复曲目 + catalog isrc → `progress / batch / done` 序列正确、去重正确、ISRC 取数组首项；未登录 → `error: unauthorized`；无会话 → 先 `POST /session`；本机不通 → 走下载；静态断言脚本不含 `cookie / media-user-token / developerToken` |
| ④ 同步编排（真实 `createLikes` + 内存 storage） | 20 | createSession / checkOrigin / ingest；去重；**重复同步新增 = 0**；取消收藏只解绑并收起纯 Apple 新建条目、不进 removed；不完整快照 `removed = 0`；跨平台（网易云来源保留）；native 路径；文件路径；错误只写 `lastError`；歌单新增 / 修改 / 删除识别与不完整保留旧歌单；`clearCache`；`disconnect` 解除全部来源；状态持久化；**10 000 首 ≤ 3 s**；200 001 首 → 413；`bookmarkOnly` 会话 |
| ⑤ HTTP 路由（fake `webServer.register` + 原生风格 req/res） | 8 | 9 条路由注册；405；`OPTIONS` → 204 + CORS 头；evil / 缺 Origin → 403 且无 ACAO；端到端 `session → ingest → done`；坏 JSON 400；未知会话 401；超大 413；`/sync` `/refresh` `/clear-cache` `/disconnect` `/playlists` |
| ⑥ 客户端服务（vm 沙箱加载真实 client） | 4 | `prepareWeb / copyScript`；轮询结束 → `result`，脚本出错 → `error` 且 `result === null`；`syncNative / importFiles / togglePlaylists / clearCache / disconnect`；`ensureBookmark()` 只发 `{kind:'all', bookmarkOnly:true}` 且幂等；字典键 ≥ 80（zh + en） |

## 3. 验收对照

| 验收项 | 目标 | 实测 |
|---|---|---|
| 开发者会员 / 付费 API / 固定服务器费用 | 0 | 0（无任何外购依赖，无新 npm 依赖） |
| 目标平台 | macOS / Windows / Linux | macOS 实机通过；Windows / Linux **未实机验证**（同一脚本与路由，见 compatibility.md） |
| 收藏同步完整率（受控测试） | 100% | vm 沙箱 + 编排测试：分页、去重、ISRC 补全均 100%（**真实订阅账号未验证**） |
| 重复同步新增重复记录 | 0 | 0（断言 `added === 0` 于第二次同步） |
| 未完整同步导致误删 | 0 | 0（`complete:false` → 不解除任何关系，断言通过） |
| 其他平台收藏关系误删 | 0 | 0（`sources.netease` 保留断言通过） |
| 敏感认证凭证泄露 | 0 | 脚本不含凭据字段（静态断言）；落盘文件只含元数据 |
| 大规模收藏 | 10 000 首 | 10 000 首 ≤ 3 s 通过；200 000 首上限 |
| 网络异常恢复 | 已有数据不丢失 | `error` / 无 `done` → 只写 `lastError`，`likes.json` 不动 |
| 自动化测试 | 全部通过 | 全部通过（含既有回归） |
| 用户界面 | 符合现有设计系统 | 复用 `ProviderRow / Steps / ImportResult / dshm-chipbtn`，全部 `--dsw-alias-*` 令牌；渲染冒烟 447 项 |

## 4. 实机验证（运行中的 Harness）

- `plugin_manager install_bundle` → `application: applied`，`@vicyangorg/dsh-music 0.8.16`（开发期编号 0.9.0）。
- `GET /dsh-music/api/apple-music/status` → `enabled / platform darwin / native running:true automation:true`。
- `OPTIONS /session`（`Origin: https://music.apple.com`）→ 204 + `access-control-allow-origin` / methods / headers / `access-control-allow-private-network: true` / `max-age: 600`；evil Origin → 403 且无 ACAO。
- `POST /session {"kind":"all"}` → 返回 `session / expiresAt / script / copy / bookmark`；bookmark 不含凭据字样。
- `POST /ingest`（未知会话）→ 401 `ESESSION`；既有 `/liked-sync/status` 不受影响。
- `createAppleMusicNative({})` 真实调用：`favorites()` 2 首（本机 ♥），`playlists()` 1 个，耗时 612 ms。

## 5. 未覆盖 / 标记为未验证

- 真实 Apple Music 订阅账号下的网页回传（Favorite Songs 的 `tags`、分页上限、区域差异）。
- 订阅账号在 macOS Music.app 中的「喜爱的歌曲」播放列表。
- privacy.apple.com 导出文件的真实列名与「取消喜欢」记录形态。
- Windows / Linux 实机；Chrome 各版本 PNA 行为；Safari / Firefox 书签行为。
- 未对用户真实 `likes.json` 做导入（避免污染真实「我喜欢」）；第一次真实使用即是在用户数据上的首次验证。

## 6. 补遗（2026-12-03 下午 · 深度验证）

§4 的实机验证只打到了 `status / OPTIONS / session / ingest-401`，**没有真正执行过一次同步写盘**，因此漏掉了阻断级缺陷：`storage.writeJson` 不建父目录，而 Apple 状态文件在 `<dataDir>/apple-music/` 子目录 → 运行中的 Harness 点「立即同步」实际返回 **500 ENOENT**（`lastError` 落在 status 里）。同一次深度验证还发现并修复：不完整快照（CSV / 网页未读完）整体覆盖 `known` 导致关系孤儿化；请求体超限时 `req.destroy()` 让客户端永远收不到 413（真实 socket 上是 `fetch failed` / EPIPE）。

- 新增 `node tests/apple-sync-realfs-test.mjs`（真实 fs + 真实 HTTP + 书签脚本真实执行 + 1 万首规模）：**45 / 45 通过**。
- 真实 Music.app（osascript）→ 临时数据目录：2 首收藏 / 1 个歌单落盘，再跑幂等。
- 详见 [deep-verification-2026-12-03.md](./deep-verification-2026-12-03.md)。运行中的 Harness 需重启才能加载修复（`link:` 包，`restart-required`）。

## 7. 补遗（2026-12-03 傍晚 · 「Failed to fetch」根因 + 0.8.16 简化）

- **根因**：用户在 music.apple.com 点书签看到「连不上 dsh-music（Failed to fetch）」。实测 music.apple.com 响应头 `content-security-policy: … connect-src 'self' https://*.apple.com https://*.apple-mapkit.com https://*.applemusic.com https://*.mzstatic.com https://mediaservices.cdn-apple.com https://*.push.apple.com wss://*.push.apple.com data:; child-src 'self' https://*.apple.com …`——页面脚本发往 `127.0.0.1` 的 fetch 与 iframe 都被浏览器拦掉，与本机是否在跑无关（当时 65459 端口的探针全部正常）。所以 §4 里「脚本分批回传」这条路在真实站点上从未可用过，vm 沙箱测试里的 fetch 是假的。
- **另一个事实**：用户下载的 `apple-music-2026-12-03.dsh-music.json` 显示网页账号 `storefront: cn`、收藏 0 首、歌单 0 个（`note: no-favorites-playlist`），而 Music.app 里有 2 首 ♥。对该用户，网页路径本身就没有数据，Music.app 路径才对。
- **改动**：长期书签带导出令牌、不再连本机，直接下载；主机新增 `apple-import-watcher.js` 监视下载目录自动导入（只认令牌一致的文件）；macOS 启动自动同步（15 s / 10 min 补试 / 成功后按 N 小时）；面板默认页签按平台、慢轮询显示后台同步结果。
- **测试**：`tests/apple-sync-realfs-test.mjs` 由 45 项扩到 **59 项**（新增：带令牌书签在 vm 里真实执行且 0 次 fetch、下载 blob 带令牌；下载目录监视 7 项：自动导入 / 令牌不符不碰 / 非导出格式忽略 / EBUSY 重试 / 启动扫目录 / 关闭开关；启动自动同步 6 项：从未同步 15 s / Music 没开 10 min 补试 / 重启不清零 / 到期重启 / 关闭 / 抛错重试）。`tests/apple-sync-test.mjs` 50 / 50，`scripts/client-render-smoke.mjs` 453 / 453，`tests/packaging-check.mjs` 16 / 16，liked-sync 31 + 21，其余 `node --test` 54 / 54。
- **未验证**：真实浏览器里点新书签 → 文件落到 `~/Downloads` → 运行中的 DSH 自动导入（需要 DSH 重启加载 0.8.16 主机代码后，由用户点一次确认）；Windows / Linux 的默认下载目录；Safari / Firefox 的 `javascript:` 书签与下载行为。
