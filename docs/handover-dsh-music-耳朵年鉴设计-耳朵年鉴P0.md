# 交接：dsh-music 听歌报告「耳朵年鉴」 — 设计稿已收官，P0（故事模式 + 年度字 + 导出卡）= 主体

> 写于 2026-12-24 09:26（Asia/Shanghai，CST），供新会话直接接手；行号按 commit `955f7e1`（`main`）——之后的 `36d8a40` 与本文档的提交只含 `docs/`，代码行号不变。
> **无前一份交接文档**，本文从零写；仓库里也没有 `docs/LEARNINGS.md`。设计全貌读 [耳朵年鉴-听歌报告设计方案](耳朵年鉴-听歌报告设计方案.md)，本文只写接手必须知道的。

## 0. 一句话现状

- **已提交并真机验证过**：v0.8.32 已发布（`3eee316` 发版、`a50152a` 记录结果）；四十二期「那年今日 + 听歌头衔 + 音乐盲盒」已落地（`0d87cbb`）；历史页「简洁」形态已删、统计区固定为图表（`955f7e1`）。工作树 **0 个已修改文件**。
- **本轮产物**：`docs/耳朵年鉴-听歌报告设计方案.md`（11 节、30 条点子，提交 `36d8a40`）+ 本文档。**P0 代码一行未写**——原因：设计稿等老杨哥过目点头，未获指示不开工。
- **仍未入库的相关文档（非本会话产生，没动）**：`docs/玩法脑洞-高粘性游戏化方案.md`、`docs/收听统计图表模式-设计方案.md`、`docs/收听统计图表模式-实施计划.md`——设计稿链接到前两份，它们不提交，仓库里的链接就是悬空的（§8 零散收口 ①）。
- **服务状态**：活体 DSH 在跑（本会话 GUI `127.0.0.1:49691` 回 HTTP 401 = 活着、要登录态；**端口易失，重启会话会变**）；`127.0.0.1:53079` **无监听**，`verify-routes.sh` / `--with-routes` 的默认端口在本机对不上（§4 ⑤）。活体通过符号链接**直接加载本工作树的 `bundle/`**（§1.2）。
- **队友 WIP 计数**：`git status --short | grep -c '^ M'` = **0**；未跟踪 `??` 共 **14 项**，全是非本插件资料（清单见 §5），本轮两份文档提交后不再是 `??`。

## 1. 重开会话后第一件事（按顺序）

### 1.1 只读自检（任一不符先查再动）

```bash
cd /Users/yangwenkui/DeepseekSessions/dsh-music
git rev-parse --short HEAD                   # 期望：本文档的提交（git log 顶行是「交接：…」）；再往后有新提交就以后来的为准
git status --short | grep -c '^ M'           # 期望：0
git status --short | grep -c '^??'           # 期望：14（见 §5 清单；少一项说明有人提交或删了未跟踪文件，查清是谁）
node scripts/verify-all.mjs --quick 2>&1 | tail -1
                                             # 期望：全部通过：通过 25 · 失败 0 · 跳过 9（数分钟级；跳过的 9 道见 §3.3）
```

### 1.2 重载规则（什么时候、怎么让活体生效）

- 活体 DSH 加载的是符号链接 `~/.dsh/profiles/desktop/node_modules/@vicyangorg/dsh-music -> /Users/yangwenkui/DeepseekSessions/dsh-music/bundle`（`ls -la` 核过）。**没有安装步骤**：工作树里的 `bundle/` 就是要跑的代码。
- 但**运行中的 DSH 不会自动吃新代码**。只有当 `git log` 出现改了 `bundle/` 的新提交（或你刚改完）、而且需要活体验证（`--with-routes`、真机点面板）时，才在 DSH 插件页把 dsh-music 停用再启用（或重启 DSH）。只跑 `verify-all` 不需要重载。
- 重载前先确认没有运行中的任务（下载 / 试听 / 首启曲 / 同步 / 入库进行中，停用会打断批次）：

  ```bash
  curl -s http://127.0.0.1:<DSH端口>/dsh-music/api/data | python3 -c "import json,sys;d=json.load(sys.stdin);print('busy=',d['busy'],d['busyDetail'])"
  # 期望：busy= False []；<DSH端口> 本会话不是 53079，先用 lsof -nP -iTCP -sTCP:LISTEN | grep 127.0.0.1 找，再拿 /dsh-music/api/data 逐个试
  ```

