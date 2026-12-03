# Apple Music 同步 · 深度验证报告（2026-12-03）

> 目标：回答「Apple Music 同步功能是否正常」。方法：不再用内存假存储，而是用**真实文件系统 + 真实 HTTP 服务器 + 真实书签脚本执行 + 真实 Music.app（osascript）**把三条同步链路（Music.app 原生 / 网页书签 / 文件导入）走到底，再对运行中的 Harness 做实证。
> 结论先行：**修复前，用户点「立即同步」必失败（HTTP 500，ENOENT），功能不可用；修复后三条链路全部打通，并额外修掉 2 个会在真实使用中暴露的缺陷。** 运行中的 Harness 需要重启才能加载修复（插件是 `link:` 安装，宿主无法热重载 host 代码）。

## 1. 结论一览

| 项 | 修复前 | 修复后 |
|---|---|---|
| 「立即同步」（native）在运行中的 Harness | **HTTP 500 `ENOENT …/apple-music/sync.json.tmp-…`**（任何干净数据目录都会失败） | 真实 Music.app → 2 首收藏 / 1 个歌单落盘，再跑幂等（`existed:2 / added:0`） |
| 网页书签回传 → ♥ | 从未在真实 HTTP 上验证过；超大请求客户端只会看到 `Failed to fetch`，拿不到 413 | 书签脚本真实执行 → `session → 4 批乱序 → done` → ♥ 落盘；1 MiB / 48 MiB 超限都收到真实 413 |
| 不完整快照（CSV 导入 / 网页未读完） | 把之前已知 id 整体丢掉 → 关系永久孤儿化，下次完整同步反而解绑错条目 | 不完整快照改为**只增不删**，完整快照仍整体覆盖 |
| 文件导入错误的明细 | 400 只有一句话 | `rejected[]` 带到客户端（哪个文件、为什么） |

## 2. 发现的缺陷（均已修复）

### Bug 1 · 阻断级：`storage.writeJson` 不建父目录 → 首次同步必 ENOENT
- **现象（运行中的 Harness，修复前）**：`POST /dsh-music/api/apple-music/sync {"source":"native"}` → `500 {"error":"ENOENT: no such file or directory, open '/Users/yangwenkui/.dsh/dsh-music/apple-music/sync.json.tmp-28474-…'","code":"ENOENT"}`；`GET /status` 的 `favorites.lastError` 同样是 ENOENT（14:00:09 自动同步又触发一次）。GUI 上就是「操作失败：ENOENT…」。
- **根因**：`bundle/host/storage.js` 的 `writeJson` 写 `<file>.tmp-<pid>-<ts>` 再 rename，但从不 `mkdir` 父目录；而 apple-sync 的状态文件在子目录 `<dataDir>/apple-music/`。只有 `cache/covers` 被预建。其他模块（accounts / lock / reco / metadata）各自重复了 mkdir，所以这个契约从未被文档化。
- **副作用**：`applySnapshot` 先导入 ♥ 再持久化状态 → 旧版已经把 2 首写进了用户真实 `likes.json`，但状态丢失 → 重启后「known」为空（见 §5 用户影响）。
- **修复**：`writeJson` 内 `await mkdir(dirname(file), { recursive: true })`。集中修一处，消灭这一类陷阱；对已有调用方是 no-op。

### Bug 2 · 不完整快照覆盖已知集合 → 关系孤儿化
- **现象**：真实存储测试「CSV 导入（`complete:false`）→ 再跑完整 native」得到 `removed 1`，期望 3：CSV 那 1 首之外的 2 首网页收藏（`i.w1 / i.w2`）从 `known` 里消失了 → 永远不会再被解绑；而下次完整同步把 CSV 那首解绑了，网页 2 首的 ♥ 关系变成「幽灵」。
- **根因**：`applySnapshot` 无论 `complete` 与否都 `st.favorites = { ids, known, … }` 整体替换。
- **修复**（`bundle/host/apple-sync.js` applySnapshot）：`complete:false` 时 `known = {...prevKnown, ...known}`、`ids = prevIds 中不在 known 的 + ids`；`complete:true` 仍整体覆盖（设计语义不变）。

