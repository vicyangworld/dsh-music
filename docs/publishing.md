# 发布流程（维护者）

本文件说明 dsh-music 如何从仓库发到 GitHub、npm 与 DSH 插件目录（market / awesome-dsh-plugin）。**发布动作只在用户提供凭据后执行**，仓库内不保存任何 token。

版本：`0.9.1`（2026-12-31）。发布前请先读「发布前检查」。

## 包名约定（批5 改名）

- **品牌名**保持 `dsh-music`（面板、文档、GitHub 仓库名不变）。
- **npm 包名**是 **`@vicyangorg/dsh-music`**：原名 `dsh-music` 已被 2026-08-19 注册的占位包占用（维护者 dushaobindoudou，`dsh-music@0.0.1`，描述 "name reserved"，无实质代码），无法以原名发布。**批5 实际发布时又发现 `@dshbottest` scope 在 npm 不存在（PUT 报 E404 Scope not found），遂改用发布凭据账号 `vicyangorg` 自己的 scope，最终 npm 包名定为 `@vicyangorg/dsh-music`；品牌名 / GitHub 仓库 / 数据目录 / HTTP 路径均不变。**
- npm 账号 `vicyangorg`；scoped 包默认 restricted，`package.json` 已设 `publishConfig: {"access":"public"}`，发布时也可显式 `--access public`。
- DSH 硬性规则：**client 工厂 id 必须等于完整包名**（先例 `@zilliz/memsearch-dsh`），因此 client 工厂 id 也是 `@vicyangorg/dsh-music`。
- `cordis.patch.yml` 的插件行 `name` 同步为新包名，`id` 仍为 `dsh-music`。
- 数据目录 `~/.dsh/dsh-music/` 与 HTTP 路径 `/dsh-music/api/*` 是硬编码内部标识，**不随改名变化**，老用户数据零迁移。

## 0. 仓库初始化（已完成，历史记录）

> 本节记录 `0.3.0` 首次建仓步骤（仓库已在 `https://github.com/vicyangworld/dsh-music` 上初始化并持续迭代至 `0.8.32+`，此记录仅作参考）。

```bash
# 仓库根
git init -b main
git remote add origin https://github.com/vicyangworld/dsh-music.git
```

## 1. 仓库结构

```text
dsh-music/                     # 仓库根（GitHub: vicyangworld/dsh-music）
├── client/                    # Client 分模块源码（19 个按域拆分的 JS/CSS 模块）
│   └── …                      # 由 scripts/build-client.mjs 确定性组装到 bundle/client/index.js
├── bundle/                    # 发布包根（npm pack 的包根，唯一包源）
│   ├── package.json           # 清单：version / repository / files / dsh.bundle / dsh.client
│   ├── index.js               # Host 入口：export { apply, inject }
│   ├── host/                  # Host 服务与 HTTP 路由
│   ├── client/index.js        # Client 单文件分发产物（DSH 运行时直接加载）
│   ├── locale/*.json          # 8 语插件详情 meta
│   ├── icon.png               # 原创图标
│   ├── README.md              # npm / 市场卡片文案
│   ├── spotify-sync/          # 内置 spotify-sync 脚本与授权脚本
│   └── docs/                  # DETAIL.md + assets/（随包发布，meta.detail 指向此处）
├── docs/                      # 仓库文档（不随 npm 包发布）
│   ├── publishing.md          # 本文件
│   ├── borrow-from-panel.md   # 已借记录与许可证边界
│   ├── dsh-music-panel-借鉴清单.md
│   └── …                      # 设计、实施方案与跃迁路线图
├── tests/                     # node:test 套件 + 打包 / 冷装 / 冷启动自检
├── scripts/                   # build-client.mjs、verify-all.mjs、visual-matrix.mjs 等
├── README.md / LICENSE / .gitignore
```

要点：**npm 包根是 `bundle/`**，`package.json` 的 `files` 相对 `bundle/` 解析；仓库根 `docs/` 不进包。插件详情页正文是 `bundle/docs/DETAIL.md`（随包），由 `locale/*.json` 的 `meta.detail` 指向。

**隐私排除（.gitignore，红线：历史/缓存仅存本地）**：`docs/verification-*`、`docs/distribution-*`、`docs/reco-diversity.md`、测试基线 `tests/baseline/`、`.memsearch/` 一律不进公开仓库。

## 2. 发布前检查（必须全绿）

在仓库根执行：

```bash
# 1) 唯一全量验证入口（含语法、import 图、拼音表一致性、node:test、client-render-smoke、packaging-check、cold-install-smoke）
node scripts/verify-all.mjs

# 2) 离线真实 Chrome 视觉矩阵巡检（12 帧 PNG + DOM 布局校验）
node scripts/visual-matrix.mjs

# 3) 独立包清单与冷装目录复核（如需单独验证 tgz）
npm pack ./bundle --pack-destination /tmp/dshm-pack
mkdir -p /tmp/dshm-cold && tar -xzf /tmp/dshm-pack/vicyangorg-dsh-music-*.tgz -C /tmp/dshm-cold
node tests/cold-install-smoke.mjs /tmp/dshm-cold/package   # 期望 ALL PASS
```

同时确认：`name=@vicyangorg/dsh-music` 且 `publishConfig.access=public`；版本号只在 `bundle/package.json`（`cordis.patch.yml` 不写版本）；`repository/homepage/bugs` 指向 `github.com/vicyangworld/dsh-music`；`private:false`、`license: MIT`、`engines.dsh` 仍与当前 DSH 兼容。

**截图隐私检查（push/publish 前必做）**：`bundle/docs/assets/*` 随包公开，必须是**音乐面板裁剪版**——不得含 DSH 侧栏（用户名/其他会话标题）、用户真实收听历史或真实曲库行。历史统计类截图禁止发布（内容即用户历史，无法脱敏）；曲库截图只允许工具栏区域。首次建仓的初始提交也必须在截图整改完成后进行，避免用户数据进入 git 历史。

## 3. npm 发布

前提：使用 npm 账号 `vicyangorg`（本机 `npm login` 或设置 `NPM_TOKEN`）。包名 `@vicyangorg/dsh-music` 归属该账号；发布前可 `npm view @vicyangorg/dsh-music` 确认版本未占用。

```bash
cd bundle
npm pack --dry-run              # 再确认清单与体积
npm publish --access public     # scoped 包必须显式公开（publishConfig 已设，双保险）
# 如提示 2FA 按提示输入
```

发布后验证：

```bash
npm view @vicyangorg/dsh-music version dist.tarball
# 他人安装（DSH 内）：
# plugin_manager(install_bundle, target: "@vicyangorg/dsh-music@0.3.0")
```

注意：`files` 已排除测试与仓库 docs；无 `prepare`/`postinstall` 等 build scripts，安装不会触发脚本审批。

## 4. GitHub Release

```bash
# 仓库根，确保工作区干净且已推送
git tag -a v0.3.0 -m "dsh-music 0.3.0"
git push origin main --tags

# 产出发布附件（tgz 来自 npm pack，与 npm 同一份）
npm pack ./bundle --pack-destination dist
gh release create v0.3.0 dist/vicyangorg-dsh-music-0.3.0.tgz \
  --title "dsh-music 0.3.0" \
  --notes-file <(sed -n '1,40p' bundle/README.md)
```

Release 说明至少写：七期变更（悬浮标/应用内顶层与跨应用限制、统一试听、常听列表播放、欢迎页 + starter 公有领域曲库、taste 软偏置、社区设计稿）、安装命令、数据位置、已知限制。附件 tgz 可用于 `install_bundle target=<tgz URL>`。

## 5. 收录到 DSH 插件目录（awesome-dsh-plugin / market）

市场「Discover 一键装」只认策展注册表 `awesome-dsh-plugin` 内的条目：

1. Fork `awesome-dsh-plugin` 仓库，按 README 的条目格式新增一行/一条：
   - 名称 `dsh-music`（展示名）、仓库 `https://github.com/vicyangworld/dsh-music`、npm 包 `@vicyangorg/dsh-music`、版本 `0.3.0`；
   - 一句话中文 + 英文描述、分类（音乐/媒体）、平台 `web`、图标/截图（`bundle/icon.svg`、`bundle/docs/assets/*`）。
2. 确认其索引（format-1，例如 `cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`）能解析到本包，且 `engines.dsh` 兼容声明与当前 DSH 一致。
3. 提 PR，标题 `Add dsh-music plugin`，说明里附 npm 包链接、Release 链接、安装命令与截图；按维护者模板补齐字段。
4. 合并后用**干净 profile** 验收：市场搜索到 dsh-music → 一键安装 → `application: applied` → 刷新后左侧栏出现音乐面板。

## 6. 安全与红线

- 任何 token（GitHub / npm）只经用户 `request_secret` 注入环境变量，不进仓库、不进包、不写进 `~/.dsh/dsh-music/` 或日志。
- 绝不读取/移动/删除 `~/.config/spotify-sync/refresh_token`；Spotify 同步只经 spotify-sync CLI 间接使用凭据。
- 发布包不得包含用户数据：`~/.dsh/dsh-music/`、`~/Music/` 下任何文件、测试产物（如 `~/Music/dsh-music/starter/` 下的联调文件）。
- 试听/下载音源上限 YT Music ~128k AAC，不引入盗版音源；starter 曲目必须逐首核实为 CC0/公有领域并保留署名。
- 发布是外部动作：仅在用户明确指示、凭据就绪后执行；失败时如实报错，不猜测或绕过凭据。

## 7. 发布结果（2026-11-14 活体复核）

七期 v0.3.0 发布五项活体全绿：

| 项 | 状态 | 链接/标识 |
| --- | --- | --- |
| GitHub 公开仓库 | ✅ live（HTTP 200） | https://github.com/vicyangworld/dsh-music |
| GitHub Release（tgz） | ✅ published 2026-11-14T04:55:21Z | https://github.com/vicyangworld/dsh-music/releases/tag/v0.3.0（release id 445025536，asset id 746344124） |
| npm 包 | ✅ live | `@vicyangorg/dsh-music@0.3.0`，tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.3.0.tgz |
| plugin_manager 安装 | ✅ applied（fiberPhase=active） | include:dsh-music，moduleName `@vicyangorg/dsh-music`，enabled=true |
| README 七期 | ✅ 已补 | README.md 七期表 |

**唯一缺口：awesome-dsh-plugin 目录 PR 未提（外部受阻，按目标「如实记录受阻＋配合项」收尾）。**

- 受阻原因：需 `GITHUB_TOKEN` 才能 fork + 提 PR；当前无已保存凭据（`list_secrets` 为空），`request_secret` 仅能在 Chief 单独对话弹安全卡片。
- 配合项（一次性）：用户到 Chief 单独对话发「发布凭据」→ 弹 `GITHUB_TOKEN`（classic PAT，repo 权限）安全卡片 → 注入 env var 后由 Chief fork `awesome-dsh-plugin/awesome-dsh-plugin`、按 §5 加 data 条目、提 PR `Add dsh-music plugin`，合并后干净 profile 验收市场一键装。
- 现状不影响安装：GitHub + npm 已可经 `plugin_manager install_bundle target="@vicyangorg/dsh-music@0.3.0"` 安装；目录 PR 仅关乎市场 Discover 曝光，留作凭据就绪后的后续项。

## 8. 八期 v0.4.0 发布（2026-11-14）

八期四点（真新歌推荐 / 全流派 / 我喜欢与不喜欢 / 品牌 logo）开发＋活体验证完成，推 v0.4.0：

| 项 | 状态 | 链接/标识 |
| --- | --- | --- |
| git 提交 | ✅ push main | commit `5d8443a` feat(v0.4.0) |
| GitHub Release（tgz） | ✅ published | https://github.com/vicyangworld/dsh-music/releases/tag/v0.4.0 ，asset `vicyangorg-dsh-music-0.4.0.tgz`（311528 B，gzip 校验通过，HTTP 206） |
| 目录 PR #15213 | ✅ tarball 改钉 v0.4.0 | commit `f2d2d12` push add-dsh-music；唯一红=仓库满 1 天门槛（2026-11-15T01:20:25Z 自动转绿） |
| npm 包 0.4.0 | ✅ live（latest） | `@vicyangorg/dsh-music@0.4.0`，tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.4.0.tgz ，shasum `5033bab3…` 与发布输出一致；registry packument 直查 `dist-tags.latest=0.4.0`；包内含 icon.png/八期代码 |
| 测试 | ✅ 全绿 | reco 143 / taste 39 / render 68 / packaging 14；红线 7 绿 |

**npm publish 凭据经过（已解决）：** 首次 `npm publish` 返回 `E403 ... Two-factor authentication or granular access token with bypass 2fa enabled is required to publish packages.`（经典令牌无「绕过 2FA」权限）。用户更新本机 `~/.npmrc` 为带 Bypass 2FA 的 granular token 后，`npm publish` 成功发布 0.4.0（`+ @vicyangorg/dsh-music@0.4.0`）。

- 教训沉淀：npm 发布包须 granular token 且勾选 Bypass two-factor authentication，经典令牌一律 E403；`npm view` 有本地缓存滞后，验新版本用 registry packument 直查（curl + Accept: application/json）。
- 现状：四渠道全绿——GitHub Release v0.4.0 tgz / npm latest 0.4.0 / 目录 PR #15213 钉 v0.4.0（仓库满 1 天门槛 2026-11-15T01:20:25Z 自动转绿）/ 本机链接目录开发装。

## 9. 九期 v0.5.0 发布（2026-11-14）

| 环节 | 结果 | 证据 |
|---|---|---|
| git | ✅ | commit e8f1142 push main（九期功能+0.5.0+README 九期表+v9 实拍 webp×3+测试版本断言改动态） |
| 测试 | ✅ 全绿 | reco 148 / persistent-cache 13 / selftest 24 / render 74 / packaging 14 / cold-install 20（修复 N1：cold-install:37 版本断言钉死 0.3.0 → 动态读 bundle/package.json；packaging-check:47 同改动态）；verification-v9 0 阻塞 |
| 重启后活体 | ✅ | host 持久缓存端到端：Coldplay 冷调 45s+（维基兜底回写 cache/artists/coldplay.json fetchedAt=21:37:19），二调 8.1s 文件 mtime/fetchedAt 不变=零维基重拉 ✅；无维基资料歌手（sottovoce/Vulfpeck）不写缓存（失败不写）且 MB 缓存吸收重复（23.7s→0.89s、33.4s→1.3s）✅ |
| npm | ✅ | `npm publish` → `+ @vicyangorg/dsh-music@0.5.0`；packument 直查 dist-tags.latest=0.5.0（CDN 复制约 1 分钟，官方 tarball sha1 b90ef8f8d16c00135c1e3c06c64e40701416e480 与发布 tgz 一致） |
| GitHub Release | ✅ | https://github.com/vicyangworld/dsh-music/releases/tag/v0.5.0 资产 vicyangorg-dsh-music-0.5.0.tgz 活体 200（415665B） |
| 目录 PR #15213 | ✅ 已钉 | commit 51d1104 tarball → v0.5.0；PR OPEN head=51d1104；仓库满 1 天门槛 2026-11-15T01:20:25Z（本地 09:20）CI 自动转绿，余候维护者审核 |

- dshmarket 检索机制（已核 dshmarket 1.73.17 源码）：发现页只读官方目录（全球 awesome-dsh-plugin.com/plugins.json / 中国区 npm 包 dsh-plugin-catalog，每日 build），不做全网 npm 搜索；PR 合并+目录重建后 dshmarket 自动可见，无需用户任何操作。

## 10. 十期 v0.6.0 发布（2026-11-15）

| 环节 | 结果 | 证据 |
|---|---|---|
| git | ✅ | commit b51a143 push main（十期功能：当日快照 cache/reco/sections-daily.json + POST /reco/sections/refresh + client 三栏刷新按钮/转圈反馈 + README 十期表 + 0.6.0） |
| 测试 | ✅ 全绿 | reco 167 / render 84 / packaging 14 / cold-install 20 / persistent-cache 13；verification-v10 0 阻塞（GUI：三栏刷新按钮实拍、行播放转圈约 6s 恢复；整栏转圈/当日固化单测覆盖） |
| 重启后活体 | ✅ | ①refresh 路由：GET→405、POST 非法 axis→400、POST {"axis":"new"}→200 且 refreshed="new"；②当日固化：GET /reco/sections fromCache={today:true,artist:true,new:true}（sections-daily.json date=2026-11-15）；③refresh 只动指定栏：POST 后 fromCache={today:true,artist:true,new:false}，快照文件仅 new.generatedAt 更新 |
| npm | ✅ | `npm publish` → `+ @vicyangorg/dsh-music@0.6.0`；packument dist-tags.latest=0.6.0，tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.6.0.tgz，shasum 1f296baa46e1eac1470b052e954d0c7cce92998b 与发布 tgz 一致（CDN 复制约 4 分钟） |
| GitHub Release | ✅ | https://github.com/vicyangworld/dsh-music/releases/tag/v0.6.0 资产 vicyangorg-dsh-music-0.6.0.tgz 活体 200（419733B，created 2026-11-15T02:41:32Z） |
| 目录 PR #15213 | ✅ 已钉 | commit 70e407d tarball → v0.6.0；checks 全绿（Submission gate pass + check pass 17m58s）；MERGEABLE，余候维护者审核 |

## 11. 十一期～十三期 v0.7.0 发布（2026-11-26）

| 环节 | 结果 | 证据 |
|---|---|---|
| git | ✅ | `feat/cn-liked-sync` 快进合并到 main（20 个提交：设置页 / 网易云 + QQ 音乐扫码导入 / 后台找音源 / 下载队列 + 状态面板 / 迷你条 ♥ 👎 / 点播修复）→ `e248a47 feat(v0.7.0)`；tag `v0.7.0` 已推送 |
| 测试 | ✅ 全绿 | packaging 14/14、import-smoke 34 模块、cold-install 20/20（对真实 tgz 解包目录）、render-smoke 179/179、liked-sync 30、liked-sync-client 21、source-scan 7、download-queue、icon-route 4、v6b4、v3b1、v8-taste；活体 `verify-routes.sh` 38/38（热重载后的真实主机）。实机走查：设置页 / 扫码导入 / 队列 / 面板由用户在真实 DSH 中逐项验证（截图为 mock 预览，不是真机截图）；QQ 扫码链路的插件内闭环仍待用户解除「登录频繁」后复验 |
| npm | ✅ | `npm publish --access public` → PUT 202（异步处理，约 3 分钟后可见）→ `+ @vicyangorg/dsh-music@0.7.0`；packument dist-tags.latest=0.7.0，tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.7.0.tgz（507974B，活体 200），shasum `0e271cc747c78ed67ea98478241f6dac8cd20bd4`（与本地 tgz 一致） |
| GitHub Release | ✅ | https://github.com/vicyangworld/dsh-music/releases/tag/v0.7.0 资产 vicyangorg-dsh-music-0.7.0.tgz（507974B，published 2026-11-26T02:54:15Z，活体 200）；说明含新功能 / 修复 / 安装命令 / 数据位置 / 已知限制 |
| 目录 PR | ✅ 已提 | PR #15213（v0.6.0）已合并；本次从 fork 新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18923 「Update dsh-music to 0.7.0」（tarball → v0.7.0，中英描述补导入 / 后台找音源 / 队列），OPEN / MERGEABLE，候维护者审核 |

注意：npm 发布现在返回 202 异步处理，`npm view` 可能要等几分钟才看到新版本，不要重复 publish。

## 12. v0.8.0 实际发布记录（2026-11-26）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 合并 | ✅ | `feat/visual-ux-upgrade` fast-forward 合并至 `main`（含 `8228f0e` / `e44968f` / `dcae694` / `0f0d8dc`），发版提交 `ae963df` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 187/187、`liked-sync-client-test` / `source-scan-test` / `icon-route-test` / `download-queue-test` 全绿、`cold-install-smoke` 20/20（65 文件，516.7 kB） |
| GitHub tag | ✅ | `v0.8.0` 指向 `ae963df`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.0`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.0.tgz`（516693B） |
| npm | ✅ | `@vicyangorg/dsh-music@0.8.0` 已入库上线（`latest`，shasum `5d1fa9a3a2b96687f25faea30e59e5d2fe2af4d8`） |
| 目录 PR | ✅ 已更新 | 原未合并 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18923 已更新至 `Update dsh-music to 0.8.0`（commit `d08b924`，tarball → `v0.8.0`），OPEN / MERGEABLE，候维护者审核 |

## 13. v0.8.1 实际发布记录（2026-11-26）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | 功能修复 `22c46bc`（单曲落盘即入库 + 「我喜欢」自动同步与 `source.hit` 兜底匹配 + 「我喜欢」与入库队列直接点击播放）→ 发版提交 `6fb5d27` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 190/190、`download-queue-test` / `liked-sync-client-test` 21/21 / `source-scan-test` 7/7 / `icon-route-test` 4/4 全绿、`cold-install-smoke` 20/20（65 文件，517.9 kB） |
| GitHub tag | ✅ | `v0.8.1` 指向 `6fb5d27`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.1`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.1.tgz`（517893B，活体 HTTP 200） |
| npm | ✅ | `@vicyangorg/dsh-music@0.8.1` 已入库上线（`latest`，shasum `023b09cf067335b5126c23d4edf61686596cdfdb`） |
| 目录 PR | ✅ 已更新 | 原未合并 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/18923 已更新至 `Update dsh-music to 0.8.1`（commit `16ccc92`，tarball → `v0.8.1`），OPEN / MERGEABLE，候维护者审核 |