### 1.3 可选页面冒烟（1 分钟）

打开运行时上下文给的 GUI 地址 → 打开 dsh-music 面板 → 「历史」页：统计工具栏只有「图表」形态（无形态开关）、指标卡下一行有听歌头衔（播放 ≥ 10 次才出）、统计区下面「那年今日」回响带（本机记录自 2026-11-12 起，今天 12-24 没有命中就整块不出——正常）；推荐页「意外之喜」默认遮面（盲盒）。

## 2. 提交历史（`git log -12 --format='%h %s' --shortstat`）

| commit | 内容 | 文件 / ±行 |
|---|---|---|
| `36d8a40` | **docs：耳朵年鉴设计方案（脑洞稿）**——本轮产物 | 1 / +374 |
| `955f7e1` | **历史页删除「简洁」统计形态**：统计区固定为图表，形态开关 / 偏好键 / 退路一并清掉 | 5 / +67 −337 |
| `0d87cbb` | **四十二期（高粘玩法一期）**：那年今日 `memories()` + 路由、听歌头衔 `titles`、音乐盲盒；README / DETAIL / 一期实施方案；verify-all 29/29（node --test 370/370） | 9 / +851 −75 |
| `a50152a` | docs：记录 v0.8.32 发布结果 | 1 / +15 |
| `3eee316` | **chore(release): 0.8.32** | 5 / +22 −10 |
| `583b10b` | 修设置「播放与音效」均衡器区重叠错位 | 2 / +23 −3 |
| `aa25e1f` | feat(apple-sync)：书签「桥接窗口」原型 | 15 / +832 −19 |
| `a331558` | docs(apple-music)：更便捷同步方案调研 | 1 / +258 |
| `f9ff1ba` | fix(apple-sync)：下载目录改由系统解析 | 7 / +292 −16 |
| `ebddf29` | 修 Apple Music 网页版「生成脚本」403 EORIGIN；顺手修 history-stats 的 playId 定时炸弹 | 5 / +64 −9 |
| `b187d78` | 历史页改为按天时间线；播放上报带 `startedAt / playId`；在线曲快照入历史 | 7 / +475 −69 |
| `a04804d` | docs：记录 v0.8.31 发布结果 | 1 / +14 |

## 3. 代码地图（行号按 `955f7e1`）

### 3.1 Host（`bundle/host/`）

| 符号 | 行 | 要点（陷阱式） |
|---|---|---|
| `CHART_RANGES` | history.js:19 | 只有 `7d / 30d / 90d / ytd / all`；年鉴用 `ytd`，周报用 `7d`——别新造范围 |
| `TITLE_MIN_PLAYS = 10` | history.js:29 | 头衔门槛。耳相要 ≥ 30 次：**另设常数，别改它**（改了头衔测试红） |
| `isChartPlay(e)` | history.js:38 | 排除口味事件与 `reason = smoke-test`。报告的每个新聚合都必须先过它 |
| `titlesOf(cur)` | history.js:56 | 六个头衔的规则表（两两互斥、每枚带 `pct / days`）；耳相是它的升级，不是替换 |
| `createHistory({ storage, library, logger, io })` | history.js:76 | `io` 可注入（测试用） |
| `readAll()` | history.js:240 | 全量、newest-first、按 `playId` 折叠；**旧记录无 `startedAt`，在这里回推**——新函数取时间用文件内 `startedAtOf(e)` / `tsOf(e, fallback)`，别直接读字段 |
| `stats()` | history.js:266 | 不带 range 的老聚合（简洁形态删了但它还在，别删） |
| `chartStats(range, { now })` | history.js:403 | 报告的唯一数据源：`totals / baseTotals / prevTotals / daily / prevDaily / hourGrid / streak / completionBins / titles / topSongs / topArtists / topAlbums`。**环比两边都去掉最后一天**（`trimTo`）——报告里「和上期比」直接用它的数，别自己再算 |
| `memories({ now, perGroup })` | history.js:475 | 那年今日；P1 要加「可分享卡」时只改客户端 |
| `registerHistoryRoutes(webServer, { history, likes, logger })` | history.js:526 | 新路由 `GET /dsh-music/api/history/report` 加在这里；非 GET 一律 405 |
| `createLikes(...)` / `summary(limit)` | likes.js:56 / 486 | `likes.json` 条目带 `likedAt`（网易 / Apple 有真实时间，QQ / 汽水为 null）；`summary` 是统计卡用的摘要 |
| `createPlaylists(...)` / `create({ title, desc, items, source, params, frozen })` | playlists.js:185 / 257 | 年度歌单用 `source: 'story'` + `frozen: true`（封卷：不可改、不可删，生成型才可被覆盖） |
| `HOST_PATHS` / `CLIENT_STORAGE` | data-map.js:43 / 79 | 新落盘点 / 新 localStorage 键**必须登记**并给 store 加只清内存的 `forget()`，否则 `tests/data-map.test.mjs` 红。P0 计划零新增（用现有 `dsh-music.prefs`，盲盒的先例） |
| `createDataMap` / `registerDataMapRoutes` | main.js:233 / data-map.js:413 | `GET /dsh-music/api/data` → `{ busy, busyDetail, categories, … }`（§1.2 的重载前检查） |
| 接线 | main.js:119 / 246 | `createHistory` 在 :119 实例化；路由在 :246 一处注册——新路由不用再碰 main.js |