### Bug 3 · 413 永远送不到客户端
- **现象**：旧 `readBody` 超限后 `req.destroy()`，socket 在 catch 写响应前就被销毁。真实 socket 上：Node fetch → `TypeError: fetch failed`（cause `EPIPE` / `ECONNRESET`），浏览器 → `Failed to fetch`。既有 48 项测试用 fake req/res 所以一直是绿的。
- **实证**：`/tmp/probe-413.mjs`（裸 http 服务器 + 60 MB POST）：`destroy` 模式 → EPIPE；`drain` 模式（立刻回 413、继续读走丢掉、不关连接）→ undici 收到 `413`。注意加 `connection: close` 在 49 MB 场景反而有害（Node `destroySoon` 在客户端还在上传时发 RST）。
- **修复**：超限即 reject 让路由回 413，剩余请求体继续读走丢弃（只丢不存），`error` 事件在已 overflow 时忽略。真实 socket 上 1 MiB（session）与 48 MiB（ingest）两档都验证能拿到 413。

### 顺手 · 错误明细透传
路由 catch 统一用 `errorPayload(err)`：`{error, code, rejected?, errors?}`，`/sync` 400 `ENOFAVORITES` 现在带每个文件被拒的原因（如 `history-only`），客户端 `request()` 原样显示。

## 3. 测试资产

### 新增 `tests/apple-sync-realfs-test.mjs`（45 项，全部通过）
真实 `createStorage(mkdtemp)` + 真实 `node:http` 服务器（直接适配 `webServer.register` 的 handler）+ 可变假 Music.app + `boot()` 模拟进程重启。

| 组 | 覆盖 |
|---|---|
| 1 干净目录首次同步 | `apple-music/` 自动创建；`sync.json` / `playlists.json` 落盘内容；status / playlists 接口；重复同步幂等（磁盘不变） |
| 2 重启 / 取消 / 歌单 / 异常 | 重启后 known 恢复；取消收藏只解绑（网易云来源保留）；歌单改名 / 删歌单 / 删到空；Music.app 没运行 → 409 `EMUSICNOTRUNNING` + `lastError` 落盘；成功后 `lastError` 清空 |
| 3 真实 HTTP | 预检 204 + 全套 CORS 头（含 private-network）；evil / 无 Origin → 403 无 ACAO；405；坏 JSON 400；未知会话 401；**1 MiB / 48 MiB 超限 → 真实 413**；响应头 |
| 4 书签脚本真实执行 | `javascript:` URL 解码 → `new Function` 编译 → vm 里用真实 `fetch`（注入 `Origin`）打到真实服务器 → ♥ + 歌单落盘；长期书签无会话码、自动 `POST /session`；ISRC 从 catalog 回填到条目；`done` 重放幂等；所有请求只打本机；本机不通 → 退化为下载文件 |
| 5 文件导入 | 真实 CSV 读盘 → `POST /sync`；`complete:false` 不解绑已有网页收藏；之后完整 native 精确解绑（Bug 2 回归）；播放历史 CSV → 400 带原因；无 files 400 |
| 6 边界 | 不完整快照 `removed 0`；脚本报未登录 → 只写 `lastError`；会话 31 分钟过期 → 401；并发同步 → 200 + 409 `EBUSY`；`clearCache` 只清歌单；`disconnect` 解绑全部、保留其他来源；全程无 `.tmp-` 残留 |
| 7 规模 | 1 万首分 4 批**乱序**发送 + 同歌不同 id 重复 2 首 → 按 `from` 排序、去重 → `total 10000 / added 10000`；`likes.json` > 2 MiB；再同步 −2000 +500 → `added 500 / removed 2000 / deleted 2000` < 2 s；`/status` < 50 KiB |

### 回归（全部通过）
`node tests/apple-sync-test.mjs` 48 / 48 · `node scripts/client-render-smoke.mjs` 447 / 447。

## 4. 真实 Music.app 实证（修复后代码，临时数据目录）
`/tmp/live-native-sync.mjs`：真实 `createAppleMusicNative()`（osascript）→ 真实 `applySnapshot` → 真实落盘，`dataDir` 在 `/tmp`，不碰 `~/.dsh/dsh-music`（宿主仍在跑旧代码并持有内存态）。

| 步骤 | 结果 | 耗时 |
|---|---|---|
| `native.status()` | `running:true automation:true` | 85 ms |
| `native.favorites()` | 2 首：好歹是个甲方（`7B37E7AEEC49BF62`）、巷口的理发店（`E14B8D728317E214`） | 244 ms |
| `native.playlists()` | 1 个：「音乐」（specialKind Music，smart，7 首） | 370 ms |
| `sync.run('native')` | `total 2 / added 2 / playlists synced 1`；`playlists.json` 1664 B、`sync.json` 1235 B（目录自动创建） | 702 ms |
| 再跑一次 | `existed 2 / added 0 / removed 0` | 712 ms |
| `status` / `getPlaylists` | `knownCount 2`，`lastError null`，歌单 1 个 7 首 | 107 ms |

