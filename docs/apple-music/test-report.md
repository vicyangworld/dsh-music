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

- `plugin_manager install_bundle` → `application: applied`，`@vicyangorg/dsh-music 0.9.0`。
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