### 3.2 Client（`bundle/client/index.js`，单文件）

| 符号 | 行 | 要点 |
|---|---|---|
| zh 字典 `statTitle` | 905 | 中文字典起点附近；**只有 zh / en 两套**（en 在 :1924 附近），不是八语——AGENTS.md 的「八语」指 `locale/*.json` 插件元数据 |
| `createHistoryService(api)` | 6375 | `load()` 并行取 stats / chart / memories；新报告的 fetch 挂这里或另起 service |
| `api.historyMemories()` 调用 | 6399 | 回包不是 `groups` 数组就当 `null`、失败也当 `null`（彩蛋不能拖垮历史页）——报告同样要能整体失败 |
| 头衔注释块 / `TitlesRow` 渲染 | 16774 / 16961 | 耳相卡落点的参照：按 key 翻译、换范围跟着变 |
| `MemoriesBlock` | 16972 | P1「那年今日可分享卡」改这里 |
| `HistoryView` | 17013 | 「年鉴」按钮加在统计工具栏 `.dshm-st-bar`（955f7e1 后形态开关已删，别引用 `statMode`） |

### 3.3 脚本（`scripts/`）

| 文件 | 行 | 要点 |
|---|---|---|
| `verify-all.mjs` | 3 / 12 / 24 / 70 | 唯一验证入口。`--quick` 跳过最慢三道（打包自检、冷装冒烟、面板渲染冒烟）；`--all` 才跑「吃本机数据」（scan-test、v2b3-test）与「期望过时」（s4-d1d2、v5-d1）；`--with-routes` 要活体 DSH |
| `verify-routes.sh` | 1–7 | 默认 `http://127.0.0.1:53079`；端口不对时 `bash scripts/verify-routes.sh http://127.0.0.1:<端口>`；穿越测试只看状态码 |
| `client-render-smoke.mjs` | 202 / 508 / 12078 | 一期场景的写法范本：mock 回包在 :202、URL 分派在 :508、断言块在 :12078 起（1,751 项）。客户端行为的唯一真凭据——新场景照这个结构加 |

### 3.4 测试（`tests/`）

| 文件 | 行 | 要点 |
|---|---|---|
| `runtime-boot.test.mjs` `MUST_HAVE` | 43 / 310 | 路由清单 + 真请求；**新路由必须进清单** |
| `history-stats.test.mjs` / `history-memories.test.mjs` | — | 图表聚合与头衔、那年今日的断言；新 `history-report.test.mjs` 照它们的 fixture 写法 |
| `data-map.test.mjs` | — | 扫源码找落盘点与存储键；加存储不改地图就红 |

### 3.5 包与版本

`bundle/package.json:6` `"version": "0.8.32"`。**发版要明示**：老杨哥说「发版」才动版本号、打 tag、发 npm / GitHub Release。