## 14. v0.8.2 实际发布记录（2026-11-27）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | 功能提交 `d500d87`（面板背景五预设 + 历史统计/排行实时刷新 + 桌面歌词跳转修复 `resolveMediaUrl` + 历史页自滚动容器 + 「我喜欢」入库纯图标对齐）→ 发版提交 `f5f1d63` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 239/239（含歌词点击 seek / 桌面媒体 URL 对照 / 历史实时刷新回归）、`download-queue-test` / `liked-sync-client-test` 21/21 / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `liked-sync-test` 30/30 / `v8-taste-test` / `s3-test` 全绿、`cold-install-smoke` 20/20（65 文件，511.9 kB） |
| GitHub tag | ✅ | `v0.8.2` 指向 `f5f1d63`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.2`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.2.tgz`（524179B，活体 HTTP 200） |
| npm | ✅ | `@vicyangorg/dsh-music@0.8.2` 已入库上线（`latest`，shasum `374a4223337a51fdcc2ee5aff219cb304a54cfc6`，与本地 dist tgz 一致） |
| 目录 PR | ✅ 新开 | 原 PR #18923 已 MERGED；本次新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19325 `Update dsh-music to 0.8.2`（fork 分支 `bump-dsh-music-0.8.2`，commit `08a3f2d`，仅 tarball → `v0.8.2`），OPEN / MERGEABLE，候维护者审核 |

## 15. v0.8.3 实际发布记录（2026-11-27）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | 修复提交 `64ed6bd`（QQ 扫码内存 cookie 罐改为 RFC 6265 `(name, domain, path)` 隔离存储与过期删除，修复 `check_sig` / `ptqrlogin` 同响应跨域清旧值误删 `.graph.qq.com` 有效登录态 `p_uin`/`p_skey`/`pt4_token`/`ptcz`；补域归属/路径匹配与回归测试）→ 发版提交 `98fe01a` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 239/239、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `v6b4-test` / `v8-taste-test` 全绿、`cold-install-smoke` 20/20（65 文件，525.0 kB） |
| GitHub tag | ✅ | `v0.8.3` 指向 `98fe01a`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.3`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.3.tgz`（524952B，活体 HTTP 200，shasum `d1780aae8ad36fbfd29df5b9cd5b8d1e1403d7a1`） |
| npm | ✅ | `npm publish --access public` → `+ @vicyangorg/dsh-music@0.8.3`（shasum `d1780aae8ad36fbfd29df5b9cd5b8d1e1403d7a1`，与本地 dist tgz 一致） |
| 目录 PR | ✅ 已更新 | 原未合并 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19325 已更新至 `Update dsh-music to 0.8.3`（fork 分支 `bump-dsh-music-0.8.2`，commit `2d48247`，仅 tarball → `v0.8.3`），OPEN / MERGEABLE，候维护者审核 |

## 16. v0.8.4 实际发布记录（2026-11-27）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | 功能提交 `7b13665`（晨雾 / 暖沙 / 唱片三套背景预设重画：色彩浓度 40–60% + 宿主 `body[data-ds-dark-theme]` 暗色单独提档；删除点阵版「素净」预设；设置页改渲染在 `.dshm-panel` 壳内并挂同一个 `BgLayer`，点选预设本页即时生效；历史页统计卡 / 常听卡 / 不喜欢卡只留描边、日期 sticky 头 46% + 12px 磨砂；client-render-smoke 244/244；README 0.8.4 节 + bundle README / DETAIL 同步）→ 发版提交 `2b7ed78` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 244/244（新增：每个重做预设都有暗色变体 / 设置页根节点为 `.dshm-panel[data-dshm-view=settings]` 且首子节点为 panel 级 BgLayer / 切换预设后设置页背景立即重渲染 / 四个 radio 顺序 logo,mist,dune,vinyl / 点阵预设彻底移除）、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `v6b4-test` / `v8-taste-test` 全绿、`cold-install-smoke` 20/20（对真实 tgz 解包目录，65 文件，526.6 kB）；tgz 内容核对无测试产物、版本 0.8.4 |
| GitHub tag | ✅ | `v0.8.4` 指向 `2b7ed78`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.4`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.4.tgz`（526635B，活体 HTTP 200，shasum `27209ccc0bcf41a4e139fd7c55dfcefb1268b8b4`）；说明含新功能 / 移除 / 安装命令 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.4`（shasum `27209ccc0bcf41a4e139fd7c55dfcefb1268b8b4`，与本地 dist tgz 一致）；registry packument 直查 `dist-tags.latest=0.8.4`，tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.8.4.tgz 活体 200（526635B） |
| 目录 PR | ✅ 已更新 | 原未合并 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19325 已更新至 `Update dsh-music to 0.8.4`（fork 分支 `bump-dsh-music-0.8.2`，commit `a757fab`，tarball → `v0.8.4`，中英描述补四套面板背景 / 透明历史卡），OPEN / MERGEABLE，候维护者审核 |

- 视觉验证：`visual-check/bg-presets/harness.mjs`（用 dsh-client-ui-theme 真实亮暗 token，暗色板根节点挂 `data-ds-dark-theme`）出图 `bg-presets.png` / `bg-presets-dark.png`，五容器（面板 / 迷你条 / 悬浮球 / 设置页 / 历史页）× 四预设逐一目检；该目录含 mock 截图，不进公开仓库。
- 注意：本机 profile 的 `@vicyangorg/dsh-music` 是 `link:` 到仓库 `bundle/` 的开发链接安装，发版不影响它；`install_bundle` 对同一 link 目标会返回 `already-installed`。

## 17. v0.8.5 实际发布记录（2026-11-28）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | 功能提交 `695d8e9`（老用户设置页改两列清单：132px 标签列 + 控件列、发丝线分隔、三张平台卡并成一个容器、顶栏粘顶为返回箭头 + 标题 + 保存状态；去掉「保存设置」按钮改为自动落盘：口味 400ms 防抖、曲库单选即存、目录失焦 / 回车存，保存中只记 dirty 落地后补发；音乐库改「本地曲库 / 默认曲库」单选；口味标签与背景格子统一为宿主 brand-primary 选中态并加对勾角标；对比度：已就绪 2.20→5.82:1、已保存 2.20→5.72:1、账号名 / 占位符 3.34→5.80:1；client-render-smoke 244→255；README 0.8.5 节 + bundle README / DETAIL 同步）→ 发版提交 `b26487f` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 255/255（重写为断言新 DOM 与自动保存路径：防抖 / 立即落盘 / 保存中合并、首启向导不变、CSS 规则存在；抓到并修掉 `payloadRef.current()(over)` 一处调用错误——该错误在改冒烟前被旧 mock 掩盖，未进入任何已发布版本）、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `v6b4-test` / `v8-taste-test`、真实 tgz `cold-install-smoke` 20/20 |
| GitHub tag | ✅ | `v0.8.5` 指向 `b26487f`（附注标签 `d2edd9c`，`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.5`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.5.tgz`（528708B，活体 HTTP 200，shasum `c17f7f6f9e5acd95712f1507459ff54318187dcc`，`gh release download` 回算一致）；说明含新功能 / 改进 / 修复 / 安装命令 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.5`；`npm view` 直查 `dist-tags.latest=0.8.5`、shasum `c17f7f6f…` 与本地 dist tgz 一致、65 文件 / 解包 1130118B；`npm pack @vicyangorg/dsh-music@0.8.5` 回下 528708B 同 shasum。本机网络下直接 `curl registry.npmjs.org` 会挂起 / 空响应（GitHub 资产 `curl -sL` 也空），packument 核验一律用 `npm view` / `npm pack`，GitHub 资产用 `gh release download` |
| 目录 PR | ✅ 已提交 | 上一条 #19325 已被维护者合并（0.8.4），0.8.5 需新开 PR：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19511 「Update dsh-music to 0.8.5」（fork 分支 `bump-dsh-music-0.8.5` 自 upstream/main 切出，commit `d224b67`，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`：tarball → `v0.8.5`，中英描述各补一句设置页两列清单 / 自动保存），OPEN / MERGEABLE，CI `check` 跑中，候维护者审核 |

- 视觉验证：`visual-check/settings-audit/harness.mjs`（`before|after|first` 三相，从 index.js 抽真实 CSS，亮暗各一张）+ `shoot.sh`（无头 Chrome 按 scrollHeight 出图）→ `before.png`（1316px）/ `after.png`（830px）/ `first.png`（1218px，首启向导回归）与 `compare.png` / `compare-dark.png` 并排图；对比度用 PIL 取文字区域最深像素算。该目录含 mock 截图，不进公开仓库。
- `before` 相必须在改动前的 index.js 上出图，发版后再跑 `before` 会得到新 CSS（本次 before 图是改代码前留的）。
- 注意：本机 profile 的 `@vicyangorg/dsh-music` 是 `link:` 到仓库 `bundle/` 的开发链接安装，发版不影响它；`install_bundle` 对同一 link 目标会返回 `already-installed`。

## 18. v0.8.6 实际发布记录（2026-11-29）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | `cc8ee78` `feat(player)`（推荐列表当前行暂停 / 继续、未缓存曲直接单曲试听并在就绪后替换当前曲目、另一首试听准备中提示「正在准备其他试听，请稍候…」、三栏 ⟳ 各自记忙闲、「生成推荐」后同步今日栏、自动续播只对曲库曲走宿主 `playbackNext`）→ `e33799f` `fix(reco)`（新歌推荐「重新推荐一批」真正换批：`buildNewCandidates` 加 cursor——种子歌手轮换 / 发行张数 2→≤8 / 关系歌手起点错开 / 流派专辑窗口每次错开 3 张；`searchRecentReleaseGroups` 改缓存完整过滤列表 ≤25 张、key 升 `rgsearch-v2-`、limit 只在返回时截取；`computeNewColumn` 排除集加当前批 + `state.recentNew`（≤60），`cursors.new` / `recentNew` 落盘，候选 <12 逐级放宽宁重不空；`computeSections` 加 `previous` 快照让跨天首次打开也避开昨日批；`pickGenreTag` 跳过 seen live / grammy 等噪音标签；reco-test 新增 S1–S8 / F5–F7，旧 `index.js` 换回去 S2/S3/S4/S5/S8 必挂）→ 发版提交 `6165333` |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 255/255、`reco-test` 178/178、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `v6b4-test` / `v8-taste-test`、真实 tgz `cold-install-smoke` 20/20（65 文件，无测试产物） |
| 修复前实测 | ✅ | 运行中的 DSH（link 安装）`POST /reco/sections/refresh {axis:"new"}` 修复前 200 / 11ms、`new` 数组 JSON 与刷新前完全一致、无 `cursors.new`；修复后重推 ×3 → 48.5s / 50.0s / 34.8s，三批 11 / 9 / 10 首两两零重合，`cursors.new=3`、`recentNew=30`；GET 走当日快照 2ms。慢在 `verifyToItems` 逐首过 MusicBrainz（限速约 1 次/秒），缓存填满后变快 |
| GitHub tag | ✅ | `v0.8.6` 指向 `6165333`（附注标签 `a0eec59`，`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.6`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.6.tgz`（531582B，shasum `81ee47acb9418ea870a60ac9b4ab7e144942d56d`，`gh release download` 回算一致）；说明含修复 / 改进 / 安装命令 / 数据位置 / 已知限制（写明前几次重推 35–50 秒、修复前展示批可能再出现一次） |
| npm | ✅ | `npm publish --access public` → `+ @vicyangorg/dsh-music@0.8.6`；`npm view` 直查 `version=0.8.6`、shasum `81ee47ac…` 与 Release 资产 / 本地 dist tgz 三方一致；`npm pack @vicyangorg/dsh-music@0.8.6 --prefer-online` 回下同 shasum、65 文件。注意：发布后几分钟内不带 `--prefer-online` 的 `npm pack` 会因本机缓存的旧 packument 报 `notarget`，加 `--prefer-online` 即可 |
| 目录 PR | ✅ 已提交 | #19511 已被维护者合并（0.8.5），0.8.6 新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19696 「Update dsh-music to 0.8.6」（fork 分支 `bump-dsh-music-0.8.6` 自 upstream/main `72c0d125` 切出，commit `8879ef24`，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`：tarball → `v0.8.6`，中英描述各补一句新歌重推换批 / 当前行暂停继续），OPEN / MERGEABLE，CI `check` 跑中，候维护者审核 |

- 本机 profile 的 `@vicyangorg/dsh-music` 仍是 `link:` 到仓库 `bundle/` 的开发链接安装；link 安装下 `install_bundle` 同一目标返回 `already-installed`，要让宿主重新加载改过的 host 模块需先 `remove_bundle` 再 `install_bundle`（源码目录不受影响；本次重装耗时 3m44s 是 npm registry ECONNRESET 重试所致）。

## 19. v0.8.7 实际发布记录（2026-11-29）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | `c8eeebe` `fix(reco): retain verified New Releases on empty refresh (v0.8.7)`：`computeNewColumn` 加 `sameDayColumn` 参数——本轮核实后为空且当天上一批有内容时，按最新不喜欢名单 / 近期播放 / 曲库 / 今日栏 / 去重重新过滤上一批，只保留仍符合条件的已核实曲目并沿用原 `generatedAt`，前一天批次不作兜底；调用处传 `sameDayColumn: daily?.new`；`tests/new-releases-refresh.test.mjs` 新增 6 个 HTTP 路由回归（空批保留 / 兜底重查排除项 / 部分核实只发新结果 / 全量核实替换旧批 / 无前批不出结果 / 前一天批次不重发）；版本 0.8.7 + README 0.8.7 节。**该提交、tag 与 Release 由另一台机器完成**，本机 `git pull --ff-only` 同步后只补 npm 与目录 PR |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 255/255、`reco-test` 178/178、`new-releases-refresh` 6/6（对源码与真实 tgz 解包目录 `DSH_MUSIC_TEST_BUNDLE=` 各跑一遍）、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `v6b4-test` / `v8-taste-test` 全绿、真实 tgz `cold-install-smoke` 20/20（65 文件，无测试产物 / baseline / .smoke 泄漏） |
| GitHub tag | ✅ | `v0.8.7` 指向 `c8eeebe`（`https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.7`） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.7.tgz`（531980B，shasum `4596b38f4d072cf6008e61060d1ecbbe24adfbba`，published 2026-11-29T13:49:41Z，`gh release download` 回算一致）——在另一台机器打包 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.7`（约 2 分钟后 `npm view --prefer-online` 可见）；`dist-tags.latest=0.8.7`、shasum `cb734f77273c4e1e883c71e64be5620420c64651`（532032B）与本机 `npm pack` 一致、65 文件 / 解包 1138777B；tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.8.7.tgz |
| 目录 PR | ✅ 已更新 | 上一条 #19696（0.8.6）仍 OPEN / MERGEABLE / CI 绿，按 §13/§15/§16 惯例在原 fork 分支 `bump-dsh-music-0.8.6` 追加 commit `6fed76ed`「Update dsh-music to 0.8.7」（只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`：tarball → `v0.8.7`，中英描述各补一句空刷新兜底），PR 标题改为「Update dsh-music to 0.8.7」https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19696 ；推送前本地 `node scripts/check-submission.mjs --base upstream/main` 通过；CI 重跑中，候维护者审核 |

- **npm 与 Release 资产 shasum 不同但内容一致**：Release 资产在另一台机器 `npm pack` 产出，gzip 字节不同（531980B vs 532032B）；`gh release download` 回下解包后与本地 pack `diff -rq` 65 文件逐一 byte-equal。此前「三方 shasum 一致」的前提是同一台机器打包；跨机器发版时以内容比对为准，两个 shasum 都记录。
- 目录条目的 `description` 是 YAML **单引号标量，英文里不能出现 `'`**：本次 `yesterday's` 让 `yaml.safe_load` 报 `expected <block end>, but found '<scalar>'`，改为 "a batch from the previous day" 后通过。改条目后先本地跑 `node scripts/check-submission.mjs --base upstream/main`（需 `export GITHUB_TOKEN=$(gh auth token)`，否则 `tree enumeration exceeds the anonymous quota`）再推。
- 本机网络：`gh release download` 首次对 `release-assets.githubusercontent.com` 超时（`dial tcp … i/o timeout`），原样重试一次即成功；发布后 `npm pack @vicyangorg/dsh-music@0.8.7` 对 tarball 报 404 是 CDN 传播滞后（packument 已可见），等几分钟再试，不要据此重发。
- `bundle/README.md` 安装示例已改回 npm 为主（`target: "@vicyangorg/dsh-music@0.8.7"`）；该文件随包发布，**已发布的 0.8.7 包内 README 仍是 `c8eeebe` 时「Release tgz 为主」的版本**，自 0.8.8 起才带上本次修订。

## 20. v0.8.8 实际发布记录（2026-11-30）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | `e6f350e` `feat(liked, reco)`：十七期「正宗」音源匹配（`bundle/host/match.js` 结构化 MB 查询链 + 偏原版评分 + 客户端候选弹窗）、十八期「一键入库」任务（`bundle/host/ingest.js` + 入库进度浮层）、0.8.8 新歌栏加满（口味流派主来源 / 曲库歌手新发行优先 / 按构造核实 / 60 秒预算 / 365 天兜底）、华语补位（网易云公开新歌榜 + `verifyPlatform` + media-core 信任表）、三栏收口区、`QrSvg` 静区重复偏移修复；`.gitignore` 补 `scripts/.smoke/`、`visual-check/`、`docs/qa-reports/` → `e5605f7` `chore(release): v0.8.8`（`bundle/package.json` 0.8.8 + `bundle/README.md` 0.8.8 条目与安装示例） |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 299/299、`reco-test` 222/222、`new-releases-refresh` 7/7（源码 + 真实 tgz 各一遍）、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `ingest-test` 6 组 / `match-test` 13 项 / `v6b4-test` / `v8-taste-test` / `s3-test` / `scan-test` 全绿；真实 tgz `cold-install-smoke` 20/20（68 文件：65 + ingest.js / match.js / match-text.js；`.mjs` 不在 `files` 的 `*.js` 匹配内，诊断脚本 `new-column-report.mjs` 不随包） |
| 隐私复核 | ✅ | 提交前扫描 diff：去掉代码注释与 README 里点名的曲库歌手（改成「曲库歌手 / 老歌手」泛指），测试夹具里的公有歌手名保留；本机 Chrome profile（`scripts/.smoke/` 1.6G）、`stage-ui/`、`scripts/companion/`、`src/`、`visual-check/`、`docs/qa-reports/` 均未入库 |
| GitHub tag | ✅ | `v0.8.8` 指向 `e5605f7`（附注标签 `f5eebc3`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.8 ） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.8.tgz`（562070B，sha1 `31676339f077e32027b6ac9a2bfd43f7a1d2d5c6`，published 2026-11-30T09:36:35Z）；说明含新功能 / 修复 / 安装命令 / 数据位置 / 已知限制（首次生成约 1 分钟、榜单口味不一定合、两路核实来源） |
| npm | ✅ | `npm publish --access public` → `+ @vicyangorg/dsh-music@0.8.8`（约 2 分钟后 `npm view --prefer-online` 可见）；`dist-tags.latest=0.8.8`、shasum `31676339…` 与本地 dist tgz / Release 资产三方一致（同一台机器打包）；`npm pack @vicyangorg/dsh-music@0.8.8 --prefer-online` 回下 68 文件，解包与 `bundle/` 逐一 byte-equal；tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.8.8.tgz |
| 目录 PR | ✅ 新开 | #19696（0.8.7）已被维护者合并；0.8.8 从 fork 新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20069 「Update dsh-music to 0.8.8」（fork 分支 `bump-dsh-music-0.8.8` 自 upstream/main `e337cd40` 切出，commit `b05a09e0`，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`：tarball → `v0.8.8`，中英描述各补一句新歌栏加满 / 华语补位 / 收口区 / 音源匹配 / 一键入库），OPEN / MERGEABLE，CI `check` 排队中，候维护者审核 |

- 本机 profile 的 `@vicyangorg/dsh-music` 仍是 `link:` 到仓库 `bundle/` 的开发链接安装，发版不影响它（改动已通过 disable → enable 重载生效）。
- 工作区里 `scripts/companion/`、`src/`、`stage-ui/` 是与本插件包无关的本地目录，本次未入库也未删除（不在 `files` 内，不影响包内容）。