## 5. 对用户的直接影响 & 重启后会发生什么
- **必须重启 DSH**（或重载插件）才能加载修复：`plugin_manager` 对 `link:` 包报 `restart-required (package-moved)`，host 代码无法热重载。重启前点「立即同步」仍然是 500。
- 重启后第一次「立即同步」：预期 `existed 2 / added 0`（那 2 首已被旧版写进 `likes.json`）、`playlists synced 1`、`~/.dsh/dsh-music/apple-music/` 出现，`lastError: null`。
- **一个一次性遗留**：旧版导入时状态没落盘，所以这 2 首不会进入 `createdKeys`；将来在 Music.app 里取消喜欢它们时，同步只会**解绑**、不会像正常流程那样删掉纯 Apple 建的条目（保守方向；需要的话手动从「我喜欢」删除即可）。
- 数据观察（非 bug）：这 2 首是 Music.app 里**没有歌手标签**的本地文件，归一化成 `未知歌手::歌名`，对下游音源匹配不利；Music.app 的「音乐」智能歌单（整个曲库）也会被当作普通歌单同步进来，属噪音但无害。

## 6. 仍未验证（与 test-report §5 一致）
- 真实订阅账号下的网页回传（Favorite Songs 的 `tags`、分页上限、区域差异）；Safari / Firefox 书签行为；Chrome 的 PNA 实机行为。
- privacy.apple.com 真实导出文件的列名与「取消喜欢」形态。
- Windows / Linux 实机。
- 运行中 Harness 的端到端（需重启后再点一次「立即同步」确认 §5 预期）。

## 7. 改动清单
- `bundle/host/storage.js`：`writeJson` 建父目录（Bug 1）。
- `bundle/host/apple-sync.js`：`applySnapshot` 不完整快照只增不删（Bug 2）；`readBody` 超限不销毁 socket（Bug 3）；路由错误体 `errorPayload`。
- `tests/apple-sync-realfs-test.mjs`：新增（45 项）。
- `docs/apple-music/test-report.md`：追加 §6 补遗，纠正「实机验证」只打到 status/session 的记录。

## 8. 追加（同日傍晚）：「连不上 dsh-music（Failed to fetch）」与 0.8.16 的简化

| 项目 | 结论 |
|---|---|
| 现象 | 用户在 music.apple.com 点开发期书签，浮层提示「连不上 dsh-music（Failed to fetch）：本次改为下载文件」，随后手动导入被拒（`ENOFAVORITES`：导出时没有找到「喜爱的歌曲」歌单）。 |
| 根因 | Apple 页面 CSP：`connect-src` 不含本机，页内 fetch 到 `127.0.0.1` 被浏览器拦截（Chrome 158 实测响应头）。与端口 / 本机状态无关——出问题时 65459 端口的 `/status` `/session` `/OPTIONS` 探针全部正常。0.9.0 的「分批回传」在真实站点上不可用，只能靠退化下载 + 手动导入。 |
| 第二个事实 | 用户网页账号（storefront cn）没有任何收藏歌单与歌单，网页路径对这位用户本来就是空的；Music.app 有 2 首 ♥。 |
| 为什么不用弹窗中转 | 需要用户手势绕过弹窗拦截、书签里要嵌本机端口（DSH 每次启动端口都变，`dsh web` 无固定端口参数），且 Chrome 158 对本机地址的 LNA 策略未验证——否决。 |
| 0.8.16 方案 | ① 长期书签带本机导出令牌，直接下载 `apple-music-日期.dsh-music.json`（不含端口 / 会话 → 永久有效）；② 主机 `apple-import-watcher.js` 监视下载目录，令牌一致才自动导入（防任意网页诱导下载改 ♥），处理后挪进 `apple-music/imports/`；③ macOS 启动自动同步：15 s 内首次、未成功每 10 分钟补试、成功后按「上次成功 + 6 h」；④ 面板默认页签按平台、慢轮询把后台同步结果摆出来。 |
| 验证 | realfs 59 / 59（含 vm 真实执行书签：0 次 fetch、下载 blob 带令牌；监视器与定时器用真实 fs / 可注入时钟），其余套件全绿（见 test-report §7）。真实浏览器端到端待用户重启 DSH 后点一次确认。 |