## 4. 踩过的坑（新会话务必知道）

1. **web_search 不可用**：接口回 HTTP 401（DeepSeek 搜索鉴权失败）→ 外部出处只能 `web_fetch` 逐个抓。Instafest 核过；The Pudding、Receiptify 的地址 404 / 超时，设计稿按名字引用并标「待核」。别指望搜索；需要出处时直接抓已知地址。
2. **把客户端字典误当八语**：AGENTS.md 的「八语」是 `locale/*.json` 的插件元数据，UI 字典只有 zh / en。已在设计稿改正。教训：写之前 `grep` 一下再下笔。
3. **`git grep` 模式太严**：`source: 'story'` 没匹配到 playlists.js（实际是注释里的联合类型 + `source = 'manual'` 默认值），换 `story|frozen` 才核到。核「有没有这个能力」用宽松词。
4. **可见终端起不来**：`terminal_open` 两次 15 s 内没到提示符 → 退回 bash（常驻要求允许的「terminal 不可用」情形）。新会话先试 `terminal_open`，不行再用 bash，并在回复里说一句。
5. **53079 无监听**：`curl http://127.0.0.1:53079/…` 回 000、`lsof` 查不到。直接跑 `--with-routes` 会整段 FAIL——先找 DSH 实际端口（§1.2）。
6. **未跟踪里埋着雷**：`dsh-music-panel/`（AGPL-3.0 克隆）、`.auth-state/`（凭据）、`src/`、`stage-ui/`、`demos/`、`scripts/companion/`、`.playground-*`、`dsh-music-panel-分析报告.md`、两份 Playground 文档——**非本会话产生、不动、绝不 `git add -A`**。
7. **别当重复立项**：`收听统计图表模式-设计方案.md` 曾写「不做故事式年度报告」、`高粘玩法一期` 把「翻页式年度报告、分享卡」列为非目标——耳朵年鉴就是接这个口（设计稿头部已写明定位）。但 `955f7e1` 已删「简洁」形态，引用统计页时别再提形态开关。
8. **时间点**：今天 2026-12-24，本机 `history.jsonl` 1,812 行 / 1,767 次播放 / 2026-11-12 20:08 → 12-24 09:20（**09:26 的快照，活体 DSH 在跑就会一直涨，别当差异**）——2026 年鉴只有 6 周数据。设计稿 §7.1 已写「今年直接可开、不做倒计时、封蜡从 2027 起」。
9. **删除 / 清理类**：本轮没有任何删除。工作树里 `*.bak` 是原子写留的旧版本（数据目录里也有一堆 `.bak`），`data-map.js` 的规矩是「跟主文件走、不单独删」；清插件数据只能走设置页「清空插件数据」按类别清，不能手删 `~/.dsh/dsh-music/` 下的文件。

## 5. 环境事实

- **仓库**：`/Users/yangwenkui/DeepseekSessions/dsh-music`（`main`）。DSH 实现检出 `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/`——只读参考，别在那里改。GUI 本会话 `http://127.0.0.1:49691`（**易失**：重启会话会变，以新会话运行时上下文给的地址为准）。
- **数据目录** `~/.dsh/dsh-music/`：插件唯一写入口。里面有**非本插件数据地图登记的文件**（`echo-life.json`、`engine-events.jsonl`、`events.jsonl`、`imprints.json`、`companion.json`、`preferences.json`、`presented.json`、`sources.json`、`state.json`、`migration.json`、`playground/`）——不是本插件地图管的，来源未核，不动。
- **音乐目录**：`~/Music/dsh-music/`（365 项，入库目的地，只往这写）；`~/Music/spotify-liked/`（66 项，spotify-sync 的地盘，**只读**）。
- **gitignored 本机资料**（含用户收听数据 / 截图 / 本机路径，永不公开）：`docs/verification-*`、`docs/distribution-*`、`docs/reco-diversity.md`、`tests/baseline/`、`scripts/.smoke/`、`visual-check/`、`docs/qa-reports/`、`docs/shots/`。
- **活体加载**：符号链接见 §1.2；旁边还有一个 `@vicyangorg/dsh-echo -> …/Projects/dsh-music/bundle`（别的项目 / 会话的，不动）。
- **易失状态**：GUI 端口；`scripts/.smoke/` 下的 Chrome profile 与截图（冒烟产物，可重建）；冷装冒烟在临时目录解包的包根（重启会丢）。
- **未跟踪且非我产生（14 项，不动）**：`.auth-state/`、`.playground-dev/`、`.playground-upstream-review/`、`demos/`、`docs/Playground_PRD_v1.0.md`、`docs/Playground_TDD_v1.0.md`、`docs/收听统计图表模式-实施计划.md`、`docs/收听统计图表模式-设计方案.md`、`docs/玩法脑洞-高粘性游戏化方案.md`、`dsh-music-panel-分析报告.md`、`dsh-music-panel/`、`scripts/companion/`、`src/`、`stage-ui/`。