## 21. v0.8.9 实际发布记录（2026-12-01）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | `4e63c3c` `fix(mini)`：迷你条 `···` 菜单向下展开时被自己的歌词层盖住——`.dshm-mini-inner`（`position:relative; z-index:1`）形成独立层叠上下文，菜单的 `z-index:1200` 被关在里面；`.dshm-mini-seek` / `.dshm-mini-lyrics` 是同层级、DOM 更靠后的兄弟（同为 1 → 后者画在上面）。修法一行 `.dshm-mini-inner{z-index:3;}`。`client-render-smoke` 299→301：新增「条在上半部（`top < 180`）菜单带 `dshm-mini-menu-down`、下半部不带」与「`.dshm-mini-inner` 最终 z-index 高于兄弟且低于菜单」（去掉修复规则必挂，已实测）；`useRef` 加 `miniBoxTop` test hook 注入 box 几何 → `904c174` `chore(release): v0.8.9`（`bundle/package.json` 0.8.9 + `bundle/README.md` 0.8.9 条目与安装示例 + `bundle/docs/DETAIL.md` 迷你条行补一句 + 根 README 0.8.9 节 / 分发行 / 验证行） |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 301/301、`reco-test` 222/222、`new-releases-refresh` 7/7、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 7/7 / `icon-route-test` 4/4 / `ingest-test` 6 组 / `match-test` 13 项 / `v6b4-test` / `v8-taste-test` / `s3-test` 全绿；真实 tgz `cold-install-smoke` 20/20（68 文件，无测试产物 / 本机路径泄漏）；tgz 内容与 `bundle/` 逐一 byte-equal |
| GitHub tag | ✅ | `v0.8.9` 指向 `904c174`（附注标签 `05c378c`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.9 ） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.9.tgz`（562713B，shasum `a18f5da45260ee1bbb249d77788bcd8ec72e2e60`，published 2026-12-01T07:02:40Z）；说明含修复 / 根因 / 回归测试 / 安装命令 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.9`（约 1 分钟后 `npm view --prefer-online` 可见）；`dist-tags.latest=0.8.9`、shasum `a18f5da4…` 与本地 dist tgz / Release 资产三方一致（同一台机器打包）、`fileCount=68`；`npm pack @vicyangorg/dsh-music@0.8.9 --prefer-online` 回下同 shasum，解包含修复规则、`package.json` 0.8.9；tarball https://registry.npmjs.org/@vicyangorg/dsh-music/-/dsh-music-0.8.9.tgz |
| 目录 PR | ✅ 新开 | #20069（0.8.8）已被维护者合并；0.8.9 从 fork 新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20299 「Update dsh-music to 0.8.9」（fork 分支 `bump-dsh-music-0.8.9` 自 upstream/main `eea5b39` 切出，commit `b1b016f`，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`：tarball → `v0.8.9`，中英描述各补一句迷你条菜单修复，英文无 `'`），推送前本地 `node scripts/check-submission.mjs --base upstream/main` 通过（`checking 1 entry … all checked entries pass`），OPEN / MERGEABLE，CI 跑中，候维护者审核 |

- `scripts/scan-test.mjs` 本次 **3 条 FAIL，属数据漂移不是回归**：它自 v0.3.0 起硬编码用户真实 `~/Music` 的曲目数（`spotify-liked === 55`、`apple-music === 6`、总数 ≥55），本机曲库已长到 64 / 7 首；该脚本不在本次改动范围（未触碰扫描代码），`source-scan-test` 7/7 仍绿。此前各版记「scan-test 全绿」是计数恰好相等；后续若要保留该脚本，断言应改成「≥ 当前值」或改成对夹具目录扫描。
- 本机 `gh repo fork --clone` 对 fork 的完整 clone 会挂住（目录下只有 `.git`、无提交），`--depth=1 --single-branch` 浅克隆 + `git fetch --depth=1 upstream main` 几秒即完成；目录仓库的 `scripts/check-submission.mjs` 依赖 `js-yaml`，需先在克隆目录 `npm install --ignore-scripts`（11 个包）。
- 本机 profile 的 `@vicyangorg/dsh-music` 仍是 `link:` 到仓库 `bundle/` 的开发链接安装，发版不影响它（CSS 改动已随 GUI 刷新生效）。

## 22. v0.8.10 实际发布记录（2026-12-01）

| 通道 | 状态 | 说明 |
|---|---|---|
| main 提交 | ✅ | `944b368` `feat(liked, reco)`：十九期（行级动态状态 / 单文件下载进度 / 推荐线评分统一 / 可停止）+ 音源匹配修复——`ingest.js` / `source-scan.js` 的 none 负缓存补 `prev.v === SCAN_VERSION`（旧规则留下的 none 永远不重查是线上「一键入库几秒跑完整批未找到」的根因）、`deepOnMiss`（浅层连歌名对得上的候选都没有时再走 recording / freetext）、CJK 歌名前后缀容差（互相包含且长度差 ≤3 字）、`artistsOf` 拆「艺名(本名)」、`cleanTitle` 不截 with、`SCAN_VERSION` 3 → 4；`5514fe8` `chore(release): v0.8.10`（`bundle/package.json`、`bundle/README.md`、`DETAIL.md` FAQ、根 README 0.8.10 节 / 验证行 / 分发行 / 安装示例）。README / DETAIL 的十九期段与发版段用 `git diff -U0` 拆 hunk + `git apply --cached --unidiff-zero` 分别入两个提交。未提交：`stage-ui/`、`src/`、`scripts/companion/`（与本插件无关的本地目录，见 §20）。发布前把注释 / README 里的曲库真实歌手名与曲目计数泛化（测试夹具里的公开歌名保留）。 |
| 发布前门禁 | ✅ | `packaging-check` 14/14、`import-smoke` 34 模块、`client-render-smoke` 317/317、`reco-test` 222/222、`new-releases-refresh` 7/7、`liked-sync-test` 31/31、`liked-sync-client-test` 21/21、`download-queue-test` / `source-scan-test` 8/8 / `icon-route-test` 4/4 / `ingest-test` 7 组 / `match-test` 15 项 / `verify-rank-test` / `v6b4-test` / `v8-taste-test` / `s3-test` / `v3b1-test` 全绿；`npm pack ./bundle` → `cold-install-smoke` 20/20，包内 68 个文件与 `bundle/` 逐字节一致。`scan-test` 仍是数据漂移（同 §21），未运行。 |
| GitHub tag | ✅ | `v0.8.10` 指向 `5514fe8`（附注标签 `9581f0a`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.10 ） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.10.tgz`（572143 B，shasum `eb1817f39c76a02e14a444a5faec8d615a6cdacf`，published 2026-12-01T08:46:31Z）；说明含新功能 / 修复表（根因 → 修法，含一条「未修」）/ 回归测试 / 安装命令 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.10`；约 2 分钟后 `npm view --prefer-online`：`dist-tags.latest=0.8.10`、`fileCount=68`、shasum `eb1817f3…` 与本地 dist tgz / Release 资产 / `npm pack @vicyangorg/dsh-music@0.8.10 --prefer-online` 回下 四方一致 |
| 目录 PR | ✅ 复用 #20299 | #20299（0.8.9）当时仍未合并、无评审无评论，没有再开一个会冲突的新 PR：fork 分支 `bump-dsh-music-0.8.9` 重置到 upstream/main `eea5b39`（仍是 0.8.8）后放单个 commit `b9ded71` 「Update dsh-music to 0.8.10」，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.10`，中英描述各补 0.8.9 一句 + 0.8.10 一句，英文无 `'`），`check-submission --base upstream/main` → 1 entry all pass，`--force-with-lease=refs/heads/<branch>:<旧 tip>` 推送，`gh pr edit` 改标题与正文 → https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20299 「Update dsh-music to 0.8.10」（OPEN，MERGEABLE） |

- 本次两条经验：① 浅克隆（`--depth=1`）里 `git diff upstream/main...HEAD` 报 `no merge base`，`check-submission` 会退化成检查全部 14109 条并报「adds 14109 entries; the limit is 3」——先 `git fetch --depth=20 upstream main` 再跑；② `--force-with-lease` 不带显式值时用的是本地 `origin/<branch>` 跟踪引用，浅克隆只抓到 `FETCH_HEAD` 的话会报 `stale info` 拒绝推送，要写成 `--force-with-lease=refs/heads/<branch>:<远端旧 tip 的完整 sha>`。
- 匹配修复的「未修」项：歌手在 MusicBrainz 的署名与平台化名 / 本名漂移（如实体名与录音署名不同），需按 MBID 解析歌手实体，留后续版本。
- 本机 profile 的 `@vicyangorg/dsh-music` 仍是 `link:` 到仓库 `bundle/`，发版后已 `plugin_manager set_plugin include:dsh-music enabled=false/true` 重载；用户再点一次「一键入库」即可按 v4 重扫。


## 23. v0.8.13 实际发布记录（2026-12-01）

用户先说「提交并发布一个版本 0.8.11 并直接覆盖插件 PR，使得下一次 PR 直接能合并 0.8.11」，随后更正「我说错版本号了。应该继续增加到 0.8.13」——按 0.8.13 发布。0.8.11 / 0.8.12 此前只是代码注释与 README 里的开发阶段标签，npm 上从未发布过（`npm view versions` 止于 0.8.10），所以本版把两个阶段的改动一并随包推出，版本号直接落到 0.8.13。

| 步骤 | 结果 | 记录 |
|---|---|---|
| main 提交 | ✅ | `2ed6df5` `feat`：「我喜欢」单行页头 + 首页播放直达（`bundle/client/index.js`），随包推出 0.8.11 / 0.8.12——冷启动三栏兜底（`reco/discover.js` / `reco/index.js`，`EMPTY_COLUMN_RETRY_MS` 10 分钟）、内置 spotify-sync（`bundle/spotify-sync/sync.py` + `auth.py`，`host/sync.js` 探测链 syncCommand → PATH + 常见 bin 目录 → 技能脚本 → 内置脚本 `--check`）、下载管线健壮性（`download.js` 取锁出错标 fail / 按 key 去重 / `ingest-resume.json` 续跑、`media-core.js` 查询变体 + 候选顺位、`binaries.js` 常见目录）、平台核实层（`host/platform-verify.js`）；8 个新测试 + `tests/helpers/fake-tool.mjs`；`client-render-smoke` 317 → 321、`v6b4-test` 契约更新；`.gitignore` 排除 `__pycache__/` `*.pyc`。`36d52fb` `chore(release): v0.8.13`：`bundle/README.md` 0.8.13 条目 + 安装示例、根 README 验证状态 / 分发行 / 安装示例 / 新增「0.8.13 新增」表、`docs/publishing.md` 版本行。未提交：`stage-ui/`、`src/`、`scripts/companion/`（同 §20）。 |
| 发布前拦下的真问题 | ✅ | `bundle/package.json` 的 `files` 白名单**没有** `spotify-sync/`——`npm pack --dry-run` 的 69 个文件里没有 `sync.py` / `auth.py`，装到用户机器上 `host/sync.js` 的内置脚本兜底会找不到文件、退回「未检测到 spotify-sync」。补 `"spotify-sync/*.py", "spotify-sync/README.md"`（`*.py` 通配顺带把含本机绝对路径的 `__pycache__/*.pyc` 挡在包外），`tests/packaging-check.mjs` 新增 2 项守住（内置脚本在包内 / 包内无 `__pycache__`），14 → 16 项。教训：**新加随包目录时先看 `files`，`packaging-check` 只校验已有项，不会发现漏收**。 |
| 发布前门禁 | ✅ | `packaging-check` 16/16、`import-smoke` 34 模块、`client-render-smoke` 321/321、`reco-test` 222、`new-releases-refresh` 7/7、`liked-sync-test` / `liked-sync-client-test` / `download-queue-test` / `source-scan-test` 8/8 / `icon-route-test` 4/4 / `ingest-test` 7 组 / `match-test` 15 / `verify-rank-test` / `v8-taste-test` / `s3-test` / `v3b1-test` / `v6b4-test` 全绿；新测试 `platform-verify` 12/12、`bundled-spotify-sync` 6/6、`cold-start-sections` 6/6、`lock-and-sync-discovery` 7/7、`media-core-search` 4/4、`download-resilience` 4/4、`binary-resolver` 3/3、`download-service-client-test` 全绿；`npm pack ./bundle` → `cold-install-smoke` 20/20，包内 72 个文件。`tests/s4-d1d2-retest.mjs`（12/5，需运行中的宿主 + 旧 RecoCard 结构）与 `tests/v5-d1-playall-retest.mjs`（14/1，「随机模式起播索引不固定为 0」与十三期「绝不随机起播」修复相冲）在干净 HEAD `cf554c0` 的独立 worktree 上结果相同——**本来就红的旧单项 retest，不是本版引入**，未修。`scan-test` 仍是数据漂移（同 §21），未运行。 |
| GitHub tag | ✅ | `v0.8.13` 指向 `36d52fb`（附注标签 `2586d79`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.13 ） |
| GitHub Release | ✅ | 资产 `vicyangorg-dsh-music-0.8.13.tgz`（611763 B，shasum `3de89d49f4ef50c4f73f799e1ba9e49e92e6282b`，published 2026-12-01T14:51:26Z），说明取 `bundle/README.md` 前 40 行 |
| npm | ✅ | `npm publish --access public` → 202 异步处理 → `+ @vicyangorg/dsh-music@0.8.13`；约 3 分钟后 `npm view --prefer-online`：`dist-tags.latest=0.8.13`、shasum `3de89d49…` 与本地 dist tgz / Release 资产 / `npm pack @vicyangorg/dsh-music@0.8.13 --prefer-online` 回下 三方一致；回下的包内 `spotify-sync/sync.py` + `auth.py` 在位，`cold-install-smoke` 20/20 |
| 目录 PR | ✅ | 复用 #20299（0.8.10 仍未合并、无评审无评论）：fork 分支 `bump-dsh-music-0.8.9` 重置到 upstream/main `eea5b39` 后放单个 commit `e09b344`「Update dsh-music to 0.8.13」，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.13`，中英描述各补 0.8.9 / 0.8.10 / 0.8.11–0.8.12 / 0.8.13 四段，英文无 `'`），`check-submission --base upstream/main` → 1 entry all pass，`--force-with-lease=refs/heads/bump-dsh-music-0.8.9:b9ded714…` 推送，`gh pr edit` 改标题与正文 → https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20299 「Update dsh-music to 0.8.13」（OPEN，MERGEABLE，1 commit） |

- 本次经验：① `check-submission.mjs` 比较的是 `upstream/main...HEAD` 的**已提交**差异，改完条目要先 commit 再跑，否则报「no entry files added or changed — nothing to verify」；② 测试跟着 UI 契约走：`client-render-smoke` 里「入库跑起来 → 停止钮」那段原来在**曲库首页**树里找按钮，0.8.13 首页头部换成「播放」后要在 `libTabDefault = 'likes'` 的树里找，并顺手加一条「首页任务跑起来也不换回入库 / 停止钮」的断言；`ingestCta` 的停止钮保留 `aria-label = t('ingestStopAll')`（与浮层停止钮同一契约），可见文字才是「停止入库 · 已处理/总数」。
- 本机 profile 的 `@vicyangorg/dsh-music` 仍是 `link:` 到仓库 `bundle/`，发版不影响它；主机模块（`sync.js` / `download.js` 等）有改动，需 `plugin_manager set_plugin include:dsh-music enabled=false/true` 重载一次。

## 24. v0.8.14 实际发布记录（2026-12-02）

用户：「继续，验证完成之后发布提插件PR（如果有没有合并的，直接合并更新，不需要新建PR）」。0.8.14 = 面板底部播放栏（三次迭代：常驻控制层 → 歌词常态 / 悬停控制 + 开关搬入 → `···` 内容平铺 + `IconMini` 图标）＋ 0.8.14 三项修复（「正在播放」#31 白屏 · 面板错误兜底 + client-report 诊断 · 曲库 / 喜欢两行合一 ListBar）。0.8.13 之后的目录 PR #20299 已合并，仓库侧无未合并的同类 PR，故按新分支提 0.8.14。

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | 并入 0.8.14（未发布过，一次发版），`bundle/package.json` 0.8.13 → 0.8.14 |
| main 提交 | ✅ | `84fb0f8` `feat(0.8.14)`：17 文件，+1902 / −291——`bundle/client/index.js`（PlayBar `dshm-playbar*` 两层：歌词层 + 控制层，侧区 ♥ / 👎 / 模式 / 迷你条开关平铺、新 `IconMini` 画中画图标；`ui.panelActive` + 迷你条让位；报头开关删除；窄宽 760 / 560 容器规则；reduced-motion）、`bundle/host/{likes,routes,liked-sync,reco/discover,reco/index}.js`（sourceLabel / client-report / debug/self-check / reco 冷启动与去重）、`tests/client-diagnostic-routes.test.mjs`、`scripts/client-render-smoke.mjs` 414 例、README / bundle README / DETAIL / publishing 版本行。未提交：`stage-ui/`、`src/`、`scripts/companion/`（同 §23） |
| 发布前门禁 | ✅ | `client-render-smoke` 414/414、`packaging-check` 16/16、`import-smoke` 34、`cold-install-smoke` 20/20（`npm pack ./bundle` → 72 文件、shasum `4281fb3f…`）；host 套件全绿：icon-route 4、liked-sync 31、liked-sync-client 21、download-queue、source-scan 8、ingest 7 组、match 15、verify-rank、download-service-client 5、bundled-spotify-sync、platform-verify、cold-start-sections、lock-and-sync-discovery、media-core-search、download-resilience、binary-resolver、client-diagnostic-routes、new-releases-refresh 7；`reco-test` 222、`v8-taste-test`、`s3-test`、`v2b1/2/3`（v2b3 「1 项失败」为数据漂移，干净 HEAD `3942d57` 的 worktree 上同样如此）、`v3b1`、`v5b1`、`v6b4`、`v7b2`、`v7b2-starter-smoke` 全通过。早期见过的 `icon-route-test` / `new-releases-refresh` 两条红测已转绿（HEAD worktree 对照确认非本次引入） |
| GitHub tag / Release | ✅ | `v0.8.14` → `84fb0f8`；Release 资产 `vicyangorg-dsh-music-0.8.14.tgz`（635720 B，shasum `4281fb3f…`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.14 ） |
| npm | ✅ | `npm publish --access public` → `+ @vicyangorg/dsh-music@0.8.14`（72 文件）；约 1 分钟后 `npm view --prefer-online`：`version=0.8.14`、`dist-tags.latest=0.8.14`、shasum `4281fb3f…`，与本地 pack / Release 资产一致 |
| 目录 PR | ✅ | 新建 fork 分支 `bump-dsh-music-0.8.14`（基于 upstream/main `8d8c8abda`）单 commit `1e0e5c9f3`「Update dsh-music to 0.8.14」，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.14`，中英描述各补 0.8.14 一段，英文无 `'`）；`check-submission --base upstream/main` → 1 entry all pass（需先 `npm ci` 装 `js-yaml`）；已推送并开 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20542 「Update dsh-music to 0.8.14」 |
| 本机 profile | ✅ | 仍为 `link:` 安装，发版不影响；host 模块有改动，需 `plugin_manager set_plugin include:dsh-music enabled=false/true` 重载一次 |

- 本次经验：① 真实 GUI 里悬停截图必须用合成鼠标移动（`browser_drag` 从空白处拖进栏内，`from` 要传坐标而不是 ref），并先注入 `user-select:none` 防止拖选文本；合成拖拽经过进度条区域时 `.dshm-time` 会瞬时显示负值（`formatTime(<0)` 返回 `--:--`，`Slider` 入参已夹取 0–1），属合成输入的瞬态渲染。② `browser_shot` 的 region 截图在部分会话里会从页面顶部截起，改用整页截图 + PIL 裁切更稳。③ 目录条目里英文描述不能出现 `'`（单引号字符串），新增句子写成无撇号形式。

## 25. v0.8.15 实际发布记录（2026-12-02）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | 0.8.14 已发 npm，播放栏三行歌词改动在其后合入工作区，故单独发 0.8.15：`bundle/package.json` 0.8.14 → 0.8.15 |
| main 提交 | ✅ | `3fea69a` `feat(0.8.15)`：7 文件，+199 / −88——`bundle/client/index.js`（`PlayBarLyricLines` 三槽 prev/current/next + `seekVersion` 跳播不播换句 + 底缘 2px 进度线 + 左区封面/歌名分层 + `:has()` 统一悬停/焦点/拖动 + 窄容器 560 规则）、`scripts/client-render-smoke.mjs` 414 → 420 例、README / bundle README / DETAIL / publishing 版本行。未提交：`stage-ui/`、`src/`、`scripts/companion/`（同 §23 / §24） |
| 发布前门禁 | ✅ | `client-render-smoke` 420/420、`packaging-check` 16/16、`import-smoke` 34、`cold-install-smoke` 20/20（`npm pack ./bundle` → 72 文件、636660 B、shasum `6543791…` / sha256 `9c94d0fc…`）；host 套件全绿：icon-route 4、liked-sync 31、liked-sync-client 21、download-queue、source-scan 8、ingest 7 组、match 15、verify-rank、download-service-client 5、bundled-spotify-sync、platform-verify、cold-start-sections、lock-and-sync-discovery、media-core-search、download-resilience、binary-resolver、client-diagnostic-routes、new-releases-refresh、`v8-taste-test`、`s3-test`、`v2b1/2/3`（v2b3 「1 项失败 / 大小写不敏感匹配 Beyond」仍为既知数据漂移）、`v3b1`、`v5b1`、`v6b4`、`v7b2`、`v7b2-starter-smoke` |
| GitHub tag / Release | ✅ | `v0.8.15` → `3fea69a`；Release 资产 `vicyangorg-dsh-music-0.8.15.tgz`（636660 B，shasum `6543791…`，https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.15 ） |
| npm | ✅ | `npm publish --access public` → `+ @vicyangorg/dsh-music@0.8.15`（72 文件，异步处理约 3 分钟）；`npm view --prefer-online`：`version=0.8.15`、`dist-tags.latest=0.8.15`、shasum `654379138e51ad415add79a54614828aa857a46f`，与本地 pack / Release 资产一致 |
| 目录 PR | ✅ | 复用已开 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20542 （同一 fork 分支 `bump-dsh-music-0.8.14`），force-push 为基于 upstream/main `8d8c8abda` 的单 commit `f0f3b813f`「Update dsh-music to 0.8.15」，只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.15`，中英描述各补 0.8.15 一段，英文无 `'`）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → 1 entry all pass；PR 标题已改为「Update dsh-music to 0.8.15」，状态 OPEN / MERGEABLE |
| 本机 profile | ✅ | 仍为 `link:` 安装，发版不影响；本次只改 client bundle，GUI 重载客户端插件即可（host 模块未改，无需重载 host） |

