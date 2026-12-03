# Apple Music 接入 · 安全、合规与已知限制

## 1. 我们做了什么、没做什么

| 约束 | 实现方式 | 状态 |
|---|---|---|
| 不购买 Developer Program | 不走 MusicKit JS 官方 token 路线；网页数据由页面自身的 `MusicKit` 实例在用户已登录页面上读取 | ✓ |
| 不使用付费 API / 第三方服务 | 全部请求打到 Apple 公开网页端点或本机 Music.app | ✓ |
| 不部署服务器 / 签发服务 | 回传目标是 Harness 自带的 loopback `webServer`（`http://127.0.0.1:<port>`），随 Harness 启停 | ✓ |
| 不要求用户申请 token | 书签脚本不包含任何 token；用户只需在 music.apple.com 登录 | ✓ |
| 不收集 Apple ID 密码 | 登录只发生在 Apple 自己的页面；dsh-music 没有账号密码输入框 | ✓ |
| 不提取浏览器凭据 | 书签脚本**不读** `document.cookie`、`localStorage`、`media-user-token`、`developerToken`；只用 `MusicKit.getInstance().api.get()`，由页面内部附带它自己的授权头。测试里有一条静态断言：生成的脚本源码不得含 `cookie|media-user-token|developerToken` 字样 | ✓ |
| 不破解 DRM / 不下载 | 同步只写歌曲元数据到「我喜欢」；不请求音频流，不缓存音频 | ✓ |
| 不依赖不稳定的私有接口 | 网页路径只用 music.apple.com 自己调用的 `amp-api` 端点（公开 API，由页面发起）；macOS 路径只用 Apple 公开的 AppleScript 字典 | ✓（网页端点非正式文档化，见限制 5）|
| 不绕过访问控制 / 反自动化 | 不用 Playwright 等自动化登录；用户亲自登录、亲自点书签；`MusicKit.api` 自带 429 退避 | ✓ |

## 2. 回传通道的安全设计

- **Origin 白名单**：`/dsh-music/api/apple-music/ingest` 与 `/session` 只接受 `Origin: https://music.apple.com`（可配置 `allowedOrigins`）；其它 Origin → 403，且**不回显** `Access-Control-Allow-Origin`。`/session` 允许无 Origin（面板自己的同源调用），`ingest` 必须带 Origin。
- **会话票据**：一次性脚本携带 `randomBytes(16)` 的会话 id，30 分钟过期；长期书签的 `session` 为空串，点击时先向本机申请一个会话。未知/过期会话 → 401。
- **Private Network Access**：预检回复 `Access-Control-Allow-Private-Network: true`、`Access-Control-Allow-Methods: POST, OPTIONS`、`Access-Control-Allow-Headers: content-type`、`Max-Age: 600`。
- **体积与类型限制**：ingest body 上限 48 MB（> 200 000 首即 413），必须 `application/json`，坏 JSON → 400。
- **本机落盘**：`~/.dsh/dsh-music/apple-music/sync.json`、`playlists.json` 只含歌曲元数据与同步状态，不含任何凭据（与既有 `accounts.json` 的 0600 存储策略无关，因为这里根本没有凭据）。
- **数据流向**：Apple → 浏览器页面 → 本机 Harness loopback → dsh-music。没有任何数据离开本机（除了 Apple 自己的请求）。

## 3. 合规

- **Apple Media Services 条款**：禁止自动化访问、禁止绕过安全措施。本方案由用户在正常浏览器会话中手动触发一次页面脚本，等价于用户自己查看页面数据；不模拟登录、不批量请求、不抓取音频。**书签脚本的长期可用性取决于 Apple 是否继续在页面暴露 `MusicKit` 全局与 `tags` 字段**；若 Apple 收紧，面板会提示并自动退化为文件导入。
- **macOS 自动化**：首次通过 System Events 查询进程会触发系统「控制 Music」授权提示；用户拒绝后功能降级而不是绕过。脚本只读（不播放、不改歌单）。
- **开源引用**：apple-music-cleaner（MIT）只参考端点结构与分页策略，未复制代码；apple-music-mcp 只参考页面内 `MusicKit` 调用方式，未采用其 cookie 落盘方案。

## 4. 数据完整性保护（对应验收表「未完整同步导致误删 = 0」）

- `complete !== true` 的快照：只新增、不解除任何来源关系。文件导入默认 `complete:false`；Music.app 读取若声明曲目数与实际不符也判为不完整。
- 认证失效（网页 401/403）→ 脚本回传 `error: unauthorized`，dsh-music 只写 `lastError`，`likes.json` 不动。
- 网络异常 / 用户中途关页面 → 会话 30 分钟后过期，没有 `done` 就不会应用快照。
- 取消收藏只解除 `sources.apple`；其它来源与手动 ♥ 保留；纯 Apple 新建的条目才收起，且不进「已取消」名单。
- 重复同步：按 `key`（歌手::歌名）去重 + 宽松匹配，测试断言 10 000 首零重复、耗时 ≤ 3 s。

## 5. 已知限制

1. **真实订阅账号未验证**：本会话没有登录 Apple ID，网页脚本只在 vm 沙箱里用假 `MusicKit` 跑过；Music.app 也只在本机未订阅资料库（7 首、2 首 ♥）上跑过。第一次真实使用请留意面板的结果与 `docs/apple-music/compatibility.md` 的「未验证」标记。
2. **网页端点非正式文档**：`/v1/me/library/playlists`、`tags: ["favorited"]`、`playParams.catalogId` 来自网页 bundle 与开源项目，不是 Apple 对外承诺的 API，可能随版本变动。
3. **Music.app 路径没有 ISRC / catalog id**：只能按元数据匹配其他平台；订阅歌单是否在 Music.app 中以播放列表形式出现未验证。
4. **文件导入列名未验证**：privacy.apple.com 导出 CSV 的真实表头无法在线核实；解析器用模糊匹配，识别不到的列会被忽略并在结果里给出 warnings。播放历史文件会被拒绝（`history-only`）。
5. **Windows / Linux 没有实机**：书签脚本是同一段页面脚本 + 同一套 loopback 路由，理论一致；Windows 的 Apple Music 客户端没有公开脚本接口。
6. **浏览器差异**：Chrome 的 Private Network Access 预检、Safari 对 `javascript:` 书签的处理、企业策略都可能拦截 → 退化路径是脚本下载 `.dsh-music.json` 再导入。
7. **不能在 dsh-music 内播放 Apple Music 曲目**：DRM + 无 token。收藏与播放解耦，这是有意为之。
8. **自动同步只在 macOS**：其它平台的「自动」是用户点一下书签，面板不会把它包装成自动同步。
9. **歌单曲目顺序**：网页路径保留 `position`；Music.app 路径按播放列表内 index；文件导入的歌单顺序取决于导出文件。
10. **大量收藏的分页**：网页路径按 `next` 链接 / offset 100 续页，最多 2000 页、200 000 首；超出即判不完整。
