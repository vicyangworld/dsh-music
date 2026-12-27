# AGENTS.md

`dsh-music` —— DSH 的本地 + 在线音乐插件（DSH bundle：Host 服务 + Web 客户端面板）。

## 给模型的工作纪律

- **验证过再存档**：每做完一步、`node scripts/verify-all.mjs` 绿了才 `git commit`；message 中文写清这一步做了什么；`git add` 用显式路径（仓库里有大量不入库的本机资料，别 `git add -A`）。
- **交付统一出口**：声称完成或提交前按 `autonomous-delivery`，前端/交互同时按 `visual-acceptance`；在仓库根运行 `python3 ~/.agents/skills/autonomous-delivery/scripts/delivery_gate.py check --contract .delivery/contract.json --report .delivery/report.json --artifacts .delivery/logs`。退出码 `0` 才算自动检查全绿；`1` 先修复再重跑，`3` 是仍有待审不能算完成。门禁补充而非替代具体测试；不要手改报告变绿。用户当前 DSH 窗口未交接时只做只读观察，实际活体 UI 未验要明写。功能入口/状态见 `docs/功能地图.md`。
- **发版要明示**：用户说「发版」才动版本号（`bundle/package.json` 的 `version`）、打 tag、发 npm / GitHub Release；平时只提交代码。
- **改哪类文件补哪类测试**：
  - `bundle/host/**` → 新增或扩 `tests/*.test.mjs`（node:test 风格）；
  - `bundle/host/main.js` 的装配 / 接线、新增路由或工具 → `tests/runtime-boot.test.mjs`（最小宿主里真调 `apply`：路由表、请求、停用清场；全程不出网）；
  - `client/**`（或 `bundle/client/index.js` 装配产物）→ 先运行 `node scripts/build-client.mjs` 重新组装 `bundle/client/index.js`，再于 `scripts/client-render-smoke.mjs` 加场景（13000+ 行、1800+ 项，客户端核心渲染与状态回归；i18n 字典校验在 `tests/client-i18n.test.mjs`，装配一致性在 `tests/client-build.test.mjs`，视觉排版与截图标尺在 `scripts/visual-matrix.mjs`）；
  - `bundle/package.json` 的 `files` / `locale` / `docs/DETAIL.md` → `tests/packaging-check.mjs`；
  - 持久化存储加新文件 → 「清空插件数据」的地图（`bundle/host/data-map.js` 的 `HOST_PATHS` / `CLIENT_STORAGE` / `CLIENT_SESSION_KEYS`）+ 给对应 store 加只清内存的 `forget()`；漏了 `tests/data-map.test.mjs` 就红。
- **许可证红线**：`dsh-music-panel/`（本地克隆）与其上游 Folia 是 AGPL-3.0-only，本插件 MIT——**只借思路、行为规格、常数、接口形状，代码自己写**；能照搬的唯一例外是登记过的镜像 / 适配层（见 `docs/borrow-from-panel.md`）。
- **数据只写 `~/.dsh/dsh-music/`**：插件数据目录是唯一写入口；`~/Music/spotify-liked/` 只读（spotify-sync 的地盘），入库只写 `~/Music/dsh-music/`。
- **文档命名用中文**（`docs/` 下）；平台约定名（README.md / AGENTS.md / CHANGELOG.md / LICENSE / THIRD_PARTY_NOTICES.md）除外。

## 验证命令

```bash
node scripts/verify-all.mjs            # 全量（不含本机数据 / 活体 DSH）
node scripts/verify-all.mjs --quick    # 跳过最慢的三道（打包自检、冷装冒烟、面板渲染冒烟）
node scripts/verify-all.mjs --all      # 连「吃本机数据」「需活体 DSH」一起跑
node scripts/verify-all.mjs --with-routes  # 额外跑 scripts/verify-routes.sh（要 DSH 在跑，默认 127.0.0.1:53079）
node scripts/visual-matrix.mjs         # 离线真实 Chrome 视觉矩阵巡检（16 帧 PNG 含聊天栏控件/歌词 + DOM 布局校验）

# 交付门禁（跑 verify-all 的 quick + 三个会判失败的 slow 步骤 + visual-matrix，检查关键截图和功能地图）
# 不跑 cold-start-audit：脚本自己标为只审计不判失败，且联网等待会拖死交付；需要审计时人工单独跑
python3 ~/.agents/skills/autonomous-delivery/scripts/delivery_gate.py check \
  --contract .delivery/contract.json --report .delivery/report.json --artifacts .delivery/logs
```

步骤分档的原因：`scan-test` / `v2b3-test` 的断言跟着 `~/Music` 漂移（本机多了歌就红），`verify-routes.sh` 要 DSH 在跑——这两组不进默认全量，否则每次验证都「假红」。`cold-start-audit` 只审计不判失败（恒 exit 0）。

## 结构

```text
bundle/            npm 包根（@vicyangorg/dsh-music，MIT，"type": "module"）
  package.json     版本号、files 白名单、engines.dsh
  index.js         Host 入口（Cordis 插件 name="music"）
  host/            Host：Node 侧——曲库扫描、标签、歌词、在线源、下载、诊断、HTTP 路由
  client/index.js  Client：浏览器侧（单文件分发产物，由 client/ 经 build-client.mjs 组装）
  locale/*.json    八语插件元数据（meta.title/description/detail）
  docs/            随包的 DETAIL.md + 截图
client/            Client 源码模块（19 个按域拆分的源码文件 + 原生 CSS，经 build-client.mjs 组装进 bundle/client/index.js）
scripts/           构建与验证脚本（build-client.mjs、verify-all.mjs、visual-matrix.mjs）
tests/             node:test 套件（*.test.mjs）+ 独立测试脚本 + 冷装/打包自检
docs/              中文文档：借鉴清单、发布手册、设计/实施方案与路线图（verification-* 为 gitignored）
dsh-music-panel/   面板参照（AGPL，本地克隆，只读）
```

分工：Host 承担全部外部访问与重活（扫描、标签、歌词、在线源、下载、`/dsh-music/*` HTTP）；Client 只消费 Host 的 HTTP 接口。浏览器不直连外部平台。

## 参考

- [README](README.md)
- [借鉴清单](docs/dsh-music-panel-借鉴清单.md)（23 条，按先后排好）
- [已借记录](docs/borrow-from-panel.md)（落地项 + 许可证提醒）
- [发布流程](docs/publishing.md)
- [品质与体验跃迁路线图](docs/品质与体验跃迁路线图.md)