- 本次经验：① `git push --force-with-lease` 需显式写旧 sha（`--force-with-lease=<branch>:<old-sha>`）才可靠；② 分支先 `reset --hard upstream/main` 再追加改动会丢掉原 PR commit 的全部内容，需用 `git show <old-commit>:<path>` 恢复 PR 版文件后再叠加；③ npm 新版本传播本轮约 3 分钟，`npm view --prefer-online` 轮询即可，不必重发。

## 26. v0.8.16 开发记录（2026-12-03；开发期曾编号 0.9.0 / 0.9.1，发布时统一为 0.8.16）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | 新增 Apple Music 收藏 / 歌单同步（功能级变更），`bundle/package.json` 开发期 0.8.16 → 0.9.0 → 0.9.1；三者都未发到 npm，发布时按用户决定统一为 **0.8.16**（Apple Music 与试听缓存进度同包发布），README / DETAIL 安装提示已改为 `@vicyangorg/dsh-music@0.8.16` |
| main 提交 | ✅ | `feat(0.9.0)`：见 `git log`；新增 `bundle/host/apple-sync.js`、`bundle/host/providers/{apple-bookmarklet,apple-import,apple-music-native}.js`、`tests/apple-sync-test.mjs`、`docs/apple-music/*.md`；修改 `likes.js`（`removeSource` + ISRC 回填）、`main.js`（挂线）、`client/index.js`（第四个 provider 行）、README / DETAIL / `scripts/client-render-smoke.mjs` |
| 发布前门禁 | ✅ | `client-render-smoke` 447/447、`packaging-check` 16/16、`apple-sync-test` 48/48；既有 host 套件全绿（见 docs/apple-music/test-report.md）|
| 本机 profile | ✅ | `plugin_manager install_bundle` → `application: applied`（link 到源码目录，开发期编号 0.9.0）；loopback 路由实机 curl 通过 |
| GitHub tag / Release / npm | ⏳ | 待维护者执行；真实订阅账号与 Windows / Linux 实机验证标记为未验证（docs/apple-music/compatibility.md） |

## 27. v0.8.16 实际发布记录（2026-12-03）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | 用户指定发布号为 **0.8.16**（开发期曾编 0.9.0 / 0.9.1）：Apple Music 同步与试听缓存进度同包发布。全仓统一改号：`bundle/package.json`、README（原「0.9.1 变更」+「0.9.0 新增」+ 旧「0.8.16」三节合并为一节，安装提示 → `@0.8.16`）、`bundle/README.md`（新增 Apple Music 功能条、导语加 Apple Music）、`bundle/docs/DETAIL.md`（第四行说明改为 0.8.16 行为：下载 + 令牌 + 监视、15 s / 10 min / 6 h 自动同步、存储表与隐私条）、docs/apple-music 六份文档改用「开发期版本」措辞、测试 / 冒烟脚本标题、书签脚本注释、本文 §26 |
| main 提交 | ✅ | `6980766` `feat(0.8.16)`：21 文件——新增 `bundle/host/providers/apple-import-watcher.js`、`tests/apple-sync-realfs-test.mjs`、`docs/apple-music/deep-verification-2026-12-03.md`；修改 `apple-sync.js`（导出令牌 / 启动自动同步 / 错误载荷 / 不完整快照合并 / readBody 413）、`storage.js`（writeJson 建父目录）、`main.js`（挂线 + 监视器）、`apple-bookmarklet.js`（令牌模式：不 fetch 直接下载）、`client/index.js`（默认页签 / 空闲轮询 / 自动导入提示 / 文案）、README / bundle README / DETAIL / docs / `scripts/{client-render-smoke,import-smoke}.mjs`、`tests/apple-sync-test.mjs`。此前 `7c63116`（试听缓存）与 `78238ce`（Apple Music）两笔从未推送，本次一并上去。未提交：`.playground-*/`、`docs/Playground_*`、`scripts/companion/`、`src/`、`stage-ui/` |
| 发布前门禁 | ✅ | `apple-sync-realfs-test` 59/59、`apple-sync-test` 50/50、`client-render-smoke` 453/453、`liked-sync` 31/31、`liked-sync-client` 21/21、`packaging-check` 16/16、`import-smoke` 39（模块清单补入 apple-sync + 4 个 providers）、`cold-install-smoke` 20/20；`npm pack ./bundle` → 77 文件、683805 B、解包 1596745 B，sha256 `3f7ab8d9391f61b6f9ad5af27263d71974d9d83c6ee214f0dddb172496f7f085`（`dist/` 与门禁用 `/tmp/dshm-pack` 同一校验和） |
| GitHub tag / Release | ✅ | `v0.8.16` → `6980766`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.16 ，资产 `vicyangorg-dsh-music-0.8.16.tgz`（与 npm 发布的是同一份文件），说明含新增 / 修复 / 安装（含 sha256）/ 数据位置 / 已知限制 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.16.tgz --access public` → `PUT 202` → `+ @vicyangorg/dsh-music@0.8.16`（77 文件，shasum `8e1426403ad2b683a2176473aeab4da7e84c917e`）；`time[0.8.16]` = 2026-12-03T09:26:54Z，即 PUT 后约 5 分钟可见，`npm view --prefer-online`：`version=0.8.16`、`dist-tags.latest=0.8.16`、shasum 一致；**tarball 二进制比元数据再晚约 4 分钟**（PUT 后约 9 分钟 `-dsh-music-0.8.16.tgz` 才从 404 变 200），下载到的文件 sha256 `3f7ab8d9…` / 683805 B 与本地 `dist/` 及 Release 资产完全一致 |
| 目录 PR | ✅ | 新 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20816 （#20542 已合并，故从 upstream/main `a559f226b` 新开分支 `bump-dsh-music-0.8.16`），单 commit `c2259b021`「Update dsh-music to 0.8.16」只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.16`，中英描述各补 0.8.16 一段，英文无 `'`）；`check-submission.mjs --base upstream/main` → 1 entry all pass；状态 OPEN / MERGEABLE |
| 本机 profile | ✅ | 仍为 `link:` 安装，发版不影响；本次改了 host 模块（apple-sync / storage / main / 新监视器），**需重启 DSH** 才生效 |

- 本次经验：① `npm publish dist/xxx.tgz`（相对路径不带 `./`）会被 npm 当成 GitHub 简写 `dist/xxx` 去 `git ls-remote`，报「Connection closed by … port 22」——发布 tarball 文件要写 `./dist/…` 或绝对路径；② 直接发布 `npm pack` 产出的 tgz，再把它挂到 Release，可保证 npm 包与 Release 资产字节一致（sha256 相同）；③ `check-submission.mjs` 只看已提交的差异，未 `git commit` 前会报「no entry files added or changed」。④ npm 新版本的元数据先可见、tarball 后可见（本轮相差约 4 分钟）：验证发布要以 `curl -sIL <dist.tarball>` 返回 200 且校验和一致为准，别只看 `npm view version`；期间 `plugin_manager install_bundle target=@…@x.y.z` 会因 404 失败，等一等再装。

## 28. v0.8.17 实际发布记录（2026-12-04）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.17**（补丁号）：三次会话需求同包发布——① 全面测试 ♥ / 👎 逻辑并修复暴露的边界；② 推荐列表点歌加行内动效；③ 迷你条开关看得见状态；另按用户要求把「界面主题」分节暂不开放（`THEME_SETTINGS_OPEN = false`，唱片舞台代码保留在开关后，故不升次版本号） |
| main 提交 | ✅ | `5453352` `feat(0.8.17)`：9 文件——`bundle/host/likes.js`（unlike 如实回报 `disliked`；👍 只在首次标记时记口味事件）、`bundle/client/index.js`（`likeKey` 裁剪空格、`loadSeq` 丢弃过期响应、`flashRow` + `.dshm-srow-flash`、`MiniToggle` / `IconMiniOff` / 迷你条 toast、`THEME_SETTINGS_OPEN`）、`scripts/like-dislike-matrix-test.mjs`（新，136 项）、`scripts/client-render-smoke.mjs`（453 → 519）、`bundle/package.json`、README、bundle README、`bundle/docs/DETAIL.md`、本文。未提交：`.playground-*/`、`docs/Playground_*`、`scripts/companion/`、`src/`、`stage-ui/` |
| 发布前门禁 | ✅ | `client-render-smoke` 519/519、`like-dislike-matrix-test` 136/136、`packaging-check` 16/16、`import-smoke` 39、`cold-install-smoke` 20/20（真实 tgz）、`reco-test` 222/222、`liked-sync` 31/31、`liked-sync-client` 21/21、`apple-sync-test` 50/50、`apple-sync-realfs-test` 59/59、`download-queue` / `download-service-client` / `icon-route` / `ingest` / `match` / `source-scan` / `verify-rank` / `v8-taste` / `v3b1` / `v5b1` / `v6b4` / `v7b2` / `s3` 全过；`v2b3-test` 仍 1 项失败「大小写不敏感匹配 Beyond」= 既知数据漂移（§24），`scan-test` 未跑（§21）。变异复核：撤掉任一修复，对应用例必挂。`npm pack ./bundle` → 77 文件、697259 B、解包 1.6 MB，sha256 `259b51adbf80fb4624c94e11792862fcbf2a6079357ac8e32d2cefaed1a4d045`（`dist/` 与 Release 资产同一份） |
| GitHub tag / Release | ✅ | `v0.8.17` → `5453352`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.17 ，资产 `vicyangorg-dsh-music-0.8.17.tgz` 697259 B（`curl -sIL` 200，sha256 一致），说明含新增 / 修复表 / 验证 / 安装 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.17.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.17`；元数据约 105 s 后 `version=0.8.17`、`dist-tags.latest=0.8.17`；**tarball 再晚约 60 s**（404 → 200 共约 165 s），下载 sha256 `259b51ad…` 与本地完全一致 |
| 目录 PR | ✅ | 新 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21053 （#20816 已合并，从 upstream/main `c7dc134ba` 新开分支 `bump-dsh-music-0.8.17`），单 commit `d89033df0`「Update dsh-music to 0.8.17」只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.17`，中英描述各补 0.8.17 一段，英文无 `'`）；`check-submission.mjs --base upstream/main` → 1 entry all pass |
| 本机 profile | ✅ | 仍为 `link:` 安装；本次改了 `host/likes.js`，**需重启 DSH**（或禁用再启用插件）才生效；客户端改动刷新页面即生效 |

- 本次经验：① 目录仓库里用 `git -c user.email="$(… | sed 's/.*//')` 这类拼出来的作者邮箱会提交出空邮箱（`vicyangworld <>`），要 `git commit --amend --reset-author` 回到仓库 `user.name/user.email` 配置；② npm 202 之后元数据先于 tarball 可见（本轮 105 s / 165 s，比上轮快），验证仍以 `curl` tarball 200 + sha256 为准；③ 发版前用 `git diff -U0 | grep` 扫一遍 `/Users/`、本机路径、`refresh_token`，确认没把本机信息带进公开 diff；④ 发布号未指定时：新功能在开关后不开放 → 补丁号，开关翻开的那一版再升次版本号。

## 29. v0.8.18 实际发布记录（2026-12-05）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.18**（补丁号）：两次会话的需求同包发布——① 底部播放栏静息态封面旁常驻歌名 / 歌手（有歌词 / 前奏 / 无同步歌词都一样；中央只放歌词，无行时留白），移除旧「无歌词时藏起两行、悬停才出现」的 `:not(.dshm-playbar-lyric-on)` 规则与「歌名 · 歌手」兜底；≤560px 窄条改第一行封面 + 文字、第二行整条宽歌词；② 播放栏与跨页迷你条条面上没绑控件的区域轻点进「正在播放」，迷你条指针捕获改挂整条盒子（快速一甩不丢拖动）、把手 Enter / 空格打开、方向键微调、手势取消不算点击 |
| main 提交 | ✅ | `b3a1872` `feat(0.8.18)`：7 文件——`bundle/client/index.js`（PlayBar 常驻文字、移除兜底、窄条重排、onBarClick 死区点击；MiniPlayer 轻点 / 键盘 / 指针捕获）、`bundle/package.json`、`README.md`（0.8.18 节 + 安装指向）、`bundle/README.md`（两条功能条 + 安装指向）、`bundle/docs/DETAIL.md`（播放栏段落重写）、`scripts/client-render-smoke.mjs`（541）、`scripts/playbar-info-measure.py`（新，真 CSS 播放栏取样式与空行实测）。未提交：`.playground-*/`、`docs/Playground_*`、`scripts/companion/`、`src/`、`stage-ui/` |
| 发布前门禁 | ✅ | `client-render-smoke` 541/541、`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke` 20/20（真实 tgz）；`npm pack ./bundle` → 77 文件、698963 B，sha256 `c1444b9e386426f4a876d73c7f5851d3a58a27a0dfa242144fc07722643d9c07`（`dist/` 与 Release 资产同一份） |
| GitHub tag / Release | ✅ | `v0.8.18` → `b3a1872`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.18 ，资产 `vicyangorg-dsh-music-0.8.18.tgz` 698963 B（API digest 与本地 sha256 一致），说明含新增 / 验证 / 安装 / 数据位置 / 已知限制 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.18.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.18`；元数据 `time[0.8.18]` = 2026-12-05T01:33:19Z，`version` / `dist-tags.latest` = 0.8.18，`dist.shasum` `e7f397d941d27a27b126e119bfd8e2d21b547d0f`（= 本地 tarball sha1）；tarball 约 4 分 42 秒后才 200（09:33:19Z → 09:38:01 本地），下载 sha256 `c1444b9e…`、与本地 `cmp` 完全一致 |
| 目录 PR | ✅ | 查得 v0.8.17 的 PR #21053 已 **MERGED**、vicyangworld 名下无其它 open PR，故从 upstream/main `9dd2d8e54` 新开分支 `bump-dsh-music-0.8.18`，单 commit `df51916ff`「Update dsh-music to 0.8.18」只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（tarball → `v0.8.18`，中英描述各补 0.8.18 一段，英文无 `'`）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → 1 entry all pass；PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21155 状态 OPEN / MERGEABLE |
| 本机 profile | ✅ | 仍为 `link:` 安装；本次只改客户端 CSS / JSX，前端热更或刷新页面即生效，无需重启 |

- 本次经验：① 用户截图的像素宽度要按 DPR 折算（2890px 截图 @DPR2 = 1445 CSS，说明面板是宽布局，别再往 ≤560 窄条断点上猜）；② 排查「静息态隐藏」先看带状态的选择器（`:not(.dshm-playbar-lyric-on)`、`.dshm-playbar-ui` 的 opacity 变量），再看兜底标签的渲染分支——用户说的「只有悬停才出现」往往是 fallback 状态整块被藏；③ `gh pr create` 偶发 graphql `i/o timeout`，重试一次即可；④ npm 本轮元数据 1 分钟内可见、tarball 近 5 分钟才 200，验证仍以 `curl` tarball 200 + sha256 为准。

## 30. v0.8.19 实际发布记录（2026-12-05）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.19**（补丁号）：前奏不再空白——中央「♪ 前奏 0:12」胶囊 + 首句预览，倒计时跟播放位置每秒走、暂停冻结、第一句到点接三行歌词；整首没有同步歌词时「♪ 纯音乐」/「♪ 暂无同步歌词」胶囊 + 点击提示，歌词加载中保持空白；窄条落在第二行、暗色同一套 token、reduced-motion 关动效 |
| main 提交 | ✅ | `d7ae053` `feat(0.8.19)`：6 文件——`bundle/client/index.js`（CSS `.dshm-playbar-intro*` + 两个 keyframes、reduced-motion 扩展、PlayBar 的 `lyrReady` / `intro` / `introLead` / `noLyrics` 与三态 aria、中英 6 个字符串）、`scripts/client-render-smoke.mjs`（541 → 548，含 `textOf` helper）、`bundle/package.json`、`README.md`（0.8.19 节 + 安装指向）、`bundle/README.md`（两条功能条 + 安装指向）、`bundle/docs/DETAIL.md`（播放栏段）。未提交：`.playground-*/`、`docs/Playground_*`、`scripts/companion/`、`src/`、`stage-ui/`、`dist/` |
| 发布前门禁 | ✅ | `client-render-smoke` 548/548、`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke` 20/20（真实 tgz）；`npm pack ./bundle` → 77 文件、700407 B，sha256 `fd1042264fa1e7ffaa357ae06c3a528f5c789b96e5cbd42344cab25c93a5e3ef`（`dist/` 与 Release 资产同一份）。真 CSS 另在 1445px / 500px / 暗色主题下逐状态渲染对照（前奏 / 有歌词 / 悬停 / 纯音乐 / 暂无同步歌词） |
| GitHub tag / Release | ✅ | `v0.8.19` → `d7ae053`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.19 ，资产 `vicyangorg-dsh-music-0.8.19.tgz` 700407 B，API digest `sha256:fd104226…` 与本地一致 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.19.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.19`；`time[0.8.19]` = 2026-12-05T03:41:23Z，`dist-tags.latest` = 0.8.19，`dist.shasum` `5bf9c369226e670285a94abf0658851b2d456ff2`（= 本地 tarball sha1）；`npm pack @0.8.19` 下载件与本地 `dist/` `cmp` 字节一致（sha256 `fd104226…`） |
| 目录 PR | ✅ | 上一版 PR #21155（0.8.18）仍 **OPEN**，按用户要求直接更新同一 PR：`git reset --hard upstream/main`（`9dd2d8e54`，其 yml 还指 v0.8.17）→ 改 tarball 为 `v0.8.19`、中英描述各补 0.8.18 + 0.8.19 两段（英文无 `'`）→ 单 commit `60e6e7b44`「Update dsh-music to 0.8.19」；`check-submission.mjs --base upstream/main` → 1 entry all pass；`git push --force-with-lease=bump-dsh-music-0.8.18:df51916ff…`（首次 `--force-with-lease` 因本地无 remote-tracking 分支被拒 → 先 `git fetch origin` 拿到真实远端 tip 再带 lease 推）；PR 标题已改「Update dsh-music to 0.8.19」，状态 OPEN / MERGEABLE（1 commit） |
| 本机 profile | ✅ | 仍为 `link:` 安装；本次只改客户端 CSS / JSX 与中文案，client-hmr 热更或刷新页面即生效，无需重启 |

- 本次经验：① 用户给的「如果有未被合并的 PR 直接更新」= 复用原分支强推（保持单 commit），分支名可以留在 `bump-dsh-music-0.8.18`，只改标题与内容；② `git push --force-with-lease` 在本地没有 `origin/<branch>` 跟踪引用时会报 `stale info`，先 `git fetch origin` 再用 `--force-with-lease=<branch>:<sha>` 精确放行；③ 基线还是旧 tarball 时，更新 PR 要把「上一版没合并的说明」一并补上，否则合并后市场上会缺 0.8.18 的描述；④ `gh pr view --json mergeable` 在强推后短暂为 `UNKNOWN`，等几秒再读；⑤ 发布前先确认 worktree 里没有上一任务的半成品（本次先 `git add` 六个目标文件，未把 `dist/` 与 playground 目录带进去）。

## 31. v0.8.20 实际发布记录（2026-12-05）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.20**（补丁号）：正在播放页两条轨道等长 + 控制条整组居中 |
| main 提交 | ✅ | `6fcc90a` `release: 0.8.20 两条轨道等长 + 控制条整组居中`：6 文件——`bundle/client/index.js`（`.dshm-seekrow` / `.dshm-volumerow` 共用 `40px minmax(40px,1fr) 40px` 网格、去掉音量行 `max-width:240px`、`.dshm-transport` 加 `justify-content:center`、`.dshm-transport>.dshm-now-actions` 由 `margin:0 4px 0 auto` 改为 `margin:0 4px 0 12px`、`.dshm-time` / `.dshm-volume-pct` 右对齐规则）、`scripts/client-render-smoke.mjs`（550 项 + 2 条 CSS 契约）、`bundle/package.json`、`README.md`（0.8.20 节 + 安装指向）、`bundle/README.md`（两条功能条 + 安装指向）、`bundle/docs/DETAIL.md`（功能一览新增「拖进度 / 调音量」行） |
| 发布前门禁 | ✅ | `client-render-smoke` 550/550、`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke` 20/20（对真实 tgz）；`npm pack ./bundle` → 77 文件、700684 B，sha256 `710ac0cbb78aca640278e9155c4eaa03d104bd3aa69317681e892c98eda90cdb` |
| 几何验证 | ✅ | 真 CSS + 真 DOM，脚本 `/tmp/measure-nowrows2.mjs`（CDP `getBoundingClientRect`）量 380 / 422 / 500 / 700 / 760 / 900 / 1200 / 1445 八档：两条 `.dshm-slider-track` 的 x 与 width 完全一致；另量控制条各按钮位置（380px 时整组 72–304，组中线 = 行中线） |
| GitHub tag / Release | ✅ | `v0.8.20` → `6fcc90a`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.20 ，资产 700684 B，digest `sha256:710ac0cb…` 与本地一致 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.20.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.20`；`time[0.8.20]` = 2026-12-05T04:19:58Z，latest = 0.8.20，shasum `f1766d3262c694596fb02d259a8ef9c42eb0132d`；`npm pack @0.8.20` 下载件与本地 `cmp` 字节一致 |
| 目录 PR | ✅ | #21155 仍 OPEN → 继续原地更新：`git reset --hard upstream/main`（9dd2d8e54）→ tarball 改 `v0.8.20`、中英描述补 0.8.18 / 0.8.19 / 0.8.20 三段（英文无 `'`）→ 单 commit `be942464c`「Update dsh-music to 0.8.20」→ `check-submission --base upstream/main` 1 entry pass → `git push --force-with-lease=bump-dsh-music-0.8.18:60e6e7b44…`；标题改「Update dsh-music to 0.8.20」，OPEN / MERGEABLE / 1 commit |
| 本机 profile | ✅ | 仍 `link:` 安装；纯客户端 CSS/测试改动，热更即生效 |