## 6. 真机复验（新会话复验用）

```bash
cd /Users/yangwenkui/DeepseekSessions/dsh-music
node scripts/verify-all.mjs --quick 2>&1 | tail -1     # 数分钟级；期望 通过 25 · 失败 0 · 跳过 9
node scripts/verify-all.mjs 2>&1 | tail -14            # 全量（含打包自检 / 冷装冒烟 / 面板渲染冒烟）；期望：全部通过，见本文末「全量基线」
# 活体路由（需要 DSH 在跑；先找端口，§1.2）：
bash scripts/verify-routes.sh http://127.0.0.1:<DSH端口>   # 期望全部 PASS；穿越用例只看状态码
node scripts/verify-all.mjs --with-routes              # 默认 53079，端口不同时先 export 或改用上一条
# 清理（可选）：冒烟产物可重建
rm -rf scripts/.smoke/
```

真机冒烟（改了 `bundle/` 之后才需要）：按 §1.2 确认无任务 → 停用再启用 dsh-music → §1.3 的三处页面。

## 7. 铁律

- **验证过再存档**：每做完一步、`node scripts/verify-all.mjs` 绿了才 `git commit`；message 中文写清这一步做了什么；`git add` **只用显式路径**（工作树里有 AGPL 克隆与凭据目录，`-A` 等于事故）。
- **发版要明示**：只有老杨哥说「发版」才动 `bundle/package.json` 的 `version`、打 tag、发 npm / GitHub Release；平时只提交代码。
- **许可证红线**：`dsh-music-panel/` 与上游 Folia 是 AGPL-3.0-only，本插件 MIT——只借思路、行为规格、常数、接口形状，**代码自己写**；唯一例外是登记过的镜像 / 适配层（`docs/borrow-from-panel.md`）。
- **数据只写 `~/.dsh/dsh-music/`**；`~/Music/spotify-liked/` 只读；入库只写 `~/Music/dsh-music/`。
- **改哪类文件补哪类测试**：`bundle/host/**` → `tests/*.test.mjs`；新路由 / 装配 → `tests/runtime-boot.test.mjs`（`MUST_HAVE`）；`bundle/client/index.js` → `scripts/client-render-smoke.mjs` 加场景；`bundle/package.json` 的 `files` / `locale` / `docs/DETAIL.md` → `tests/packaging-check.mjs`；新存储 → `data-map.js` 登记 + `forget()`。
- **文档命名用中文**（`docs/` 下）；平台约定名除外。
- **未获指示不开工**：P0 的任何代码；提交 §0 列的三份非本会话文档；动 §5 的 14 项未跟踪文件；重载活体 DSH。
- **沟通**：称用户「老杨哥」；每个数字要有命令出处；行号按 HEAD 并注明 commit；不凭记忆写事实。

## 8. P0 候选范围（由老杨哥定）

设计稿 §9.3 的 P0 拆成可独立验收的件，建议顺序：

