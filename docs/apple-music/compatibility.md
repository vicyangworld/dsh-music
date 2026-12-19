# Apple Music 接入 · 三平台兼容性验证结果

> 标记说明：**✓ 实测** 本机跑过 · **△ 推定** 代码路径与实测平台相同但无实机 · **✗ 不支持** · **? 未验证**

## 1. 总览

| 能力 | macOS（实测 27.2.1） | Windows | Linux |
|---|---|---|---|
| 网页书签导入（收藏 + 歌单 + ISRC） | ✓（脚本 vm 沙箱 + 下载目录监视器真实落盘导入） | △ 同一页面脚本；0.8.16 起不连本机（Apple CSP），改为下载 → 监视下载目录导入，无平台分支 | △ 同左 |
| 一次性脚本（30 分钟会话） | ✓ | △ | △ |
| 下载目录自动导入（默认 = 系统的「下载」文件夹：macOS `~/Downloads`、Windows 注册表已知文件夹、Linux `XDG_DOWNLOAD_DIR`；可配 `appleDownloadsDir`；`appleWatchDownloads=false` 关闭） | ✓（macOS 实机 Chrome 158 验证 CSP 拦截 + 文件下载） | △ 读注册表 `User Shell Folders\{374DE290-123F-4565-9164-39C4925E467B}` 的「下载」已知文件夹（用户移到 D 盘也对），查不到 / 目录不存在回退 `%USERPROFILE%\Downloads`；**未实机验证**（解析器用假 `reg.exe` / `chcp.com` 输出测过，含中文路径） | △ 读 `~/.config/user-dirs.dirs`（`~/下载`、`~/Téléchargements`…），没写回退 `~/Downloads`；**未实机验证** |
| 桥接窗口（书签 `window.open` 本机桥页 `127.0.0.1:43178` + `postMessage`，不下载文件；弹窗被拦 / 桥没就绪自动回退下载） | ✓ 监听器与页面脚本在 vm + 真 HTTP 下走通（书签 → 桥页 POST → 落盘 → 回执）；**真实浏览器里点书签未实机验证**（Chromium 源码层面顶层导航不受 LNA 检查，Safari / Firefox 未查） | △ 同一套 Node 监听器，无平台分支；弹窗策略 / 企业策略差异**未实机验证** | △ 同左 |
| 文件导入（privacy.apple.com CSV / 本插件 JSON） | ✓ | ✓ 纯 Node 解析，无平台分支 | ✓ |
| Music.app 自动同步（启动 15 s 内 + 每 6 h，未开则每 10 min 补试）+ 手动 | ✓（本机未订阅资料库；订阅账号 ?） | ✗ 客户端无公开脚本接口（? 有无其它方式） | ✗ 无官方客户端 |
| 自动同步展示 | 面板显示「Music.app」页签 | 面板隐藏 Music.app 页签、显示「此平台仅支持网页 / 文件导入」 | 同左 |
| 面板 UI（第四个 provider 行） | ✓ 渲染冒烟 447 项 | ✓（client 与平台无关） | ✓ |
| 路由 / CORS / PNA | ✓ 真实 Harness 实机 curl | △ | △ |

## 2. 各平台说明

### macOS
- `bundle/host/providers/apple-music-native.js` 通过 `osascript`（stdin 传脚本）执行只读 AppleScript；首次通过 System Events 查询 Music 进程会触发系统「自动化」授权，拒绝后面板显示「未授权自动化」并保留网页 / 文件路径。
- 实测：`status()` → `supported / running / automation`；`favorites()` 读到 2 首 ♥（persistent ID、时长、`date added`）；`playlists()` 读到 1 个用户播放列表 7 首带顺序；总耗时 0.6 s。
- 自动同步：启动后 15 s 内若从未同步 / 已到期即同步；Music 未运行或失败则每 10 分钟补试直到成功；成功后按 `autoSyncHours`（默认 6）从上次成功起算（`unref` 定时器，重启不清零）；`autoSyncHours=0` 关闭。手动同步可先 `open -g -j -a Music` 拉起（10 × 700 ms 轮询）。
- **? 未验证**：订阅账号「喜爱的歌曲」是否以播放列表形式出现在 Music.app、其 `special kind`；实现上主判定用 `track.favorited`，与名称匹配（30 个语言）取并集。

### Windows
- 走网页书签 / 文件导入。Harness 的 `webServer` 绑定 loopback，`getOrigin()` 形如 `http://127.0.0.1:<port>`，与 macOS 一致。
- `apple-music-native.js` 的 `supported` 按 `process.platform === 'darwin'` 判断，Windows 不会 spawn `osascript`（有测试断言）。
- **? 未验证**：Windows 上 Chrome / Edge 的 Private Network Access 预检行为（已回 `access-control-allow-private-network: true`，失败自动退化为下载文件）；Windows Apple Music 客户端（WinUI）没有任何公开接口，没有可替代的原生路径。

### Linux
- 与 Windows 相同（网页书签 / 文件导入）；无官方 Apple Music 客户端，没有原生路径。
- **? 未验证**：实机浏览器行为。

## 3. 跨平台一致性保证（代码层）

- 三条路径最终都进同一个 `applySnapshot()`，产出同一种结果对象，UI 对平台无感知。
- 书签脚本 `pageMain` 是单个函数，通过 `encodeURIComponent` 打进 `javascript:` URL，与 OS 无关；它只依赖页面全局 `MusicKit` 与标准 `fetch`。
- 文件解析 `apple-import.js` 不调用任何平台 API；CSV 按 RFC4180 处理 BOM / CRLF。
- 自动同步页签按 `status().native.supported` 显隐，不会在 Windows / Linux 上展示不可用的「自动同步」（对应任务书「仅在实际支持时展示」）。

## 4. 如何在你的机器上补验证

1. **任意平台**：设置 → 喜欢列表同步 → Apple Music → 拖书签 → 在 music.apple.com 登录 → 点书签；面板行头应出现「正在接收 n / total」→「已同步 n 首」。
2. **macOS 订阅用户**：打开 Music.app，确认「喜爱的歌曲」在侧栏；切到「Music.app」页签点「立即同步」，看结果数量是否与 Apple Music 显示一致；若不一致，请把 `~/.dsh/dsh-music/apple-music/sync.json` 的 `favorites` 段（不含凭据）附在 issue 里。
3. **文件导入**：从 privacy.apple.com 拿到 `Apple Media Services` 副本，导入 `Apple Music Likes and Dislikes.csv`，看面板的识别数量与 warnings；若列名没被识别，把表头行（第一行）附到 issue。