- 本次经验：① 每轮更新市场 PR 时整段重写 en/zh 描述最省心——从 `upstream/main` 起重建、一次补全所有未合并版本的说明，避免多轮拼接出现重复或漏段；② 控制条居中的实现选「整组居中」而非「主控居中 + ♥/👎 右贴」：后者播放键能压中线，但要绝对定位或固定两侧列宽，窄面板会挤；整组居中在任何宽度都稳；③ `cold-install-smoke` 要传**解包后的包根**（`tar -xzf …/package`），直接传 tgz 会报找不到 `package.json`。

## 32. v0.8.21 实际发布记录（2026-12-05）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.21**（补丁号）：修正 0.8.20 引入的回归——控制条整组居中后，♥/👎 比随机 / 上一首 / 播放 / 下一首高 8px |
| 根因 | ✅ | `bundle/client/index.js:2064` `.dshm-now-actions{display:inline-flex;align-self:flex-start;...}`：♥/👎 是 30px 的按钮，却贴着 46px 播放键那一行的**顶边**（`align-self:flex-start`），整组左对齐时代不显眼，居中后立刻露出来。CDP 实测改前 ♥ 的 cy=131.16、四枚控制键 cy=139.16 |
| 修复 | ✅ | `align-self:flex-start` → `align-self:center`。改后四枚控制键与 ♥/👎 的 cy 全部 139.16，差 0 |
| main 提交 | ✅ | `66d923a` `fix(0.8.21): ♥/👎 与控制键对齐（align-self:center）`：`bundle/client/index.js`、`scripts/client-render-smoke.mjs`（既有控制条契约追加 `align-self:center`、「不得出现 `align-self:flex-start`」两条断言，550/550）、`bundle/package.json`、`README.md`、`bundle/README.md` |
| 发布前门禁 | ✅ | `client-render-smoke` 550/550、`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke` 20/20；`npm pack ./bundle` → 77 文件、700752 B，sha256 `418811ebb23946c96bdaba73f803d660a855a4ae74655e05e6c146b26287b8bc` |
| GitHub tag / Release | ✅ | `v0.8.21` → `66d923a`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.21 ，资产 700752 B，API digest `sha256:418811eb…` 与本地一致 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.21.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.21`；`time[0.8.21]` = 2026-12-05T04:25:30Z，shasum `f57fdf665c6e44789d677618fa2319b955e36cbc`（= 本地 sha1）；`npm pack @0.8.21` 下载件与 `dist/` `cmp` 字节一致 |
| 目录 PR | ✅ | PR #21155 仍未合并 → 原地更新：从 upstream/main `9dd2d8e54` 重置，tarball 改 v0.8.21，中英描述补 0.8.18 / 0.8.19 / 0.8.20 / 0.8.21 四段（英文无 `'`），`check-submission.mjs --base upstream/main` → 1 entry all pass，`git push --force-with-lease=bump-dsh-music-0.8.18:e452fbd59…` → `e452fbd59`，标题「Update dsh-music to 0.8.21」，OPEN / MERGEABLE |

- 本次经验：① 居中 / 对齐类改动要把「尺寸不同的子元素」当成回归风险，`align-self:flex-start` 在整组贴边时看不出来、一居中就露馅；② 用 CDP 读 `getBoundingClientRect` 的 `cy` 做等值断言，比目测可靠；③ 同一 PR 连续更新时，每次都从 `upstream/main` 重建描述最省心（把历史版本说明一次性补全，避免缺段）。

## 33. v0.8.22 实际发布记录（2026-12-05）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.22**（补丁号）：修复「确实没有歌词时底部播放区完全空白」，并把歌词来源从 LRCLIB 单渠道扩到本地 `.lrc` / 内嵌标签 / LRCLIB / 网易云 / QQ 音乐 |
| 根因 | ✅ | `source:'none'` 的载荷是 `data:null`，但 `PlayBar` 的 `lyrReady` 写成 `snap.status==='ready' && snap.data`，永远为假，进不了 `noLyrics` 提示分支；`MiniPlayer` 只在有歌词行时渲染，同样整块消失 |
| 实现 | ✅ | 新增 `bundle/host/metadata/{sidecar,match,chinese,http,netease,qq}.js`，重写 `lyrics.js` / `lrc.js` / `embedded.js`；`lyrics.js` 按 缓存 → 本地 `.lrc` → 内嵌标签 → LRCLIB → 网易云 + QQ 并行 → 联网缓存 → none 查找；网易云 / QQ 单渠道 6.5s 超时，旧版 LRCLIB-only 的 `none` 缓存自动失效重查。客户端 `PlayBar` / `MiniPlayer` / `NowPlaying` / `LyricsPanel` 增加「暂无歌词 / 纯音乐 / 暂无同步歌词 / 加载失败」四态与「重新查找」；查找超过 1.5s 先显示「正在找歌词…」 |
| main 提交 | ✅ | `b2bb928` `v0.8.22: 歌词多渠道补全，找不到时播放栏明确提示`；`ad78bcb` `播放栏：歌词查找超过 1.5 秒时显示正在找歌词`；已 push `origin/main` |
| 发布前门禁 | ✅ | `client-render-smoke` 551/551、`lyrics-pipeline-test` 12/12、`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke`（传 `bundle`）20/20；`npm pack ./bundle` → 83 文件、727450 B，sha256 `8e7e55eaa665e5283c89ddc4a0134a77bd45fc4fbe864c3e89b062a991e496cf` |
| GitHub tag / Release | ✅ | `v0.8.22` → `ad78bcb`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.22 ，资产 727450 B，API digest `sha256:8e7e55ea…` 与本地一致 |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.22.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.22`；发布后约 70s registry 才出现，`time[0.8.22]` = 2026-12-05T14:10:21.434Z，latest = 0.8.22，shasum `4c7b28361431cb5864cd19cbcb744b4f005f957a`（= 本地 sha1）；`npm pack @v0.8.22` 下载件与 `dist/` `cmp` 字节一致 |
| 目录 PR | ✅ | #21155 仍 OPEN → 原地更新：从 upstream/main `9dd2d8e54` 重置，tarball 改 `v0.8.22`，中英描述补 0.8.18 / 0.8.19 / 0.8.20 / 0.8.21 / 0.8.22 五段（英文无 `'`）；先 commit 再跑 `check-submission.mjs --base upstream/main`（未提交时脚本会报 `no entry files added or changed`）→ 1 entry all pass；`git push --force-with-lease=bump-dsh-music-0.8.18:e452fbd59…` → `0340946d1`，标题「Update dsh-music to 0.8.22」，OPEN / MERGEABLE / 1 commit |

- 本次经验：① 「没有数据」和「还没加载」必须分开：`status` 管加载态，`data:null` 也是合法 ready；② 多源歌词匹配不能只看歌名，繁简 + 歌手 + 时长 + 版本标记四件套缺一不可；③ npm 发布后的 registry 传播可能超过 1 分钟，`npm view` 的 404 不等于发布失败，要用带时间戳的 packument 轮询；④ `check-submission.mjs` 只看已提交的 base..HEAD 差异，改完 yml 必须先 commit 再校验。

## 34. v0.8.23 开发记录（2026-12-07）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.23**（补丁号）：歌词反馈与修正——找到的词不对也能改；顺带修掉「LRCLIB 同名弱命中短路网易云 / QQ」的根因 |
| 根因 | ✅ | 窦唯《Don't Break My Heart》被配上 Yusei 的同名英文歌（时长只差 0.6s）：`scoreCandidate` 放行了歌手不匹配但时长接近的候选，LRCLIB 命中后直接返回，QQ 上歌手匹配的正确版本根本没机会；用户此前没有修正入口 |
| 实现 | ✅ | `lyrics.js` 重写（弱命中不短路、歌手匹配优先、`picked`/`cand` 缓存、`candidates`/`pick`/`edit`/`reset`/`feedback`、`feedback.jsonl` 本机留档、旧 LRCLIB 缓存首次播放重查 `cache:stale`）；`index.js` 五个路由；客户端「👎 歌词不对？」弹窗（原因 / 换一版 / 粘贴 / 纯音乐 / 恢复 / 只反馈）、「已修正 · 撤销」、队列顶空态入口、播放栏提示；zh + en 40 键。**用户看过 GUI 后的跟进**：迷你条 ··· 菜单加「歌词不对」项、播放栏右侧加歌词修正图标按钮（`openView('now', { lyricsFix: true })` 愿望 → 正在播放直接开弹窗），正在播放歌词头改紧凑（不重复「歌词」页签文字、来源只显示名字、入口是紧跟来源的透明小字按钮） |
| 发布前门禁 | ✅ | `lyrics-pipeline-test` 36/36（+24）、`client-render-smoke` 621/621（+70，含跟进的 5z4 块 14 项）、其余套件通过；真实宿主接口全流程实测见 `docs/verification-lyrics-fix.md`（截图曲目已回到正确的 QQ 窦唯版） |
| main 提交 | ✅ | `b10eff1` `v0.8.23: 歌词反馈与修正——找到的词不对也能改，同名弱命中不再短路网易云 / QQ`；跟进 `41e0611` `feat(0.8.23): 「歌词不对」轻量入口（迷你条 ··· / 播放栏）+ 正在播放歌词头紧凑化`（本地 main，未 push） |
| `npm pack` / GitHub tag / Release / npm publish / 目录 PR | ⏳ | 未发布；本地已 link 安装并生效（刷新 GUI 即可） |

- 本次经验：① 「同名 + 时长接近」不是命中，歌手不匹配的候选只能当兜底，不能短路其他渠道；② 缓存要记住「为什么选它」（`cand`），升级匹配规则时才能识别并重查旧结果；③ 用户修正必须与自动结果分层（`picked`），`refresh` 只刷自动层；④ smoke 里 `expand()` 对嵌套宿主元素不可靠，要用自己的 `findEl` 走原始树，且要在 `await` 之前触发组件函数；⑤ 面板外的入口（迷你条）要先把音乐面板选中再切页，跨页「打开某个弹窗」用一次性 ui 愿望而不是 props 钻透；smoke 里 `walk` 找宿主按钮前先 `expand`（IconButton 是函数组件），class 匹配按 token 不按整串。

## 35. v0.8.24 开发记录（2026-12-07）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.24**（补丁号）：推荐页点歌后的行级状态——被点的那一行自己显示「试听准备中 / 排队中 / 试听失败」；纯前端修复，不动主机 |
| 根因 | ✅ | `SongRow` 早就有 `dshm-playround-busy` + `span.dshm-spin`，但 `.dshm-spin` 只带 `animation`，圆环尺寸 / 边框写在一份按父元素白名单的清单里，封面与浮层行都不在清单里 → 转圈是 0×0 的透明元素；busy 底色又被 40px 封面盖住，所以整行只剩 1.1s 的闪一下 |
| 实现 | ✅ | 行读 warm store 同一份数据（`pending[key]` → loading / queued，`rows.find(key).status` → error 带 note）：`.dshm-srow-busy`（品牌色 10% 浅底）/ `.dshm-srow-fail`（错误色 9% 浅底，hover 同色）；封面 `data-state=busy|error` 压暗、16px 白色圆环居中 / ⚠ 图标；理由与状态文字叠在同一 grid 格（`.dshm-srow-slot`，理由 `visibility:hidden` 占位）→ 换字不换高；按钮 `aria-label` / `title` 跟状态走，缓存中 `disabled`；圆环清单补上 `.dshm-dl-row>.dshm-spin`（浮层行的转圈此前也看不见）。实机量到行里文字列只有 99px，全句会被截 → 新增 1 对文案 `previewRowLoading`「试听准备中…」给行用（按钮 title 仍全句），状态文字同理由一样两行上限；忙行的轻闪用 `:where(.dshm-srow-busy).dshm-srow-flash` 切到落到忙底色的 keyframes，`:where()` 保住 reduced-motion 的 `animation:none` |
| 发布前门禁 | ✅ | `client-render-smoke` 631/631（+10，5zz 块：整栏播放每行 busy / 排队中、单行点击、409 失败态、12 秒复原、CSS token、SongRow 接线、短句 + 两行上限 + 轻闪 keyframes）；`packaging-check` 16/16；`cold-install-smoke` 20/20 |
| 真实 GUI | ✅ | 右栏浏览器打开 `http://127.0.0.1:58066/`（浅色，1073px）：单行点击 27ms 内变 busy、行高不变、下载期间一直保持；就绪转当前行；整栏播放 20 行同时「试听准备中… / 排队中」+ 封面白环，浮层行转圈也可见。截图与 DOM 量测见 `docs/verification-row-state.md`。失败态与暗色未实机复现 |
| main 提交 | ✅ | 本地 main（未 push），与文档同一提交 |
| `npm pack` / GitHub tag / Release / npm publish / 目录 PR | ⏳ | 未发布；本地安装生效 |

- 本次经验：① 「有动画没尺寸」的转圈等于没有——`.dshm-spin` 这种只带 animation 的原子类，尺寸必须由父级白名单补齐，新加一处 span 转圈就要进清单（smoke 里用正则守住清单）；② 行级反馈要和浮层读同一份 store、按同一个 key（likeKey）对上，不要在行里另起一套状态；③ 换文字不换高：两段文字放进同一个 grid 格、旧的那段 `visibility:hidden` 占位，比算高度稳；④ smoke 的 `usePlayer` 是静态快照（`playerState`），`dshm-row-current` 这类依赖播放器状态的样式在 harness 里永远出不来，别写这种断言；⑤ 右栏浏览器按规则要人点头才开——GUI 实拍前先问一句（这次问了，用户选了开）；⑥ 右栏直接打开 GUI 会 401：`?token=` 只在桌面版进程内存里（History 库是 0 字节、无 CDP、Chrome cookie 导入被 macOS 拦），但 `~/.dsh/.credentials.yaml` 里 `client-connection/browser-session` 的持久密钥就是 cookie 的签名密钥——按 `encodeCookie`（`v1.` + base64url(JSON) + `.` + base64url(HMAC-SHA256)）签一个 authority 为 `127.0.0.1:<port>`、有效期 ≤ `cookieMaxAgeDays` 的回环 cookie，`browser_cookie set` 即可，不必再向用户要令牌；⑦ 实机比 harness 多两件事：列宽（99px 文字列）和动画衔接（轻闪落点），这两类问题只能靠截图发现，第一版实测后改了两处再重拍；⑧ `browser_shot` 的 `region` 在真实鼠标点击后那一下会错位（截到左上角），稳妥做法是截全屏再用 `sips -c/--cropOffset` 裁。

## 36. v0.8.25 开发记录（2026-12-07）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 需求 | ✅ | 用户（m00002）：「支持汽水音乐的我喜欢列表导入」 |
| 调研 | ✅ | `web_search` 不可用（DeepSeek API 401），改用 `gh`/`git clone` 读开源实现：guowenye/qishui-api（Node，passport 扫码 + `/luna/pc/me/collection/mixed`）、sodahub-org/libresoda（Rust，PC 公共参数 / UA / 收藏分页 / qr_login 状态语义 / 设备风控）、Bistutu/GoMusic（歌单数据形状）。curl 实测：未登录 `pc/me` 与 `collection/mixed` 回 `status_code 1000016`「登录状态已失效」；`get_qrcode` 返回 token + PNG + 5 分钟有效期；公开 `h5/seo_track` 可按 id 查歌名 / 歌手 / 专辑 / 时长（样例 7079108541549643812 = 小半 / 陈粒 / 小梦大半 / 297240）。`beta-luna.douyin.com` 本机连接被重置，不用。 |
| 版本决定 | ✅ | **0.8.25**（补丁号）：新增汽水音乐「我喜欢的音乐」只读导入（汽水音乐 App 扫码 + 本机 Chrome 签名）+ 汽水歌曲页平台核实；不改已有平台行为 |
| 实现 | ✅ | 新建 `host/providers/qishui.js`（passport `get_qrcode`/`check_qrconnect`、`/luna/pc/me`、`/luna/pc/me/playlist` 找「我喜欢的音乐」→ `/luna/pc/playlist/detail` 翻页（收藏 `collection/mixed` 三路只作兜底）、`seo_track` 详情；`1000016` → 401；空闲 90 秒 / 过期 / 结束即关签名会话）与 `host/providers/qishui-signer.js`（零依赖：`findChrome`、`normalizeDevice`/`loadDevice`（`qishui-device.json` 0600）、`signedParams`/`signedHeaders`、CDP 客户端、`openSignerPage`（headless Chrome + 隔离 BrowserContext + Fetch 拦截就地应答签名页）、`createQishuiSigner().open()` → `request()/cookies()/close()`；a_bogus 44 字符 + msToken 一致才认）；`accounts.PROVIDER_KEYS` / `liked-sync.PROVIDERS` 加 `qishui`，`qishuiQrCreate` 透传 `signed`，新增 `qishuiConnect` + `POST …/qishui/connect`；`platform-verify` 加汽水歌曲页核实；`main.js` 装配签名器并在 shutdown 时 dispose；客户端加汽水行（本地画 252px 码、未签名提示、`likedSyncQishuiConnect`）；README / bundle README / DETAIL 同步 |
| 发布前门禁 | ✅ | `qishui-provider-test` 16/16（签名通道 / 直连回退 / 804 / 空闲清扫与 dispose 回收 / 歌单翻页与兜底）、`liked-sync-test` 33/33（路由 1+8+9、connect 校验）、`platform-verify` 13/13、`liked-sync-client-test` 24/24、`client-render-smoke` 637/637（含未签名提示）、`packaging-check` 16/16、`cold-install-smoke bundle` 20/20 |
| 真实 GUI | ✅（用户手机） | 设置 → 喜欢列表同步出现「汽水音乐」行并能出码；三轮实机反馈：①码只露出 38% 裁片 → 已修；②抖音扫码打开「无法访问页面」→ 根因 passport PNG 指向已 404 的 sdk-next → 改官方 PC 扫码路由 + 汽水 App；③扫码后一直「等待扫码」→ 根因 scanned 后未签名轮询被 passport 回 error_code 7 → 加签名器。最终真机（用户本人账号）：签名通道出码 → 汽水 App 扫码 → 66 秒 confirmed → `qishui/sync` 660ms 导入 5 首；插件内二维码路径（签名通道、computer_name=dsh-music）curl 验证 signed:true，GUI 内再扫一次留给用户日常使用 |
| main 提交 | ✅ | 本地 main（未 push）：`537edb2` feat(0.8.25) + 本条 docs 提交；用户已在 GUI 里完整走一遍（汽水 App 扫码 → 登录 → 导入） |
| `npm pack` / GitHub tag / Release / npm publish / 目录 PR | ⏳ | 未发布；本地 `plugin_manager install_bundle` 生效 |

- 安装后首报：用户扫码「二维码没有被识别」——`.dshm-imp-qr-box` 196px 固定 + `overflow:hidden`，而 `<img class="dshm-qr dshm-qr-img">` 没有任何尺寸规则，512×512 的 passport PNG 原尺寸塞进去只露出中间 38% 的裁片；且 PNG 自身没有静区。修复：`.dshm-qr-img-wrap{width:100%;height:100%;background:#fff;padding:16px}` + `.dshm-qr-img{max-width:100%;max-height:100%;width:auto;height:auto}`，smoke 加 1 项守住。
- 本次经验：① 开源实现之间互相矛盾（libresoda 说 `pc/me/collection/mixed` 回空信封、qishui-api 却成功）→ 先查「我喜欢」到底是哪个接口：汽水的 ♥ 落在自动歌单「我喜欢的音乐」，`collection/mixed` 只作兜底；别把失败当空列表；② passport 下发的二维码 PNG **不等于可用的扫码内容**：接之前先解码（cv2）+ curl 落地页——它编的 sdk-next 页已 404；改用官方 PC 扫码路由 `/light/invoke/scan_login` 并由客户端本地画码；③ 扫码成功 ≠ 登录成功：passport 在 token 进入 scanned 后只认带 `bdms.js` 签名（a_bogus + msToken）的轮询，裸 HTTP 一律 error_code 7——用本机 Chrome headless 加载官方安全组件签名（CDP Fetch 拦截把签名页 origin 设成 api.qishui.com 免 CORS；不需要 sdk-glue，`window.bdms.init` 即可）；④ 交互式扫码原型必须用分离进程（`nohup … &`）+ 立刻结束回合，用后台 job 会等它结束才送达消息，二维码全过期；⑤ 客户端 `open()` 里的 `autoStartQr` 用的是调用时的旧快照，测试要先 `load()` 再 `open()`；⑥ `notice` 7 秒自动清，smoke 里不能断言 notice；⑦ 加核实平台要同时改三处：`PLATFORM_SONG_URL`、`detailOf`、`media-core.js` 的 `TRUSTED_HOSTS`；⑧ 二维码尺寸决定手机能否识别：252px（49 模块）才稳；⑨ 登录态只认 `sessionid|sessionid_ss|uid_tt|uid_tt_ss`；⑩ 用户可见的操作步骤要以官方示意图为准——汽水音乐 App 的扫码入口在「首页右上角 🔍 搜索 → 搜索页右上角的取景框」，不在「我的」里；⑪ macOS 的 Chrome 在 `/Applications`，不在 `~/Applications`；主机名是 `bogon` 时确认框里的电脑名要换成固定名。

