# Apple Music 接入 · 候选方案对比与决策依据

> 评分 1–5（5 最好）。权重按任务书第九节；**零资金成本 / 安全合规 / 跨平台是硬门槛**，任一不达标即出局，不被其他维度抵消。

## 1. 候选方案

| 编号 | 方案 | 一句话 |
|---|---|---|
| X | MusicKit JS + Developer Token（官方） | $99/年会员 + 用户自备 token + `media-user-token` 凭据 |
| A1 | **网页书签脚本**（用户在已登录的 music.apple.com 页面点书签，页面内 `MusicKit` 读数据回传本机）| 零成本、跨平台、不读凭据 |
| A2 | 浏览器扩展 + Content Script + Native Messaging | 同 A1 的数据路径，但要打包扩展、商店或开发者模式安装 |
| B1 | Playwright headless Chromium 自动化登录（apple-music-mcp 路线）| 自动化登录 + 会话 cookie 落盘 |
| B2 | Harness 自带浏览器运行时 | 审计结论：没有暴露给插件的浏览器服务 |
| C | **privacy.apple.com 文件导入** | 用户自己导出 → 拖进面板 |
| D | **macOS Music.app AppleScript** | 系统脚本接口读 ♥ 与歌单，可全自动 |
| D' | Windows Apple Music 客户端 / Linux 客户端 | 没有公开接口（Windows 未验证；Linux 无官方客户端）|

## 2. 评分

| 维度（权重） | X 官方 | A1 书签 | A2 扩展 | B1 Playwright | B2 Harness | C 文件 | D macOS |
|---|---:|---:|---:|---:|---:|---:|---:|
| 零资金成本 25% | **1** ✗ | 5 | 5（商店一次性 $5 则 ✗；开发者模式 0）| 5 | 5 | 5 | 5 |
| 跨平台 20% | 5 | 5 | 5 | 5 | **1** ✗ | 5 | **2** ✗（仅 macOS）|
| 自动化程度 15% | 5 | 3（点一下书签）| 4 | 5 | — | 1（手动导出）| 5（每 6 h 自动）|
| 同步完整性 15% | 5 | 5（tags=favorited + 分页 + ISRC）| 5 | 5 | — | 3（列名未验证，可能含历史）| 3（无 ISRC、无 catalog id；未验证订阅歌单）|
| 安全与合规 15% | **2** ✗（token 由用户/项目持有；凭据传输）| 5（不读 cookie/token，只回传歌曲元数据）| 4 | **1** ✗（T&M 禁自动化 + cookie 落盘）| — | 5 | 5（系统 AppleScript，只读）|
| 长期维护 5% | 3 | 3（依赖页面 `MusicKit` 与 `tags` 字段）| 3 | 2（浏览器版本漂移）| — | 4 | 4 |
| 用户操作复杂度 5% | 4 | 4（拖书签 → 打开网页 → 点）| 3（装扩展）| 4 | — | 3（去 privacy.apple.com 申请、等邮件）| 5（开着 Music.app 即可）|
| **门槛** | 出局（成本、凭据）| 通过 | 通过 | 出局（合规）| 出局（不可用）| 通过 | 按平台降级通过 |
| **加权分** | — | **4.55** | 4.45 | — | — | 3.35 | — |

> 加权分只对通过门槛者计算；D 在 macOS 内部加权 4.35（跨平台项按 2 计），作为 macOS 的增强而不是全平台方案。

## 3. 决策

**采用组合适配器（一个 Apple Music Provider，三条底层路径，按平台与场景自动择优）：**

```
Apple Music Provider（bundle/host/apple-sync.js）
  ├─ Browser Adapter   bundle/host/providers/apple-bookmarklet.js   全平台 · 主路径 · 半自动
  ├─ Native Adapter    bundle/host/providers/apple-music-native.js  macOS · 自动同步（每 6 h）+ 手动
  └─ File Import Adapter bundle/host/providers/apple-import.js      全平台 · 降级 · 手动
```

- **A1 而不是 A2**：数据路径完全相同（页面内 `MusicKit`），A1 不需要打包/分发扩展，维护面最小；用户成本是「拖一个书签」。
- **不选 B1**：违反 ToS 与约束 9；apple-music-mcp 只借鉴 API 调用方式。
- **C 作为降级而不是主路径**：导出不是实时的、列名未验证、可能带历史记录；解析器明确拒绝「只有播放历史」的导出。
- **D 不为了形式统一而放弃**：macOS 上它是唯一能做无感自动同步的路径，且完全在系统授权范围内；缺少 ISRC 用元数据匹配弥补。
- **与播放解耦**：三条路径都只产歌曲元数据；插件内不播放 Apple Music 曲目（DRM、无 token）。

## 4. 数据模型与同步语义（与现有 likes.json v2 对齐）

- 曲目实体 = `likes.json` 的条目（`key = normalizeZh(artist)::normalizeZh(title)`）；平台标识存 `entry.sources.apple = {id, likedAt}`；ISRC / catalog id / 链接存在条目级 `isrc` 与来源对象里。
- 来源关系与实体分离：**取消收藏只解除 `sources.apple`**（新增 `likes.removeSource(source, keys, createdKeys)`）；其他平台的来源、手动 ♥ 都保留；只有「纯 Apple 导入且本次创建」的条目才收起，且不进「已取消」名单。
- 快照 / 状态：`~/.dsh/dsh-music/apple-music/sync.json`（favorites: ids / known / createdKeys / lastSyncAt / lastResult / lastError / source / complete；playlists 同构）与 `playlists.json`（歌单 + 顺序号 + fingerprint）。
- **不完整快照不删**：`complete !== true`（分页中断、文件可能是历史、Music.app 读取异常）→ 只新增不解除；认证失效 / 网络异常只写 `lastError`，不动数据。
- 重复同步零重复：按 key 去重 + `importItems` 的 looseKey 归并；10 000 首 ≤ 3 s（测试断言）。

## 5. 未验证项（必须保留标记）

1. 订阅账号在 music.apple.com 上的真实 Favorite Songs / 歌单回传（本会话没有登录 Apple ID；页面脚本只在 vm 沙箱用假 `MusicKit` 跑过）。
2. 订阅账号在 macOS Music.app 里「喜爱的歌曲」播放列表的 `special kind` 与是否同步到本地。
3. privacy.apple.com 导出文件的真实列名与是否包含「取消喜欢」记录。
4. Windows / Linux 实机：书签脚本路径理论上一致（同一段页面脚本 + 同一套 loopback 路由），但没有实机。
5. 浏览器对 `http://127.0.0.1` 的 Private Network Access 预检行为在不同 Chrome 版本的差异（已回 `access-control-allow-private-network: true`；失败时脚本退化为下载文件）。