| # | 项 | 前置 / 风险 | 建议切入点 |
|---|---|---|---|
| 1 | Host `report.js`：纯函数 `buildReport({ range, kind, now })` + 路由 `GET /dsh-music/api/history/report` | 无。风险：别改 `TITLE_MIN_PLAYS`；全部聚合过 `isChartPlay`；旧记录取时间用 `startedAtOf` | 先写 `tests/history-report.test.mjs`（红）→ 最小实现 → 进 `MUST_HAVE` |
| 2 | 十二耳相 `earSign` + 年度字 | 门槛是初稿，要在本机 1,767 次播放上调过再定 | 先写一个只打印 12 个指标的脚本跑一遍真实历史 |
| 3 | Client `ReportView` + SVG 卡片模板（年鉴 / 终端两种皮肤） | 体积：一期前入口预算约 46 KB、一期上限 +20 KB，**剩余额度未实测**——用图表模式方案 §11 的量法先量 | 先静态渲染一张「年度字」卡（不翻页、不导出） |
| 4 | 导出：SVG → canvas 2x → PNG / `ClipboardItem` | 封面来源脚注（社区设计稿 C3）；导出前预览 | 单页导出先行，长图后置 |
| 5 | 先猜后揭（年度歌手四选一） | 依赖 #3 | — |
| 6 | 年度歌单（`source: 'story'` + `frozen: true`） | 无 | `playlists.create()` 一行 |
| 7 | 周一「本周回声」入口 + 口径脚注 + 页脚 | 依赖 #3 | — |

**零散收口（汇报过、未点头）**
- ① 三份未入库文档要不要提交：`玩法脑洞-高粘性游戏化方案.md`（设计稿链接它）、`收听统计图表模式-设计方案.md`（也链接）、`收听统计图表模式-实施计划.md`。一句话命令：`git add docs/玩法脑洞-高粘性游戏化方案.md docs/收听统计图表模式-设计方案.md docs/收听统计图表模式-实施计划.md && git commit -m 'docs: …'`——**等老杨哥点头**。
- ② 设计稿 §11 两个待核链接（The Pudding、Receiptify）。
- ③ 设计稿 §3.2 耳相门槛校准（同 #2）。

**已知限制（汇报过、未改，别重复发现）**
- 客户端入口体积剩余额度未实测（#3 的前置）。
- `127.0.0.1:53079` 本机无监听，`--with-routes` 默认端口不可用。
- 2026 年鉴只有 6 周数据；「和去年比」「品味迁徙线」要等 2027。

**本里程碑进展**

| 轮 | 状态 | 说明 |
|---|---|---|
| 第 1 轮 | ✅ | 设计稿写完并提交（`36d8a40`，11 节、30 条点子）；`verify-all --quick` 通过 25 / 失败 0 / 跳过 9；无清理（纯文档）。P0 代码未开工（等点头） |

## 9. 新会话开场提示词（可直接粘贴）

```
接手 dsh-music「耳朵年鉴」P0。先读 docs/handover-dsh-music-耳朵年鉴设计-耳朵年鉴P0.md（§1 自检、§7 铁律、§8 候选），再读 docs/耳朵年鉴-听歌报告设计方案.md 的 §3、§4、§9。
自检期望：git status 已修改 0、未跟踪 14、verify-all --quick「通过 25 · 失败 0 · 跳过 9」；任一不符先查再动。
铁律：verify-all 绿才提交、git add 只用显式路径（绝不 -A：工作树有 AGPL 克隆和 .auth-state）、不说「发版」不动版本号、数据只写 ~/.dsh/dsh-music/、新存储必须登记 data-map。
现状：设计稿已提交（36d8a40），P0 代码一行未写；活体 DSH 用符号链接直接加载本工作树 bundle/，改了代码要停用再启用插件才生效，重载前先查 /dsh-music/api/data 的 busy。
P0 按交接 §8 的 #1→#7 做，每件做完跑 verify 再提交；#3 开工前先实测客户端入口体积剩余额度。
未获我指示不做：提交那三份未入库文档、动未跟踪的 14 项、重载活体 DSH。GUI 端口以运行时上下文为准（53079 本机无监听）。
```

---

**全量基线**（`node scripts/verify-all.mjs`，2026-12-24 09:29 前后起跑、09:40 前结束，约 10 分钟，在 `36d8a40` 上跑）：`全部通过：通过 29 · 失败 0 · 跳过 5`（跳过的 5 道 = 2 道吃本机数据 + 2 道期望过时 + `verify-routes.sh`）。其中 `cold-start-audit` 用时 252.1 s，小结「7 项符合预期 / 7 项异常」——它**只审计不判失败、恒 exit 0**，WARN 里有「history.jsonl 被活体插件正常改写」一条是活体 DSH 在写播放记录，属正常。