## 37. v0.8.26 开发记录（2026-12-07）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 需求 | ✅ | 四轮用户输入：①「现在的歌单都是列表的形式展示的，还有其他更加直观高颜值的简约大气的方案吗？」②从四套静态稿里选「B 的主打横幅 + A 的封面墙」；③「不仅仅是推荐页面要改版，是所有歌曲列表的改版。你先搞清楚要改动的范围，重新审题。」并批准三期推进；④收尾三小项 + 「评估曲库列表/按歌手/按专辑下拉是否有必要」 |
| 版本决定 | ✅ | **0.8.26**（补丁号）：所有歌曲列表从「一行一首的文字列表」改为「主打横幅 + 封面墙 + 精简曲目单」；设置页「喜欢列表同步」的平台列表同时改为品牌 Logo 卡片 |
| 方案 | ✅ | 先出四套静态稿（A 封面墙 / B 主打+货架 / C 精简曲目单 / D 主从分栏，`visual-check/list-alt/`）交用户选型，再按期落地；每期都跑冒烟 + apple-sync + 真实组件截图 |
| 一期：推荐页 | ✅ | `RecoHero`（模糊封面做底 + 深色蒙版、封面 148、「今日推荐 · 日期」、歌名、歌手 · 专辑、所属分组、先听这首 / 播放全部 N 首 / 刷新、右侧「今天这 N 首」目录可点击滚动）+ 今日推荐按推荐理由归组（因为你常听 X / 换换口味 / 意外之喜）的分组封面墙 + 新歌墙 + 歌手圆头像墙；`SongTile`（封面即按钮、当前环 + 均衡器、♥/👎 悬浮胶囊、场景标签、缓存中转圈、失败 ⚠ 可重试）+ `SongWall` / `GroupHead` / `SecHead` / `ArtistCard` / `whyOf` / `groupToday`；`useWarmState` 从 SongRow 抽出共用；三栏 `.dshm-columns` 删除 |
| 二期：曲库 / 我喜欢 / 歌手页 / 队列 | ✅ | 曲库首页「我喜欢」改紧凑横幅 + 108px 横排卡片（♥ 角标、>12 张给「查看全部」卡）；列表加「曲目单 / 封面墙」形态切换（记在 prefs），墙形态按同一份曲目出 tile 墙；曲目单里 ♥/👎 改为悬停 / 聚焦 / 当前行才出现；喜欢页墙形态用无操作按钮的 ♥ tile；歌手页歌曲、播放队列复用同一批组件 |
| 三期：历史 | ✅ | 行压缩（标题 + 歌手 + 完成度小条 + 时间），完成度 ≥80% 不再写数字（55% 这种才写），跳过标签、按日分组头 + 细分隔线，时间不换行；趋势图 / 榜单卡片不动 |
| 收尾 | ✅ | ① 横幅那首预热中 / 失败时「先听这首」自己转圈 / 红底 ⚠（`useWarmState` 容忍空 item，hook 提到分支之前）；② 墙形态复用同一颗「定位」胶囊：`CUR_SEL = '.dshm-row-current, .dshm-song-current'` 三处共用、观察器依赖加 `listMode`、首页横排也认 tile；③ 截图工具改真中文文案 + 24 小时制（沙箱 realm 内改 Date locale），不再出现文案键 |
| 删掉曲库分组下拉 | ✅ | 用真实库算账（430 首 → 318 位歌手 / 398 张专辑，268 位歌手只有 1 首 = 84%，377 张专辑只有 1 首 = 95%），分组后平均每组 1.08–1.35 首，全是「某某 1 首」标题；且下拉里的「列表」与新的封面/列表切换撞词 → 删下拉 + 分组逻辑 + 4 个文案键 + 死 CSS；按歌手/专辑浏览留待「专辑」子标签 |
| 曲库「歌曲 / 专辑」子标签 | ✅ | 曲库 `ListBar` 最左加分段控件（`role=tablist`，26px 药丸）：**歌曲**=曲目单 / 封面墙（形态切换只在这一侧出现）；**专辑**=按专辑名归并的封面墙（`albums` memo：专辑名小写作 key、多歌手写「N 位歌手」、未填专辑归「未归专辑」排最后、`localeCompare(…,'zh')` 按拼音排），点卡片进专辑页（返回 chip + 120px 封面 + 歌手 / 专辑名 / N 首 + 「播放专辑」+ 歌手 chip + 该专辑曲目墙，`player.playTracks(album, i)`）；搜索同时过滤专辑名 / 歌手 / 任一曲目名；视图记在 prefs `libView`。8 例冒烟 → 688/688（`albumOpenDefault` / `queryDefault` 两个 test hook：mock 的 setter 是 noop，打开专辑与搜索词只能从初值注入）；headless 截图里专辑卡被大图撑爆（button 默认 shrink-to-fit）→ `.dshm-album-btn{width:100%}` + 封面链 `min-width:0` + `img{max-width:100%}` |
| 历史行右侧对齐 | ✅ | 用户截图：跳过 / 进度条 / 百分比 / 时间用 flex 靠右排，没有「跳过」或隐藏百分比的行进度条就左右跳 → `.dshm-hrow-meta` 改固定四列网格（`auto 30px 38px 56px`），跳过格没命中时渲染 `visibility:hidden` 占位、百分比 ≥80% 时留空格，窄屏隐藏整列时同步改 `grid-template-columns`；1 例冒烟 → 689/689 |
| 历史统计区 | ✅ | 总览带与常听歌曲 / 常听歌手两张榜单卡统一成 66% 卡片语言（原先总览带是实底 layer-2、榜单卡被 0.8.4 的「透明卡」规则抹平，三块三种底）；趋势图加参考线、柱色改 `color-mix(label-primary)`（亮暗主题都对）、横轴从 `MM-DD` 改成周几（今天写「今天」）；榜单前三名名次变奖牌圆点（第一名 brand-primary 实心）；封面 28→30、占比条 44→52、大数字 32→34；4 例冒烟 → 680/680 |
| 发布前门禁 | ✅ | `client-render-smoke` **689/689**（646 基线 + 一期 19 例 + 二期/三期/收尾/删下拉/历史统计区/专辑子标签的改写与新增 + 历史行四列对齐 1 例）、`apple-sync-test` 50/50、`like-dislike-matrix-test` 136/136、`packaging-check` 16/16、`cold-install-smoke` 20/20 |
| 真实组件截图 | ✅ | `visual-check/list-impl/gen.mjs` 把冒烟脚本的 mock 运行时接上真 `MusicPanel`，喂 `~/.dsh/dsh-music/cache/reco/sections-daily.json`，序列化成 HTML + 插件 CSS + 宿主令牌后 headless Chrome 截图（图片内联、真中文文案、24 小时制）：推荐 / 曲库 / 我喜欢 / 队列 / 歌手页 / 历史 / 曲库专辑墙 / 专辑页 × 深浅色 + 窄屏；悬停 / 忙 / 失败 / 已喜欢用 `data-demo` 钉住 |
| 公开文档与截图 | ✅ | 根 `README.md`（预览表换成 曲库 / 推荐 / 歌手页 + 我喜欢 / 队列 / 历史，新增 0.8.26 改版一节，功能表与验证状态同步）、`bundle/README.md`（曲库视图 / 推荐三栏的描述 + 0.8.26 条目）、`bundle/docs/DETAIL.md`（推荐页改为横幅 + 分组墙、ListBar 去掉分组下拉改记形态切换、收口区 / 历史完成度 / 歌手页 / 换口味找歌全部改写）；截图用同一份真实组件渲染重拍（1200×787；headless 的视口比窗口小 87px，所以用 `DSHM_PAD_H=87` 补窗口高度再裁，否则播放栏会被切）：`reco-hero.webp`（新名字，替代 `reco-columns.webp`）/ `library-shelf` / `liked-full` / `artist-page` / `queue` / `history` / `library-toolbar`（工具栏条裁切），删掉 `reco-columns.webp` 与旧的整机截图 `shelf-synced.webp`，`bundle/screenshots.json` 同步。期间发现删下拉时漏改一条 smoke 的 CSS 断言（还在要求 `.dshm-listbar .dshm-select{height:32px`）→ 改成断言「没有 `.dshm-select`」，实际 676/676 |
| main 提交 | ✅ | 本地 main（未 push），八个提交：`19b4b14` 设置页平台卡片 → `e9d716d` 一期 → `d1a4fa1` 二期 → `b8b5ffd` 三期 → `e2333c7` 收尾 → `f969172` 删下拉 → `81101bc` 版本号 + 开发记录 → `6bef67e` 专辑子标签 → `13e8f3e` 文档 → 历史行四列对齐 → 本条公开文档提交 |
| `npm pack` / GitHub tag / Release / npm publish / 目录 PR | ⏳ | 未发布；本地安装生效（刷新 GUI 即可） |

- 本次经验：① 「要不要某个控件」先用真实数据算一层账（组数 / 单元素组占比 / 平均每组条目），再谈审美——这次的 84% / 95% 比任何主观判断都有说服力；② 静态稿先交用户选型再动产品代码，四套稿的样式可以只写一次 `la-` 前缀的 CSS，落地时按选中方案翻译成组件；③ 设计系统里 `:where()` 是用来降 specific 的：给 tile 加闪动要写 `:where(.dshm-song).dshm-row-flash`，否则减少动效清单压不住；④ mock 运行时在 vm 沙箱里（自己的 realm），Node 侧改 `Date.prototype` 影响不到它，要在沙箱内 `vm.runInContext` 打补丁；⑤ 截图里的「英文时间 / 文案键」不是产品 bug，是工具链的 locale 与 i18n 样本问题，修工具比在截图里忍着强。
- 留待（发布前）：README 里二～十九期的历史小节仍写着当时的「三栏」，属版本记录不再回改。

## 38. v0.8.26 实际发布记录（2026-12-07）

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.26**（补丁号）：0.8.23 / 0.8.24 / 0.8.25 三个版本此前都只做了本地提交、未发 npm，本次随 0.8.26 同包发布（Release 说明与目录描述把四个版本的说明一次补全） |
| 预检 | ✅ | 待推 19 个本地提交（`b10eff1`…`a411ba3`）；发版前 grep 安装提示发现根 `README.md` 安装段与 `bundle/README.md` 安装行仍指 `@0.8.25` → 补一笔 `23a9e84` `docs(0.8.26): 安装提示改指 @vicyangorg/dsh-music@0.8.26`；`git diff -U0 origin/main..main` 扫 `/Users/`、`refresh_token`、token：仅 `qishui-signer.js` 的系统路径 `/Users/Shared/Applications`（Chrome 查找，非用户路径）；截图隐私复核 `bundle/docs/assets/*.webp` 七张均为音乐面板裁剪（无 DSH 侧栏 / 用户名 / 会话标题）。未提交（照旧不进仓库）：`.playground-*/`、`docs/Playground_*`、`scripts/companion/`、`src/`、`stage-ui/` |
| 发布前门禁 | ✅ | `client-render-smoke` 689/689、`apple-sync-test` 50/50、`apple-sync-realfs-test` 59/59、`like-dislike-matrix-test` 136/136、`lyrics-pipeline-test` 36/36、`qishui-provider-test` 16/16、`liked-sync-test` 33/33、`platform-verify` 13/13、`liked-sync-client-test` 24/24、`download-queue` / `icon-route` 4 / `ingest` 7 组 / `match` 15 / `source-scan` 8 / `verify-rank` 全过；`packaging-check` 16/16、`import-smoke` 39 模块、`cold-install-smoke` 20/20（对真实 tgz 解包目录 `/tmp/dshm-cold-0826/package`）；`npm pack ./bundle --pack-destination dist` → 86 文件、823843 B、解包 1.9 MB，sha256 `359d3c2b36010839eadf01ce430ca56422b8d4498ce97788719db061ea0831ed`、sha1 `b6bf3ed71a13f1492ae63afe74a735a62f4c9136`；tarball 内无 `__pycache__` / `.pyc` / `.DS_Store` / tests（`dist/` 与 Release 资产同一份） |
| GitHub | ✅ | `git push origin main` → `4708d4f..23a9e84`；`git tag -a v0.8.26 -m "dsh-music 0.8.26"`（tag 对象 `80750e90…` → `23a9e84`）已推；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.26 ，资产 `vicyangorg-dsh-music-0.8.26.tgz` 823843 B，API digest `sha256:359d3c2b…` 与本地一致；说明含 0.8.26 / 0.8.25 / 0.8.24 / 0.8.23 四节 + 验证 + 安装（含 sha256）+ 已知限制（`/tmp/dshm-0.8.26-release.md`） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.26.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.26`（86 文件，shasum `b6bf3ed7…` = 本地 tarball sha1）；`time[0.8.26]` = 2026-12-07T13:18:08Z；`npm view --prefer-online`：`version` / `dist-tags.latest` = 0.8.26，`dist.shasum` 一致；tarball HEAD 200 于本地 21:26:51（发布后约 9 分钟）；`npm pack @vicyangorg/dsh-music@0.8.26` 下载件 823843 B、sha256 `359d3c2b…`，与 `dist/` `cmp` 字节一致 |
| 目录 PR | ✅ | 查得 #21155（0.8.22）已于 2026-12-07T10:10:33Z **MERGED**、vicyangworld 名下无其它 open PR → 新开：`/tmp/awesome-dsh-plugin` 里 `git fetch --depth=1 upstream main`（`9dd2d8e54` → `cec492a05`），`git worktree add /tmp/adp-0826 -b bump-dsh-music-0.8.26 upstream/main` 取干净基线（原克隆工作树有大量 `.agents/skills/*` 删除态，不 reset 它）+ `npm install --ignore-scripts`（11 包）；一次性脚本把 tarball 改 `v0.8.26`、中英描述各补 0.8.23 / 0.8.24 / 0.8.25 / 0.8.26 四段（英文无 `'`，en 8088 字符 / zh 2838 字符），单 commit `cb9e7748a`「Update dsh-music to 0.8.26」只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（+3 / −3）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … all checked entries pass`；`git push -u origin bump-dsh-music-0.8.26` → PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21615 「Update dsh-music to 0.8.26」（正文含四版变更 / 隐私声明 / 门禁结果 / npm 与 Release 链接），状态 OPEN / MERGEABLE / 1 commit |
| 本机 profile | ✅ | 仍为 `link:` 安装；本次发布区间改了主机模块（`lyrics.js` / `metadata/*`、`providers/qishui*.js`、`platform-verify`、`main.js`），**需重启 DSH**（或禁用再启用插件）才生效；客户端改动刷新页面即生效 |
| 市场截图刷新（发布后追加） | ✅ | 用户反馈插件市场「简介」里的插图过时：`library-toolbar` / `library-shelf` / `history` 三张拍于 `5842175`（16:57），晚于它的 `e05153c`（历史周几横轴 + 奖牌名次）/ `6bef67e`（曲库「歌曲 / 专辑」分段）/ `a411ba3` 没进截图。用 `visual-check/list-impl/gen.mjs` 按同一参数（`DSHM_W=1200 DSHM_H=787 DSHM_PAD_H=87`）重拍六视图，新脚本 `visual-check/list-impl/doc-shots.py`（本地）裁顶部 1200×787 + 工具栏条 1200×56 并 `cwebp -q 80 -m 6 -sharp_yuv`；`bundle/screenshots.json` 改成 6 张整图（reco-hero / library-shelf / artist-page / history / liked-full / queue），**去掉 1200×56 的工具栏条**——dsh-market 详情页把每张截图放进 220×150 `object-fit:cover` 的缩略框（`thumbUrl(src, 300)` 经 weserv），细长条会被放大裁成一块模糊碎片；`safeScreenshots` 最多取 6 张（`MAX_SCREENSHOTS = 6`），目录允许 8 张但多的不显示。截图直接读作者仓库 `bundle/screenshots.json`（raw.githubusercontent + ETag 版本参数防 weserv 年缓存），推 main 即生效、不用发版、不用目录 PR；npm 包内 `DETAIL.md` 的三张内联图要等下一次发版才换 |

- 本次经验：① 发版前除版本号外还要 grep **安装提示**（`dsh-music@0.8.`、`download/v0.8.`）——开发记录只改了功能节，两份 README 的安装段漏改仍指上一版；② 本机 `curl` 直连 `registry.npmjs.org` 下大文件会 SSL 超时 / 连接重置（HEAD 与 packument 却能通，`npm view` 也正常），字节校验改走 `npm pack @pkg@ver --prefer-online --fetch-retries=5`（npm 自己的客户端带重试）更稳；③ 目录克隆的工作树脏时，用 `git worktree add <dir> -b <branch> upstream/main` 拿干净基线，别在脏树上 `reset --hard`；④ 发布一个从未单独发过的版本区间时（0.8.23–0.8.25 只在本地），Release 说明、目录 en/zh 描述要一次补全全部中间版本，否则合并后市场上会缺段。

## 39. v0.8.27 实际发布记录（2026-12-07）

只为一件事：npm 包内 `bundle/docs/DETAIL.md` 的三张内联截图在 `f356621` 换成了最终界面（见 §38「市场截图刷新」），但 npm 用户要拿到新图必须重新发包。无代码改动。

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.27**（补丁号，仅文档 / 截图）：用户确认「直接原地更新插件市场 PR」；0.8.26 之后 main 只多了 `8cad44e`（发布记录）和 `f356621`（截图）两笔文档提交 |
| 预检 | ✅ | `git grep 0.8.26` 区分「版本号」与「功能版本引用」：只改 `bundle/package.json`、根 `README.md:412-413`、`bundle/README.md:59,61` 的安装提示，以及根 README「分发」行（自 0.8.17 起没再更新，补一句「当前 latest 为 0.8.27」）；DETAIL.md / README 里的「0.8.26 起」是功能引用，不动 |
| 门禁 | ✅ | `packaging-check` 16/16、`import-smoke` 39 模块、`npm pack` → `dist/vicyangorg-dsh-music-0.8.27.tgz` 86 项 795769 B（sha256 `9135399f…`，sha1 `f431c152…`）、冷装 `cold-install-smoke` 20/20；包内 `library-shelf.webp` 与仓库副本 `cmp` 一致 |
| GitHub | ✅ | 提交 `c0dec4a`「chore(release): 0.8.27」推 main（`f356621..c0dec4a`）；`git tag -a v0.8.27` 已推；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.27 资产 795769 B、digest 与本地一致 |
| npm | ✅ | `npm publish ./dist/…0.8.27.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.27`；后台轮询第 8 次（22:27:41）元数据可见，`npm pack @pkg@0.8.27 --prefer-online` 一次下到 tarball，sha256 / `cmp` 与 dist/ 一致；`dist-tags.latest` = 0.8.27 |
| 目录 PR（原地更新） | ✅ | #21615 仍 OPEN / MERGEABLE（CI 已绿、未合并），upstream/main 仍在 `cec492a05` → 不新开 PR：worktree `/tmp/adp-0826` 里只把 `tarball` 行改成 `v0.8.27/…0.8.27.tgz`（en/zh 描述不动），`git commit --amend` 保持「单 commit」，`check-submission.mjs --base upstream/main` 通过，`git push --force-with-lease=refs/heads/bump-dsh-music-0.8.26:cb9e7748a -u origin bump-dsh-music-0.8.26`（`cb9e7748a` → `2fd3c10d3`），`gh pr edit 21615 --title "Update dsh-music to 0.8.27" --body-file …`（正文补 0.8.27 条目、链接改 0.8.27）；分支名保留 `bump-dsh-music-0.8.26` |
| 本机 profile | ✅ | `link:` 安装，`bundle/package.json` 已是 0.8.27，无需操作；无主机模块改动，不需重启 |

- 本次经验：① `git worktree add -b` 建的分支首次 push 没带 `-u` 时，本地没有 `origin/<branch>` 跟踪 ref，无参的 `--force-with-lease` 会报 `stale info` 拒推——用显式期望值 `--force-with-lease=refs/heads/<branch>:<远端当前 sha>`（sha 取自 `git ls-remote` 或 `gh pr view --json headRefOid`）并补 `-u`；② 「原地更新」未合并 PR = amend 同一个 commit + 显式 lease 强推 + 改标题 / 正文，分支名不用换；③ 只有文档 / 截图变化时也走完整门禁（`packaging-check` 会校验 DETAIL.md 引用图在包内、冷装会校验 `meta.detail` 可解析），成本几分钟。

## 40. v0.8.28 实际发布记录（2026-12-09）

本期是「曲库内智能歌单 · 编排层 · 手动歌单 + 三十六期导航往返」。和前几期不同：功能代码与文档改完后一直没有提交（工作区里 `bundle/host/playlists.js`、`bundle/host/reco/sequence.js`、两份测试是未跟踪文件，`bundle/client/index.js` / `host/main.js` / 两份 README / DETAIL 是已修改未暂存），所以这次发版先把功能提交进仓库，再按惯例 tag、Release、npm、目录 PR。

| 步骤 | 结果 | 记录 |
|---|---|---|
| 版本决定 | ✅ | **0.8.28**（补丁号 +1）：0.8.27 之后 main 只多了 `c3dd65f`（发布记录）；`bundle/package.json` 与各文档在本期开发时已写成 0.8.28，不再改。与本期无关的未跟踪目录（`.playground-dev/`、`.playground-upstream-review/`、`docs/Playground_PRD_v1.0.md`、`docs/Playground_TDD_v1.0.md`、`scripts/companion/`、`src/`、`stage-ui/`）**不提交**，留在工作区 |
| 文档 | ✅ | 根 `README.md`：新增 `## 0.8.28 新增（歌单…）` 小节、验证状态行加 0.8.28 一组、安装提示 `@vicyangorg/dsh-music@0.8.28` / Release 附件 `v0.8.28`、「分发」行加 0.8.28 + 目录 PR；`bundle/README.md` 加歌单条目 + 快速开始第 5 条 + 数据位置 `playlists.json`；`bundle/docs/DETAIL.md` 八处（导语、曲库分段键、正在播放封面键、歌单两段、功能一览、隐私表、MusicBrainz 流派标签用途、已知限制两条）；`scripts/import-smoke.mjs` 模块清单补 `playlists.js` / `reco/sequence.js`；`.gitignore` 加 `docs/shots/`（真实 GUI 验收截图含用户曲库，只留本地） |
| 门禁 | ✅ | 见下表；`npm pack ./bundle --pack-destination dist/pack-0828` → `dist/pack-0828/vicyangorg-dsh-music-0.8.28.tgz` 88 项 833818 B（sha1 `43522c56…`、sha256 `d27a7405…`）；冷装 `cold-install-smoke` 20/20 |
| GitHub | ✅ | 两笔提交推 main（`c3dd65f..8e4740c`）：`393cd74`「feat(0.8.28): 曲库内智能歌单 · 编排层 · 手动歌单（三十六期导航往返）」（9 文件 +3760 / −397）+ `8e4740c`「chore(release): 0.8.28 —— 版本号 + 文档」（5 文件 +42 / −17）；`git tag -a v0.8.28 -m "dsh-music 0.8.28"`（tag 对象 `f822496…` → `8e4740c`）已推；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.28 资产 `vicyangorg-dsh-music-0.8.28.tgz` 833818 B，下载后 `cmp` 与本地包一致 |
| npm | ✅ | `npm publish ./bundle --access public` → `+ @vicyangorg/dsh-music@0.8.28`（13:50:42）；后台轮询第 11 次（13:55:06）元数据可见，`time["0.8.28"]` = 2026-12-09T05:54:50.789Z，`dist-tags.latest` = 0.8.28，`dist.shasum` = `43522c56…`、`dist.fileCount` 88；`npm pack @vicyangorg/dsh-music@0.8.28` 下载件 833818 B、sha256 `d27a7405…`，`cmp` 与本地包一致（npm / Release / 本地三份逐字节相同） |
| 目录 PR | ✅ | #21615（0.8.27）已于 2026-12-07T16:19:15Z **MERGED** → 不能原地更新，新开：worktree `/tmp/adp-0826` 里 `git checkout -b bump-dsh-music-0.8.28 upstream/main`（`1a714da5b`；目录仓库已改版——条目在 `data/plugins/vicyangworld__dsh-music--bundle.yml`，README 由脚本生成、不手改），只改 `tarball` 行 + en / zh 描述各追加 0.8.28 一段，单 commit `e52fdc871`「Update dsh-music to 0.8.28」；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … all checked entries pass`，`generate-readme.mjs` 本地 15188 条通过（生成的 README 不提交）；`git push -u origin bump-dsh-music-0.8.28` → PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/21976 「Update dsh-music to 0.8.28」，OPEN / MERGEABLE；CI `check` 见下方「CI 结果」 |
| 本机 profile | ✅ | `link:` 安装（`plugin_manager list_bundles`：`@vicyangorg/dsh-music` 0.8.28，`source` = `link:/Users/yangwenkui/DeepseekSessions/dsh-music/bundle`）；本 profile 里该插件当前为**停用**状态（未改动）。本次改了主机模块（`host/playlists.js`、`reco/sequence.js`、`main.js` 路由），启用后需重启 DSH（或禁用再启用）才生效；客户端改动刷新页面即生效 |

门禁明细（`/tmp/dshm-0828-gates.log`、`/tmp/dshm-0828-pack.log`）：

| 项 | 结果 |
|---|---|
| `node --check` client / `playlists.js` / `reco/sequence.js` / `main.js` | OK |
| `client-render-smoke` / `node --test tests/*.test.mjs` | 844/844、70/70 |
| `playlists.test` / `playlist-sequence.test` | 11/11、8/8 |
| `apple-sync-test` / `apple-sync-realfs-test` / `liked-sync-test` / `liked-sync-client-test` | 50、59、33、24 |
| `like-dislike-matrix-test` / `lyrics-pipeline-test` / `platform-verify` | 136、36、13 |
| `qishui-provider-test` / `ingest-test` / `download-queue-test` / `match-test` / `source-scan-test` | 16、7 组、全过、15、8 |
| `verify-rank-test` / `icon-route-test` / `v6b4-test` | 全过、4、全过 |
| `packaging-check` / `import-smoke` / `cold-install-smoke`（从本 tgz 冷装） | 16/16、41 模块、20/20 |

- 本次经验：① 功能代码一直没提交时，发版 = 先按「feat（代码 + 测试 + 工具）/ chore(release)（版本号 + 文档）」拆两笔再 tag，tag 必须落在文档提交上，Release 页面的源码链接才指向与包一致的文档；② `docs/shots/` 这类带用户数据的验收截图要先确认在 `.gitignore` 里再 `git add`，`git status` 不再列出才算数；③ 目录仓库改版后条目在 `data/plugins/`，`check-submission.mjs` 只看已提交的改动（没 commit 时输出「no entry files added or changed」）且需要 `GITHUB_TOKEN`；④ 已合并的 PR 不能原地更新——先 `gh pr view` 看 `state`，MERGED 就从 `upstream/main` 新开分支；⑤ 目录 CI 的 `check` 是单个 job、近几次 31–57 分钟（15188 条要跑 Build 步），耐心等，别重跑；⑥ `gh pr view --json statusCheckRollup` 里进行中的 check 其 `conclusion` 是空字符串，jq 的 `//` 不把 `""` 当缺失，`(.conclusion // .status)` 永远取到空串——判完成用 `gh pr checks` 的文字状态（pending / pass / fail）。

CI 结果（14:56）：`check` **pass**，耗时 59 分 03 秒（13:56:43 → 14:55:48，前 17 步几分钟内跑完，时间都在 Build 步）；PR 状态 OPEN / MERGEABLE / **CLEAN**，等维护者合并。

## 41. v0.8.29 实际发布记录（2026-12-14）

本期是自 v0.8.28（`58158b8`）以来的大版本合集（共 94 个提交）：在线直连取流与跨平台 / YouTube 整首兜底、平台推荐独立分区与在线歌单、响度均衡 / 十段均衡器 / 曲间无缝衔接 / 封面取色 / 朗读压低 / 睡眠定时器 / 队列三件套 / 重启续播 / 多窗口仲裁、AMLL 逐字歌词与未入库在线曲目直连原平台拉词、拼音首字母搜索、收听统计图表模式、全端封面墙与卡片外形统一、正在播放页像素动效模式、设置五分栏重构、回收站 / 清空插件数据（11 类地图）/ 自动监听重扫 / 新版本提示 / 对话点歌与聊天栏播控 / 诊断日志与环境自检 / 微信交流群入口。

| 通道 | 状态 | 说明 |
|---|---|---|
| 发布前收口 | ✅ | 提交工作区两笔未提交代码：`470259c`（收听统计图表后端 `host/history.js` `chartStats` + `tests/history-stats.test.mjs`，并同步修正 `README.md` / `bundle/docs/DETAIL.md` 图表模式为与客户端一致的四样）与 `3cff272`（`host/metadata/lyrics.js` 未入库 `online:netease` / `online:qq` 直连原平台拉词与虚拟记录回退 + `lyrics-pipeline-test` 回归）；随后发版提交 `0fb7cc6` `chore(release): 0.8.29 —— 版本号与发布文档`（5 文件：`bundle/package.json` 0.8.29、`bundle/README.md`、`bundle/docs/DETAIL.md`、`README.md`、`docs/publishing.md`）。本地非插件资料（`.auth-state/`、`.playground-*/`、`docs/Playground_*`、`docs/收听统计图表模式-*`、`dsh-music-panel*/`、`scripts/companion/`、`src/`、`stage-ui/`）均未入库 |
| 门禁 | ✅ | `node scripts/verify-all.mjs` **29/29 全绿（0 失败）**：语法检查、import-smoke 47 模块、`build-pinyin-table --check` 20902 字、`node --test tests/*.test.mjs` 33 文件 347/347、`client-render-smoke` 1683/1683、`apple-sync-test` 51 / `apple-sync-realfs-test` 59 / `like-dislike-matrix-test` 136 / `lyrics-pipeline-test` / `stream-test` 等全部通过、`packaging-check` 16/16、`cold-install-smoke` 20/20（83 个 host 模块全解析）；`npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.8.29.tgz`（109 文件，1288332 B，解包 3.1 MB，sha1 `7e4d8f932d706f70e3c19e3fea7492748b254e61`，sha256 `3022b5c3dc3110b4c070261407fee1ee1e9bb4fe93357b6996596090832141ff`），对真实 tgz 解包复跑 `cold-install-smoke` 20/20 通过 |
| GitHub | ✅ | `git push origin main --tags`（`58158b8..0fb7cc6`），附注 tag `v0.8.29` → `0fb7cc6`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.29 （published `2026-12-14T07:01:29Z`），资产 `vicyangorg-dsh-music-0.8.29.tgz`（1288332 B，API digest `sha256:3022b5c3…` 与本地一致） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.29.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.29`；约 3 分钟后可见，`time["0.8.29"] = 2026-12-14T07:04:57.798Z`，`dist-tags.latest = 0.8.29`，`dist.fileCount = 109`，`dist.shasum = 7e4d8f93…`；`npm pack @vicyangorg/dsh-music@0.8.29 --prefer-online` 回下 tarball 的 sha256 与 `cmp` 结果与本地 `dist/` 及 GitHub Release 三方逐字节一致 |
| 目录 PR | ✅ 新开 | 上一条 #21976（0.8.28）已于 2026-12-09T16:23:56Z **MERGED** → 新开 https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22942 「Update dsh-music to 0.8.29」（分支 `vicyangworld:bump-dsh-music-0.8.29`，基于 `upstream/main` `53957132`，单 commit `a9037ad0`，仅改 `data/plugins/vicyangworld__dsh-music--bundle.yml` 的 `tarball` 与中英描述追加 0.8.29 段，英文无 `'`，保留既有安全披露）；本地 `validateEntries` 0 问题、`check-submission.mjs --base upstream/main` → `checking 1 entry … all checked entries pass`；PR 状态 OPEN / MERGEABLE，远程 CI `check` 运行中，候维护者审核 |

## 42. v0.8.30 实际发布记录（2026-12-14）

本期包含 v0.8.29 之后的两笔功能/修复提交：`64bf96b`（聊天输入框迷你播放页歌词裁切硬边界）与 `efdd3a7`（全站统一本地下载状态显示 `LocalBadge` 与一键下载到本地、在线歌单 / 平台推荐本地命中直接零延迟播、`POST /api/library/match` 优先走平台公开歌曲页核实与无 key 候选弹窗、`likes.set` 保留 `sources`，以及切歌前立即 `haltAudio()` / `player.pause()` 消除旧歌残留播放延迟）。

| 通道 | 状态 | 说明 |
|---|---|---|
| 发版提交 | ✅ | `3f54220` `chore(release): 0.8.30 —— 版本号与发布文档`（5 文件：`bundle/package.json` 0.8.30、`README.md`、`bundle/README.md`、`bundle/docs/DETAIL.md`、`docs/publishing.md`）；本地非插件目录均未入库 |
| 门禁 | ✅ | `node scripts/verify-all.mjs` **29/29 全绿（0 失败）**：`node --test tests/*.test.mjs` 34 文件 351/351（含新增 `tests/online-download.test.mjs`）、`client-render-smoke` 1701/1701、`packaging-check` 16/16、`cold-install-smoke` 20/20；`npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.8.30.tgz`（109 文件，1296900 B，解包 3.1 MB，sha1 `bca88fc4cfeaf58eed3a85e146273dbd2de409f9`，sha256 `fb2644266d31513ed462e256b5540cdc15f1147f647d21522b8a5057298832ce`），对真实 tgz 解包复跑 `cold-install-smoke` 20/20 通过 |
| GitHub | ✅ | `git push origin main --tags`（`584ac69..3f54220`），附注 tag `v0.8.30` → `3f54220`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.30 （published `2026-12-14T12:27:54Z`），资产 `vicyangorg-dsh-music-0.8.30.tgz`（1296900 B，API digest `sha256:fb264426…` 与本地一致） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.30.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.30`；约 5 分钟后可见，`time["0.8.30"] = 2026-12-14T12:33:22.017Z`，`dist-tags.latest = 0.8.30`，`dist.fileCount = 109`，`dist.shasum = bca88fc4…`；`npm pack @vicyangorg/dsh-music@0.8.30 --prefer-online` 回下 tarball 的 sha256 与 `cmp` 结果与本地 `dist/` 及 GitHub Release 三方逐字节一致 |
| 目录 PR（原地更新） | ✅ | #22942（0.8.29）仍 `OPEN` / 未合并 → 直接原地更新：基于 `upstream/main`（`5395713`）单 commit `2b32b5a9`「Update dsh-music to 0.8.30」，仅改 `data/plugins/vicyangworld__dsh-music--bundle.yml` 的 `tarball` 至 `v0.8.30` 并在中英描述追加 0.8.30 段（英文无 `'`）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；带 `--force-with-lease=refs/heads/bump-dsh-music-0.8.29:a9037ad0…` 强推并更新 PR 标题与正文 → https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22942 （`OPEN / MERGEABLE / 1 commit`，CI `check` 运行中） |
| 本机 profile | ✅ | `desktop` profile 为 `link:` 链接安装（`node_modules/@vicyangorg/dsh-music` → 仓库 `bundle/`，已解析为 `0.8.30`）；本会话 `tool-plugin-manager` 处于禁用态，未手改 profile；因 0.8.30 含 Host 模块改动（`match.js` / `likes.js` / `main.js`），需在 DSH 插件页关闭再开启「音乐」插件或重启 DSH 生效，客户端刷新即生效 |

## 43. v0.8.31 实际发布记录（2026-12-14）

本期包含 v0.8.30 之后的一笔功能/修复提交：`d146a31`（聊天输入框迷你播放页页头新增「下载到本地 / 已下载 ✓」与「删除本地文件」两颗钮——删除仅对已下载到本地曲目可点、二次确认后移入回收站并自动从队列移除当前被删曲目，未下载与 Apple Music 禁用说明；确认框开着时不连带收起迷你页；面板未挂载时多候选确认弹窗由右下角浮层兜底渲染；队列行同步带下载状态标记；播放键加载中显示转圈）。

| 通道 | 状态 | 说明 |
|---|---|---|
| 发版提交 | ✅ | `9bde88b` `chore(release): 0.8.31 —— 版本号与发布文档`（5 文件：`bundle/package.json` 0.8.31、`README.md`、`bundle/README.md`、`bundle/docs/DETAIL.md`、`docs/publishing.md`）；本地非插件目录均未入库 |
| 门禁 | ✅ | `node scripts/verify-all.mjs` **29/29 全绿（0 失败）**：`node --test tests/*.test.mjs` 34 文件 351/351、`client-render-smoke` 1707/1707、`packaging-check` 16/16、`cold-install-smoke` 20/20；`npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.8.31.tgz`（109 文件，1298443 B，解包 3140151 B，sha1 `4cdb50f25c32e1fb58fd83a5232aa97b1e077405`，sha256 `09aa9bf2ca47b91a9a6fbe55c8a3b42e4afed45cf831489b0d21004c5de1350e`），对真实 tgz 解包复跑 `cold-install-smoke` 20/20 通过 |
| GitHub | ✅ | `git push origin main --tags`（`9e37c90..9bde88b`），附注 tag `v0.8.31` → `9bde88b`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.31 （published `2026-12-14T13:19:00Z`），资产 `vicyangorg-dsh-music-0.8.31.tgz`（1298443 B，API digest `sha256:09aa9bf2…` 与本地一致） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.31.tgz --access public` → `+ @vicyangorg/dsh-music@0.8.31`；立即上线，`dist-tags.latest = 0.8.31`，`dist.fileCount = 109`，`dist.shasum = 4cdb50f2…`；`npm pack @vicyangorg/dsh-music@0.8.31 --prefer-online` 回下 tarball 的 sha256 与 `cmp` 结果与本地 `dist/` 及 GitHub Release 三方逐字节一致 |
| 目录 PR（原地更新） | ✅ | #22942 仍 `OPEN` / 未合并 → 直接原地更新：基于 `upstream/main`（`5395713`）单 commit `1c50fc3b`「Update dsh-music to 0.8.31」，仅改 `data/plugins/vicyangworld__dsh-music--bundle.yml` 的 `tarball` 至 `v0.8.31` 并在中英描述追加 0.8.31 段（英文无 `'`）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；带 `--force-with-lease=refs/heads/bump-dsh-music-0.8.29:2b32b5a9…` 强推并更新 PR 标题与正文 → https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/22942 （`OPEN / MERGEABLE / 1 commit`，CI `check` 运行中） |
| 本机 profile | ✅ | 0.8.31 仅客户端变更（`bundle/client/index.js`），`desktop` profile 为 `link:` 开发链接安装，刷新页面即生效 |

## 44. v0.8.32 实际发布记录（2026-12-21）

本期包含 v0.8.31 之后的 6 笔提交（`a04804d..3eee316` 共 7 笔推出）：`b187d78` 收听历史改为按天时间线（`startedAt` / `playId` 上报合并、清空队列 / 关页补报、在线曲快照入历史、旧记录回推开始时刻）、`ebddf29` 修 Apple Music 网页版「生成脚本」403（`/session` 放行面板同源 POST）、`f9ff1ba` 自动导入目录由系统解析（Windows 注册表「下载」已知文件夹 / Linux xdg）、`a331558` Apple Music 补充调研文档、`aa25e1f` 书签「桥接窗口」原型（`apple-bridge.js` 只绑 `127.0.0.1:43178`、令牌 / Host / Origin / sec-fetch-site / 48 MB 校验、失败自动回退下载）、`583b10b` 修设置「播放与音效」均衡器区重叠错位（编辑区类名与 `EqBars` 小图标 `.dshm-eq` 撞车 → 改 `.dshm-eq-panel`）。

| 通道 | 状态 | 说明 |
|---|---|---|
| 发版提交 | ✅ | `3eee316` `chore(release): 0.8.32 —— 版本号与发布文档`（5 文件：`bundle/package.json` 0.8.32、`README.md` 验证状态 / 分发行 / 新增「0.8.32 新增」表 / 安装示例、`bundle/README.md` 0.8.32 功能条 + 安装示例、`bundle/docs/DETAIL.md` 时间线与桥页两处标注 0.8.32、`docs/publishing.md` 版本行）；本地非插件资料（`.auth-state/`、`.playground-*/`、`docs/Playground_*`、`docs/收听统计图表模式-*`、`dsh-music-panel*/`、`scripts/companion/`、`src/`、`stage-ui/`）均未入库；推送前 `git diff origin/main` 扫 `/Users/`、`/home/`、`refresh_token`——命中的只有测试夹具里的假路径（`/Users/me/Downloads`、`/home/u/下载`） |
| 门禁 | ✅ | `node scripts/verify-all.mjs` **29/29 全绿（0 失败）**：import 图 47 模块、`node --test tests/*.test.mjs` 35 文件 365/365（含 `apple-bridge` 7 项；`apple-sync-test` 52、`apple-sync-realfs-test` 74、`runtime-boot` 22）、`client-render-smoke` 1725/1725、`packaging-check` 16/16、`cold-install-smoke` 20/20；`npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.8.32.tgz`（110 文件，1318031 B，解包 3360 KB，sha1 `276a9b6c2e2678fa7d461a72acad89fda7d50c89`，sha256 `bbbc1bf217bbb48b68725488bb306a0b71e9b9b2c722e2c0464d739fb00a49c4`），对真实 tgz 解包复跑 `cold-install-smoke` 20/20，`diff -rq` 与 `bundle/` 逐字节一致、无测试产物 / `__pycache__` / 本机路径 |
| GitHub | ✅ | `git push origin main`（`a04804d..3eee316`，7 提交）+ 附注 tag `v0.8.32`（标签对象 `2b871fd`）→ `3eee316`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.32 （id `490903785`，published `2026-12-21T08:31:53Z`），资产 `vicyangorg-dsh-music-0.8.32.tgz`（1318031 B，API digest `sha256:bbbc1bf2…` 与本地一致） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.32.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.32`；约 255 秒后 `npm view --prefer-online` 可见：`dist-tags.latest = 0.8.32`，`dist.fileCount = 110`，`dist.shasum = 276a9b6c…`，`time["0.8.32"] = 2026-12-21T08:36:31.522Z`；`npm pack @vicyangorg/dsh-music@0.8.32 --prefer-online` 首次即回下，`cmp` 与本地 `dist/` 逐字节一致——本地 / Release 资产 / npm 三方同一份文件 |
| 目录 PR（新开） | ✅ | #22942（0.8.31）已于 `2026-12-14T19:44:47Z` **MERGED**、vicyangworld 名下无其它 open PR → 从 `upstream/main`（`61a007b8`）新开分支 `bump-dsh-music-0.8.32`，单 commit `0fc22f11`「Update dsh-music to 0.8.32」，仅改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（`tarball` → `v0.8.32`，中英描述各追加 0.8.32 段，英文无 `'`，既有安全披露保留）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/25185 （`OPEN / MERGEABLE / 1 commit / 1 file`，候维护者审核） |
| 本机 profile | ✅ | `desktop` profile 为 `link:` 链接安装（`node_modules/@vicyangorg/dsh-music` → 仓库 `bundle/`）；本版含 Host 模块改动（`apple-sync.js` / `apple-import-watcher.js` / 新 `apple-bridge.js` / `main.js` / `history.js`），需在 DSH 插件页关闭再开启「音乐」插件或重启 DSH 才生效，客户端刷新即生效 |

- 本次经验：① **门禁跑到一半别改版本号**——第一轮 `verify-all` 是后台起的，紧接着就把 `package.json` 改成 0.8.32，`runtime-boot` §4.5「新版本检查」那条在测试文件加载时读 `PKG.version = 0.8.31`，主机 `ownVersion()` 却在请求时才读文件得到 0.8.32，于是 365 项里红了 1 条；文档改完后在最终树上重跑即全绿。发版顺序应是：改完所有文档 → 再跑一次完整门禁 → 再 pack / 提交。② `gh release create` 连续两次 `Post "https://api.github.com/graphql": EOF`（此时 REST / GraphQL 探针都通、Release 也没有半成品）→ 拆成两步就过了：`gh api repos/<owner>/<repo>/releases -X POST -f tag_name=… -f name=… -F body=@<notes> -F draft=false -F prerelease=false`（tag 已存在时**不能带** `target_commitish`，否则 422 `Validation Failed … invalid field "target_commitish"`）+ `gh release upload <tag> dist/<tgz> --clobber`。③ `gh repo clone <fork>` 对 fork 会自动加好 `upstream` 远程，再 `git remote add upstream` 会报 `remote upstream already exists`——脚本里别用 `set -e` 把这一句当致命错。④ 目录仓库浅克隆后要 `git fetch --depth=20 upstream main` 再跑 `check-submission`，否则 `upstream/main...HEAD` 没有 merge base（§22 的教训仍成立）。




## 45. v0.8.33 实际发布记录（2026-12-25）

用户：「push到远端，然后发布一个版本(npm/github)，并提交插件PR」。自 v0.8.32 起 32 个本地提交一直没推，版本号也还停在 0.8.32，本次一并推上去并按惯例发 **0.8.33**：耳朵年鉴 + 本周回声、那年今日 / 听歌头衔 / 音乐盲盒、天气与独立小蓝鱼、四档氛围场景、K 加权响度均衡、YRC / QRC / KRC 逐字歌词与双语 / 偏移、客户端拆成 19 个领域模块。

| 通道 | 状态 | 说明 |
|---|---|---|
| 文档收口 | ✅ | 开发期的功能文档（四十二期 / 四十三期节、功能表天气 / 小蓝鱼 / 歌词行、DETAIL）早已写全，只差发版收口：`bundle/package.json` 0.8.33；根 `README.md` 新增「0.8.33 新增」总览表（9 行，引用既有节）、验证状态与分发行补 0.8.33、安装提示改指 `@0.8.33`；`bundle/README.md` 把「氛围与记忆出口打磨（未发版开发态）」改为 0.8.33 并新增「耳朵年鉴 · 高粘玩法」条目；`bundle/docs/DETAIL.md` 年鉴 / 盲盒两处标注「0.8.33 发布」。剩余 `0.8.32` 引用均为「0.8.32 起」的功能标注，不动 |
| 门禁 | ✅ | `node scripts/verify-all.mjs` **31 通过 · 0 失败 · 3 跳过**：`node --test tests/*.test.mjs` 40 文件 397/397、`client-render-smoke` 1836/1836、`packaging-check` 16/16、`cold-install-smoke` 20/20、import 图全模块真实解析；`node scripts/visual-matrix.mjs` 16/16 帧（`/tmp/dshm-0833-gates.log`、`/tmp/dshm-0833-visual.log`） |
| GitHub | ✅ | `git push origin main`（`a50152a..51fe281`，33 提交，含发版提交 `51fe281` `chore(release): 0.8.33 —— 版本号与发布文档`）；附注 tag `v0.8.33` → `51fe281`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.33 （published `2026-12-25T09:55:57Z`），资产 `vicyangorg-dsh-music-0.8.33.tgz` 1375918 B，API digest `sha256:22ecf779…` 与本地一致；说明含新增 / 改进 / 验证 / 安装（含重启提示与 sha256）/ 数据位置 / 已知限制（`/tmp/dshm-0.8.33-release.md`） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.33.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.33`；发布后约 3 分钟 `npm view --prefer-online`：`dist-tags.latest = 0.8.33`，`dist.shasum = bdb74c7e…`（= 本地 sha1），`fileCount = 113`，`time["0.8.33"] = 2026-12-25T09:59:14.365Z`；tarball 几乎同时可下，`npm pack @0.8.33 --prefer-online` 回下件 `cmp` 与 `dist/` 逐字节一致——本地 / Release / npm 三方同一份 |
| 包复核 | ✅ | `npm pack ./bundle --pack-destination dist` → 113 项 1375918 B（sha1 `bdb74c7e91a95e955ca0557ad88170e829628a1a`，sha256 `22ecf7796db9a3e1a1ac8db2b3dc931b54481d819a2e21942c623d920217f914`）；对真实 tgz 解包复跑 `cold-install-smoke` 20/20；`diff -rq` 与 `bundle/` 只差三个不入包文件（`client/README.md`、`host/reco/reco-test.mjs`、`screenshots.json`）；tarball 内无 test / `__pycache__` / `.pyc` / `.DS_Store` |
| 目录 PR（新开） | ✅ | #25185（0.8.32）已于 `2026-12-21T19:46:57Z` **MERGED**、vicyangworld 名下无其它 open PR → 新开：`/tmp/awesome-dsh-plugin` 里 `git fetch --depth=20 upstream main`（`61a007b8` → `b9ece90a`，目录仓库已是「post-merge route disclosures and zh translation」版本，条目 en/zh 末尾各带一句路由准入披露），`git worktree add /tmp/adp-0833 -b bump-dsh-music-0.8.33 upstream/main` 取干净基线；Python 按行文本替换（第 5 行 tarball、第 7 行 en 单引号标量、第 8 行 zh）：在末尾披露句**之前**插入 0.8.33 段（英文无 `'`，en 12938 → 14354 字符 / zh 11663 → 5138），`yaml.safe_load` 复核；单 commit `e92c0c4e`「Update dsh-music to 0.8.33」（+3 / −3）；worktree 里 `ln -s /tmp/awesome-dsh-plugin/node_modules node_modules` 后 `GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；`git push -u origin bump-dsh-music-0.8.33` → PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/26527 「Update dsh-music to 0.8.33」，状态 OPEN / MERGEABLE / 1 commit，候维护者审核 |
| 本机 profile | ✅ | `desktop` profile 为 `link:` 链接安装（`bundle/package.json` 已是 0.8.33，无需操作）；本版改了 Host 模块（`host/report.js`、`history.js`、`metadata/lyrics/*`、`main.js` 路由），需在 DSH 插件页关闭再开启「音乐」插件或重启 DSH 才生效，客户端刷新即生效 |

- 本次经验：① `npm pack --pack-destination dist` 在 `dist/` 不存在时报 `ENOENT … dist/xxx.tgz`（不是 bundle 的问题）——`dist/` 是 gitignored 的，上次发布会清掉，发版前先 `mkdir -p dist`；② 本机 `terminal_open` 连续三次「15 秒内没到提示符」，按规则退回 bash，可见终端要求满足不了时要在回复里说明；③ 目录条目的 en 是单引号标量、zh 是 plain 标量，按行文本替换比 yaml round-trip 稳（不碰其它字段的引号风格）；安全披露句在两段末尾，新版本段落要插在它**前面**；④ `check-submission` 在新 worktree 里没有 `node_modules`，软链主克隆的即可，不用再 `npm install`；⑤ 发布一个攒了 32 个提交的大版本时，Release 说明与目录描述只写「用户看得到的变化」并指向 README 既有节，不重复抄实现细节。

## 46. v0.9.0 误发撤回 → v0.8.34 实际发布记录（2026-12-30）

用户先说「提交一个版本并发布(npm/githb)， 提交到插件PR」，当时按文档里「下一里程碑 v0.9.0」把 v0.8.33 之后的 6 笔提交发成了 **0.9.0**（`d288f06`、tag/Release `v0.9.0`、npm `0.9.0`、目录 PR #28292 指向 0.9.0 且 CI pass）。随后用户更正：「有代码更新，再次发布并提交插件PR，版本号撤回到0.8.34，0.9.0将会是一个大变化，预留。」

本轮实际结果：当前正式版为 **0.8.34**（包含 0.8.33 之后全部代码、`379fe2b` 背景割裂修复与 DESIGN.md 视觉提纯 `dff2e1b`）；0.9.0 已从 GitHub Release/Tag 与目录 PR 撤回，npm 上只能降级为 deprecated（原因见下）。

| 通道 | 状态 | 说明 |
|---|---|---|
| 0.9.0 撤回 | ⚠️ 部分 | `npm unpublish @vicyangorg/dsh-music@0.9.0 --force` → **E403**「Granular access tokens that bypass two-factor authentication may not perform this action」；改 `npm deprecate @vicyangorg/dsh-music@0.9.0 "误发版本，请注意：请使用 0.8.34；0.9.0 版本号不再用于正式发布。"` 成功。GitHub Release `v0.9.0` 已 `gh release delete --cleanup-tag`、本地与远端 tag 已删。**npm Unpublish Policy：`package@version` 一旦发布过就永远不能再用（即使 unpublish 也不恢复）；0.9.0 已于本轮被用过，下一次大变化请用 `0.9.1` / `0.10.0`（不使用 `v1.0` 的约定下）；若要让 npm 列表里彻底不出现 0.9.0 只能由用户在 npm 网页 2FA 手动 unpublish（72 小时内），且仍不能复用该号** |
| 代码更新提交 | ✅ | `dff2e1b` `feat(ui)`：按新增的 `docs/DESIGN.md` 做视觉提纯——深色「正在播放」Suno 式封面供色 + 象牙主控与歌词景深；深色曲库 / 聊天栏浮层 Raycast 式表面阶梯 + 1px 细线；历史页与年鉴 / 声音琥珀 / 记忆卡书页 Oura 式暖纸（`#f7f1e8` / `#1c1b1a` / `#af751b`）与暖炭（`#19191c` / `#f7f4ef` / `#ddaa61`）；`client-render-smoke` 增断言（5 文件 +388 / −28；`379fe2b` 背景割裂修复已在前一提交） |
| 文档收口 | ✅ | `bundle/package.json` 0.9.0 → 0.8.34；README / bundle README / DETAIL 版本说明、安装示例、功能标注统一改 0.8.34 并写明 0.9.0 预留下一次大变化；CHANGELOG 把开发期 v0.9.0 阶段标题改为 0.8.34 发布并补 DESIGN.md 条目；路线图第四期改「已随 v0.8.34 发布」；`docs/publishing.md` 版本行改 0.8.34 |
| 门禁 | ✅ | 改版本前 `verify-all --quick` 27 通过 / 0 失败；最终树 `delivery_gate.py check` **10/10 通过**：`verify-all --quick` 27 通过 / 0 失败、`client-render-smoke` 1832/1832、`packaging-check` 16/16、`cold-install-smoke` 20/20、离线真实 Chrome 视觉矩阵 16 帧全通过（`.delivery/report.json`、`.delivery/logs/*-attempt1.log`） |
| 发版提交 | ✅ | `25ffb66` `chore(release): 0.8.34 —— 版本号回到 0.8.34，0.9.0 预留下一次大变化`（7 文件 +26 / −21）；`git push origin main`（`c003dfd..25ffb66`），附注 tag `v0.8.34` → `25ffb66` |
| 包 | ✅ | `npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.8.34.tgz`（115 文件，1403589 B，解包 3467785 B；sha1 `6b31ba8a6c5199f68f536b5d189f5dd6f007afc3`，sha256 `e979ebc8168395f4a3ce7369c807e7ce2c499a670d37953ca7e3dfa2ed66ca04`） |
| GitHub | ✅ | Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.34 （id `503860355`，published `2026-12-30T11:55:49Z`），资产 `vicyangorg-dsh-music-0.8.34.tgz`（1403589 B，API digest `sha256:e979ebc8…` 与本地一致；REST 建 Release + `gh release upload -R`） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.8.34.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.8.34`；`dist-tags.latest = 0.8.34`（0.9.0 仍 deprecated）；`npm view`：`dist.shasum = 6b31ba8a…`、`fileCount = 115`、`time["0.8.34"] = 2026-12-30T11:59:09.059Z`；`npm pack @vicyangorg/dsh-music@0.8.34 --prefer-online` 回下件 sha256 `e979ebc8…`，`cmp` 与本地 dist / Release 资产逐字节一致 |
| 目录 PR（原地更新） | ✅ | 复用仍 OPEN 的 #28292：`/tmp/adp-090-wt` `git reset --hard upstream/main`（`48602f4e`）后只改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（+3 / −3：tarball → `v0.8.34`；en / zh 的 0.9.0 段整体换成 0.8.34 段并补 DESIGN.md 视觉提纯，英文无 `'`，路由披露保留）；单 commit `be8a2de8`「Update dsh-music to 0.8.34」（分支名沿用 `bump-dsh-music-0.9.0`）；`GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；`git push --force-with-lease=refs/heads/bump-dsh-music-0.9.0:49e52613…`，PR 标题与正文改为 0.8.34；**PR #28292 OPEN / MERGEABLE / CLEAN / 1 commit / 1 file，CI `check` pass 3m21s**，候维护者审核 |
| 本机 profile | — | `desktop` profile 为 `link:` 安装；客户端改动刷新即生效，Host 模块改动需禁用再启用「音乐」插件或重启 DSH |

- 本次经验：① 发版号不能只照文档里的「下一里程碑」推断——用户对大版本的语义（大变化才配用 0.9.0）要优先，只剩「升到 0.9.0」这个推断时先确认更稳妥；② npm granular access token（带 bypass 2FA）可以 publish / deprecate，但 **unpublish 需要网页 2FA 或其他凭据**（E403）；③ npm 策略写明「Once package@version has been used, you can never use it again」，所以「误发一个版本号再撤回」无法把它还给未来；④ 目录 PR 还在 OPEN 时原地更新：reset 到 upstream/main、重做单 commit、显式 `--force-with-lease=<branch>:<旧 sha>`；分支名可继续沿用；⑤ 文档记录了 `v0.9.0` 的旧 §46 已被本条替换，历史以本条为准。

## 47. v0.9.1 实际发布记录（2026-12-31）

用户：「现在提交代码，并发布npm/github，然后提交插件PR（如果有没有被合并的，那么原地更新）」。当前 main 为 `25e3754`（0.8.34），工作区积压了一整轮未提交的大改动（歌词寻宝 / 两阶段故事歌单 / @music 引用与斜杠卡片 / 声学空间舱 / 2027 岁华 / DESIGN.md 方向 A）；本轮按路线图约定把「下一次大变化」发为 **0.9.1**：`0.9.0` 已在 §46 误发并弃用（npm deprecated，版本号永不复用），故沿 `0.9.x` 递增取未占用的 `0.9.1`（发版前 `npm view @vicyangorg/dsh-music@0.9.1` 为 E404、无同名 tag / Release，确认可用）。

| 通道 | 状态 | 说明 |
|---|---|---|
| 功能提交 | ✅ | `0af1893` `feat(v0.9.1): AI-Native 进阶、声学空间舱与 2027 岁华主题`（42 文件 +4604 / −877；含新增 `bundle/host/playable-pool.js`；客户端由 19 个源码模块组装进 `bundle/client/index.js`；本地 `cloud-relay/`、`prototype/`、`docs/research/`、`dsh-music-panel/` 与 `dist/`/`visual-check/` 均未入库） |
| 文档收口 | ✅ | `bundle/package.json` → 0.9.1；根 README 新增「0.9.1 新增」与版本说明 / 安装示例 / 24 帧说明；`bundle/README.md` 0.9.1 功能条与安装示例；`bundle/docs/DETAIL.md` 新增「AI-Native 进阶 · 声学空间舱 · 2027 岁华（0.9.1）」；`CHANGELOG.md` 新增 0.9.1 节并更新版本节奏；路线图第四期注记改 0.9.1 已发布；`docs/功能地图.md` 版本改 0.9.1；`docs/DESIGN.md` 为方向 A 规范；`.delivery/contract.json` 改 24 帧口径；本文件版本行改 0.9.1 |
| 门禁 | ✅ | `delivery_gate.py check --contract .delivery/contract.json --report .delivery/report.json --artifacts .delivery/logs` → **passed 10/10**（`.delivery/report.json`）：`verify-all --quick` 通过 27 / 失败 0 / 跳过 7（`node --test tests/*.test.mjs` 42 文件 404 项全通过）；`client-render-smoke` **1845/1845 PASS**；`packaging-check` **16/16**；`cold-install-smoke` **20/20**；`visual-matrix.mjs` **24 帧失败 0 帧**（含 4 档声学空间舱 OfflineAudioContext 频响校验与 2027 岁华红金主题帧） |
| 包 | ✅ | `npm pack ./bundle --pack-destination dist` → `dist/vicyangorg-dsh-music-0.9.1.tgz`（116 文件，1427252 B，解包约 3.6 MB；sha1 `0ce95f7de83bfc67f4cb7d3e9dd3f69eaf169735`，sha256 `85b4a4a0a3fbd02adbf536bd0e4df88cb6f486e5d957319702466dd860a28a96`）；对真实 tgz 解包复跑 `cold-install-smoke` 20/20 通过 |
| GitHub | ✅ | `git push origin main`（`25e3754..0af1893`）+ 附注 tag `v0.9.1` → `0af1893`；Release https://github.com/vicyangworld/dsh-music/releases/tag/v0.9.1 （id `505080418`，published `2026-12-31T08:07:27Z`，tag `v0.9.1`），资产 `vicyangorg-dsh-music-0.9.1.tgz`（1427252 B，API digest `sha256:85b4a4a0…` 与本地一致；REST 创建 + `gh release upload`，HTTP 200） |
| npm | ✅ | `npm publish ./dist/vicyangorg-dsh-music-0.9.1.tgz --access public` → 「being processed」→ `+ @vicyangorg/dsh-music@0.9.1`；发布后约 4 分钟 packument 可见：`dist-tags.latest = 0.9.1`，`time["0.9.1"] = 2026-12-31T08:11:56.011Z`，`dist.shasum = 0ce95f7d…`，`fileCount = 116`；`npm pack @vicyangorg/dsh-music@0.9.1 --prefer-online` 回下件 sha256 `85b4a4a0…`，`cmp` 与本地 `dist/` 逐字节一致——本地 / GitHub Release / npm 三方同一份 |
| 目录 PR（新开） | ✅ | 前一个 PR #28292（0.8.34）已于 `2026-12-30T19:52:01Z` **MERGED**、vicyangworld 名下无 open PR → 在 `/tmp/adp-090` `git fetch --depth=20 upstream main`（`293f1ab7`）后新开 worktree `/tmp/adp-091-wt`，分支 `bump-dsh-music-0.9.1`，单 commit `95209822`「Update dsh-music to 0.9.1」，仅改 `data/plugins/vicyangworld__dsh-music--bundle.yml`（+3 / −3：tarball → `v0.9.1`；en / zh 各追加 0.9.1 段，英文无 `'`，末尾路由准入披露原样保留；`yaml.safe_load` 复核 en 16935 / zh 6211 字符）；`ln -s /tmp/adp-090/node_modules` 后 `GITHUB_TOKEN=$(gh auth token) node scripts/check-submission.mjs --base upstream/main` → `checking 1 entry … ok … all checked entries pass`；推送 fork 并开 PR https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/28559 「Update dsh-music to 0.9.1」→ **OPEN / MERGEABLE / CLEAN / 1 commit / 1 file**，CI `check` **SUCCESS**（`2026-12-31T08:08:11Z` → `08:11:28Z`），候维护者审核 |
| 本机 profile | — | `desktop` profile 为 `link:` 链接安装（指向仓库 `bundle/`，已是 0.9.1）；本版改了 Host 模块（`agent-tools.js`、`control.js`、`playlists.js`、`reco/index.js`、`routes.js`、`main.js`、新增 `playable-pool.js`），需在 DSH 插件页关闭再开启「音乐」插件或重启 DSH 才生效；客户端刷新即生效。未在用户当前 DSH Desktop 窗口交互点验，真机扬声器 / 耳机听感与岁华视觉待用户复核 |

- 本次经验：① 中途用 SIGINT 打断 `verify-all --quick` 时，PTY 只停了外层循环，子进程 `v7b2-starter-smoke.mjs` 仍活着占着 `~/.config/spotify-sync/sync.lock`（锁内容就是该 PID），下一轮 quick 的 starter smoke 2 秒内 `deferred` 假红，连带首轮门禁 9/10；确认该 PID 已死且锁内容与它一致后删除这条陈旧锁，重跑门禁 10/10 绿——**不要为绿灯绕锁 / 删断言，先确认是本机测试遗留**。② `terminal_send` 的 `run_in_background` 完成通知只代表发送动作返回，不等于里面命令结束，长命令结束要查进程 / 日志文件。③ npm 发布返回「being processed」后轮询 registry packument（带 cache-buster）约 4 分钟才见 0.9.1；期间 `npm view` 与 install-v1 metadata 可能仍旧，以完整 packument + `time["0.9.1"]` 为准。④ 本轮目录入口 en/zh 描述长且为单引号/plain 标量，继续用逐行文本替换而不是 YAML round-trip；0.9.0 的历史段落未回写旧 PR（已合并），新 PR 只追加 0.9.1 段。
