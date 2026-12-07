# dsh-music · 本地音乐插件

<p align="center"><img src="bundle/icon.png" alt="dsh-music logo — 戴耳机的蓝肥鱼" width="140"></p>

DeepSeek Harness Desktop 的音乐插件：播放本地曲库、同步歌词与歌手故事、基于收听历史的反信息茧房推荐、推荐歌曲试听/喜欢才入库、Spotify 收藏同步。界面简约、中文、跟随明暗主题。

## 预览

| 曲库 | 推荐三栏 | 歌手页 |
| :---: | :---: | :---: |
| 曲库（我喜欢卡片架） | 推荐三栏 | 歌手页 |
| :---: | :---: | :---: |
| <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/library-shelf.webp" width="280" alt="曲库卡片架"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/reco-columns.webp" width="280" alt="推荐三栏"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/artist-page.webp" width="280" alt="歌手页"> |
| <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/liked-full.webp" width="280" alt="我喜欢完整列表"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/shelf-synced.webp" width="280" alt="跨页喜欢同步"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/library-toolbar.webp" width="280" alt="曲库工具栏"> |

- npm 包名：`@vicyangorg/dsh-music`；品牌名与 GitHub 仓库仍为 `dsh-music`（原名 `dsh-music` 在 npm 被占位包占用，故用 scoped 名，见 `docs/publishing.md`）
- 形态：DSH bundle（Host 服务 + Web 客户端面板）
- 验证状态：一期～十四期均已验收通过（验收证据为内部文档，含本机数据，不随公开仓库发布）；`v0.8.17` 的喜欢 / 不喜欢边界修复 · 推荐点歌行动效 · 迷你条开关状态（`like-dislike-matrix-test` 136、`client-render-smoke` 519）、`v0.8.16` 的 Apple Music 同步（`apple-sync-test` 50 + `apple-sync-realfs-test` 59，`client-render-smoke` 453）与试听缓存进度行、`v0.8.15` 的播放栏歌词三行显示 / 细进度线（`client-render-smoke` 420）、`v0.8.14` 的面板底部播放栏（`client-render-smoke` 414）与三条修复，`v0.8.13` 的「我喜欢」单行页头 / 首页播放直达，并随包推出 0.8.11 的冷启动三栏兜底 · Spotify 检测修复与 0.8.12 的内置 spotify-sync · 下载续传 · 平台核实层（`client-render-smoke` 321、`packaging-check` 16、`platform-verify` 12、`cold-start-sections` 6、`bundled-spotify-sync` 6、`download-resilience` 4、`lock-and-sync-discovery` 7、`media-core-search` 4、`binary-resolver` 3、`v6b4-test` 全过）、`v0.8.10` 的入库行级状态 / 可停止 / 音源匹配修复（`client-render-smoke` 317、`match-test` 15、`ingest-test` 7 组、`source-scan-test` 8、`verify-rank-test`、`download-queue-test`）、`v0.8.9` 的迷你条 ··· 菜单层叠修复（`client-render-smoke` 301）、`v0.8.8` 的新歌栏加满 / 华语补位（`reco-test` 222、`new-releases-refresh` 7）、`v0.8.7` 的新歌刷新兜底（6 个 HTTP 路由回归测试）、`v0.8.6` 的新歌推荐重推换批 / 试听播放体验、`v0.8.5` 的设置页改版（两列清单 / 自动保存 / 对比度）、`v0.8.4` 的背景预设重做 / 设置页即时背景 / 历史页透明卡片与 `v0.8.2` 的历史实时刷新、桌面歌词跳转修复均通过全套自动化测试（歌词跳转经真实桌面端复验），详见 `docs/publishing.md` §12–§19
- 分发：`@vicyangorg/dsh-music@0.8.15` 已发布 GitHub Release + npm（https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.15 ；npm `latest`）；`0.8.17`（喜欢 / 不喜欢边界修复 + 推荐点歌行动效 + 迷你条开关状态）已发布：npm `latest`、[GitHub Release v0.8.17](https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.17)，目录 PR 见 `docs/publishing.md` §28；`0.8.16`（Apple Music 收藏 / 歌单同步 + 试听缓存进度 + 三项同步缺陷修复）：[GitHub Release v0.8.16](https://github.com/vicyangworld/dsh-music/releases/tag/v0.8.16)，目录 PR [#20816](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/20816) 已合并

## 功能
| 模块 | 说明 |
|---|---|
| 曲库播放 | 扫描本地目录，封面/歌手/标题列表；播放/暂停/切歌/进度/音量；面板底部常驻播放栏（有曲目即显示；封面旁常驻歌名 / 歌手，常态三行歌词：上一句 / 当前句 / 下一句，悬停出控制）+ 离开面板后的跨页迷你播放条 |
| 歌词 | 本地同名 `.lrc` → 内嵌标签 → LRCLIB → 网易云音乐 → QQ 音乐 → 联网缓存，多渠道补全；逐句同步滚动高亮。确实找不到时底部播放栏显示「暂无歌词」提示（纯音乐、仅有纯文本、加载失败各有独立状态），可在「正在播放」里一键重新查找；**找到的歌词不对也能改**：歌词页头「歌词不对？」→ 换一版（跨渠道候选）/ 粘贴 LRC / 标纯音乐 / 只反馈，修正后标「已修正」并可撤销 |
| 歌手卡片 | 简介/近期动态/逸闻趣事（逐条注明来源与日期、区分事实与传闻）+ 相似歌手/歌曲 |
| 推荐 | **传统算法（零 LLM）**：7 相近 + 3 探索，探索位轮换流派/语言/年代/场景/意外之喜轴，避开高频歌手；每首经 MusicBrainz 联网核实、带推荐理由 |
| 下载 | 推荐歌曲经核实后下载到本地，带封面标签，自动入库即可播放；共享锁防并发 |
| Spotify 同步 | 一键同步收藏到本地，显示新增/缺失/失败；只经 spotify-sync CLI 间接用凭据 |
| 喜欢列表导入 | 网易云音乐 / QQ 音乐 / 汽水音乐都支持**手机扫码**登录（汽水用汽水音乐 App 扫、需本机 Chrome；QQ 也保留粘贴 Cookie），把三个平台的「我喜欢」**只读**导入到本地 ♥ 列表：不下载、不改云端账号、不取消本地 ♥ |
| 收听历史 | 记录播放完整度/跳过，仅存本地，作为推荐画像输入 |

## 二期新增
| 模块 | 说明 |
|---|---|
| 迷你播放窗 | 右下角贴边不挡输入框；「关闭」仅隐藏、播放继续；面板可显示/隐藏，隐藏后悬浮球唤回 |
| 播放模式 | 单曲循环 / 顺序播放 / 随机播放 三态切换 |
| 推荐三栏目 | 今日推荐（7+3 反茧房）/ 歌手推荐 / 新歌推荐；不显示下载按钮，点播放时自动下载并播 |
| 曲库管理 | 行内删除（Spotify 收藏需二次确认、Apple Music 拒删）/ 在 Finder 显示 |
| 搜索 | 曲库页歌曲/歌手搜索（简繁归一+MusicBrainz 联网补全）；推荐页风格描述搜索（如「深夜爵士」，传统算法标签映射，零 LLM） |

## 三期新增（高颜值易操作）
| 模块 | 说明 |
|---|---|
| 推荐三栏并排 | 今日推荐/歌手推荐/新歌推荐三栏同时展示（各 20，列表式非 tab），每栏一键播放 |
| 喜欢才入库 | ♥ 喜欢标记；点喜欢才下载入库，点播放仅试听（缓存不入库）；取消喜欢不删文件 |
| 歌手页 | 歌手推荐 20 位，点击进独立歌手页：资料（简介/动态/逸闻，来源+日期）+ 歌曲列表 + 播放 + ♥ |
| 播放模式 | 单曲/顺序/随机三态常驻按钮 + 当前模式说明；迷你窗可切换 |
| 迷你播放窗 | 右下贴边不挡输入框；显示/隐藏幂等、无歌时禁用提示 |
| 核实防伪 | 下载/试听核实记录校验来源白名单 + musicbrainz 域名 + 本机留档比对，伪造拒绝 |

## 四期新增（视觉丰富度）
| 模块 | 说明 |
|---|---|
| 推荐封面图 | 今日/新歌推荐每行 38px 圆角封面（同曲库样式）；公开源 iTunes 搜索 API / 本地曲走曲库封面路由，无匹配时音符占位 |
| 歌手列表行 | 歌手栏列表形式、每位歌手一行：44px 圆形真实歌手/乐队照片（维基公开图）+ 名字 + 流派 + ›，整行可点进歌手页；无图图标占位，不用文字头像 |
| 歌手页视觉 | 132px 渐变横幅头图（`bannerUrl` ~1200px 适中尺寸，避免原图大图白屏）+ 96px 圆形大头像 + 资料（来源+日期）+ 带封面歌曲列表 |
| 图片兜底与缓存 | 全部图片 onError 兜底不裂图不破版；封面 URL 缓存 30 天、歌手图缓存本地（限流不缓存、确定性无图负缓存 3 天） |

## 五期新增（体验与统计）
| 模块 | 说明 |
|---|---|
| 曲库播放模式 | 工具栏单曲/顺序/随机三态段控件常驻 + 当前模式说明；「播放全部」跟随当前模式（随机态打乱队列并随机起播） |
| 统一搜索 | 删除歌曲/歌手类型下拉框，只保留分组下拉框；搜索同时命中歌名+歌手+专辑；联网补全 song+artist 并行合并去重，歌手项带 chip 可进歌手页 |
| 历史统计 | 新增 `GET /api/history/stats` 本地聚合：总播放/总时长/歌曲数/歌手数/跳过/平均完整度 + top 歌曲/top 歌手 + 近 7 天趋势；历史页六卡 + 纯 CSS 趋势柱 + Top 榜 |
| 历史视觉 | 日期分组行 + 40px 封面 + 完整度徽章（三档色）+ 跳过 chip + 时间；统计接口失败优雅降级不阻塞列表 |
| 布局紧凑 | 各页内容 max-width 居中（1120/1280/980）、间距收紧一档；窄屏 980/680/560 断点降级，推荐三栏塌单列不溢出 |

## 六期新增（迷你窗/冷启动/分发就绪）
| 模块 | 说明 |
|---|---|
| 迷你播放条 | ×=隐藏（无悬浮球）直到工具栏「显示迷你播放条」，播放不断；独立收起/展开（收起细条+1 行歌词、展开进度条+3 行歌词高亮）；整条可拖（把手 / 标题 / 歌词 / 空白处按下移动即拖，播放等控件按钮与滑块不参与；轻点标题仍是打开正在播放），位置持久化；进度可拖 seek |
| 播放模式 | 全端单个循环点击按钮（顺序→随机→单曲循环），图标+title 说明当前态 |
| 列表播放 | 任何列表（含历史）「播放该列表」；点任何单曲整列入队并立即切播 |
| 歌手统一 | 任何地方点歌手进同一歌手页；歌手名 hover pointer；六处真实头像（分组头/搜索chip/相似/正在播放/迷你/历史） |
| 冷启动 | 零历史出探索批（≥6 首逐首联网核实+中文说明）；空态引导「搜歌手/歌名试听」；二进制 PATH 自动探测+中文安装引导；Spotify 同步标可选 |
| 分发就绪 | 公开包名 dsh-music、MIT、engines.dsh、8 语 meta.detail、用户向 DETAIL+截图+README；打包守门+冷装冒烟脚本入回归 |

## 七期新增（悬浮标/欢迎页/社区设计）
| 模块 | 说明 |
|---|---|
| 悬浮标 | 迷你条可收起为可拖悬浮标（位置持久），点击恢复展开；×=隐藏直到工具栏「显示迷你播放条」；迷你条/悬浮标位于应用内全局顶层（fixed+body 级挂载），任何页面/面板/弹窗不遮挡；跨应用悬浮 web GUI 不可实现，已如实说明 |
| 统一试听 | 全部「下载并播放」统一为试听语义（试听不入库），喜欢才下载入库；8 语零「下载并播放」类文案 |
| 常听列表播放 | 常听歌曲「播放该列表」+行点击立即切播；不在库行置灰并提示 |
| 欢迎页 | 七期首启流程（已被十二期「设置页」取代：首启进设置页，顶部用插件真实 Logo） |
| taste 软偏置 | 偏好被推荐消费：探索批按偏好流派/语言软偏置，不锁死多样性 |
| 社区设计稿 | `docs/community-design.md`：分享卡片/分享码/GitHub Discussions 广场，opt-in、无后端、数据不出机（本期仅设计） |

## 八期新增（真新歌/全流派/喜欢与不喜欢/品牌 logo）
| 模块 | 说明 |
|---|---|
| 新歌真发行 | 新歌推荐只推真正新发行（180 天内、MusicBrainz 真实首发日期，区分专辑/单曲/EP），不再把「刚入库的歌」当新歌；来源拓宽到高频歌手→相似歌手→口味流派直查，过滤库内/近期已荐/不喜欢，按真实发行日降序 |
| 流派全覆盖 | 欢迎页流派 10→15（补 pop/rock/hip hop/punk/country），推荐池 `GENRE_POOLS` 同步补全（逐首 MusicBrainz 核实），taste 软偏置生效 |
| 我喜欢列表 | 曲库「曲库 / 我喜欢(N)」双 Tab，喜欢的歌独立成列，行点击立即切播，不在库行置灰 |
| 不喜欢 | 每首歌（曲库/推荐/新歌/歌手页）可「不喜欢」👎；与喜欢互斥（二值口味信号）；不喜欢不下载、不删文件；推荐避开不喜欢的歌与歌手 |
| 不喜欢进统计 | 不喜欢计入收听统计历史（独立口味事件，默认不污染播放画像）；历史页统计卡新增不喜欢计数 +「不喜欢的歌」列表（可取消不喜欢） |
| 品牌 logo | 用户提供的蓝肥鱼戴耳机图设为插件 logo（Plugin Manager 清单页 / 插件目录 / README）；日常界面落点：侧栏全局入口（18px，选中加圆角底色）、面板报头 wordmark（22px）、空曲库/空历史/推荐冷启动/现在播放空闲（44px）、迷你 FAB 无封面兜底（34px）；尺寸内联驱动，≥40px 才加投影，取不到图退回内嵌 FishLogo |
| 面板背景 | 默认整面板铺半透明蓝底（插件品牌蓝 #1a5bf6、与小鱼同色，26→12→8% 径向渐变，右下角最浓）+ 小蓝鱼水印（18% 透明度、锚右下角、随面板宽度 40cqw 缩放），迷你播放条同铺蓝底小鱼、悬浮球只上蓝底；设置页「面板背景」四套预设（小蓝鱼/晨雾/暖沙/唱片；点阵版「素净」0.8.4 已删）点选立即生效，设置页本身也铺当前背景（0.8.4 起与主面板同壳同 BgLayer）；晨雾=青/薄荷/晨曦橘三团雾带、暖沙=双沙丘+天光+全宽暖底、唱片=密纹+分隔纹+紫色标签芯，色彩浓度 40–60%、暗色按宿主 `body[data-ds-dark-theme]` 单独提档（0.8.4 重做，详见该节）；历史统计卡/常听卡/不喜欢卡只留描边不铺底（0.8.4），推荐卡/设置 provider 卡等其它大面 66% 半透明、sticky 表头磨砂，背景不被白卡割裂，单一 ui.bg + prefs 持久化保证面板/迷你条/悬浮球/设置页同步；背景层 pointer-events:none 不接事件，内容抬到其上 |

## 九期新增（卡片架/跨页同步/后台加载与双层缓存）
| 模块 | 说明 |
|---|---|
| 我喜欢卡片架 | 曲库页顶部横向封面卡片架展示「我喜欢」（≤12 张横滑 +「查看全部」进完整列表），取代常驻双 Tab；无喜欢时空态引导 |
| 跨页喜欢同步 | 任何页面（曲库/推荐/新歌/歌手页/搜索）点 ♥，回曲库卡片架即时同步并置顶新喜欢；取消喜欢同步移除 |
| 后台加载 | 离开加载中的歌手页加载在后台继续；完成后 toast 提示「歌手页已就绪」，点击 toast 直达该歌手页 |
| 双层缓存 | 歌手页等内容客户端会话缓存（同会话重开秒开、pending 去重、失败不缓存可重试）+ Host 持久缓存（歌手资料/维基兜底回写/相似/图 30 天、核验 30 天、确定性未命中负缓存 3 天，重复打开零重复网络拉取），重启后仍命中 |
| 歌手页文案 | 歌手页歌曲区标题「的歌曲」改为「歌曲」（8 语同步） |

## 十期新增（推荐按天固化/每栏重新推荐/播放转圈反馈）
| 模块 | 说明 |
|---|---|
| 推荐按天固化 | 三栏（今日/歌手/新歌）按本地自然日缓存：当天首次进推荐页生成一次，之后切换进来零重算秒开；跨天首次进入自动生成新批 |
| 每栏重新推荐 | 每栏标题行「重新推荐」按钮只重算本栏，其余两栏不受影响；重算期间该栏独立显示进度 |
| 播放转圈反馈 | 点行播放 ▶ 变转圈（试听准备中），就绪恢复播放态；「播放本栏」整栏转圈、逐首就绪逐首恢复；转圈期间防重复点击 |

## 十一期新增（网易云 / QQ 音乐喜欢列表导入）
| 模块 | 说明 |
|---|---|
| 网易云扫码登录 | 设置页的网易云卡片内本地生成二维码（自带零依赖 QR 编码器，SVG 渲染），手机 App 扫码确认即连上；登录态只存本机 `accounts.json`（权限 0600） |
| QQ 音乐扫码登录 | 走 QQ 音乐网页版同款链路（ptlogin 二维码 → 手机 QQ 扫一扫 → QQ Connect 授权换登录态），二维码图片由主机解成模块矩阵后同样以 SVG 渲染；微信登录的账号扫不了，行内可一键切回「粘贴 Cookie」三步 |
| 只读导入 | 「导入到「我喜欢」」把两平台喜欢列表与本地 ♥ 合并：新增 ♥ / 已有 ♥ / 本地 👎 跳过 / 云端已下架 / 云端已移除（仅提示）；行内显示来源小标（网易云 / QQ 音乐） |
| 增量 | 记住每个平台的歌曲 id，再次导入只处理差异；断开连接保留 ♥ 标记 |
| 主机开关 | `config.likedSync = false` 可整体关闭（默认开启但完全被动：不连接就不发任何请求） |

## 十二期新增（设置页统一入口）
| 模块 | 说明 |
|---|---|
| 设置页 | 面板右上角「设置」（齿轮）一个入口收齐三块：「喜欢列表同步」（网易云 / QQ 音乐 / Spotify 三行手风琴，行头直接写状态：等待扫码… / 已就绪 / 未安装…）、「推荐口味」（流派/语言多选）、「音乐库」（已有目录 / starter 曲库 / 自定义路径）；曲库工具栏不再散落「同步 Spotify」「导入喜欢列表」按钮，只在同步进行中显示一个回到设置的状态钮 |
| 分步引导 | 每个平台展开后是编号步骤（①②③ + 当前步高亮）：网易云 = ①手机扫码登录 → ②登录后自动导入；QQ 音乐 = ①手机 QQ 扫一扫 → ②登录后自动导入（微信登录的账号切到 Cookie 三步：①浏览器登录 y.qq.com（一键打开）→ ②「复制命令」后到 y.qq.com 的 Console 里粘贴回车 → ③粘贴到这里**自动连接并导入**）；Spotify = ①检测到 spotify-sync 命令行 → ②完成授权（只检查凭据文件是否存在，从不读取）→ ③同步收藏到本地曲库，缺哪步标红并给「重新检测」 |
| 导入结果 | 一行主结论「已导入 N 首到「我喜欢」：新增 a，之前已有 b」+ 紧跟一行下一步提示「导入只是标了 ♥、还没下载。下一步到「我喜欢」点「入库」…」+ 只有异常才出现的提示 chip（云端已移除 / 已下架 / 本地 👎 跳过）+「去「我喜欢」入库」；错误只显示在对应平台那一行 |
| 未入库的导入曲目 | 「我喜欢」页头（和曲库页的卡片架头部）显示「N 首还没入库」和「一键入库 N 首」批量按钮，行尾有「入库」按钮；**直接点这些歌也会先入库**：主机按「歌手 + 歌名（+ 时长 / 专辑 / ISRC）」到 MusicBrainz 做结构化匹配并偏向原版录音（十七期起，见下），只有已核实留档的录音才进下载队列；自动对不上但歌名接近的录音会弹候选让用户选；都没有才提示去曲库搜索——导入本身仍然只标 ♥ |
| 导入后的引导（新用户主线） | 没有本地音乐的用户配完网易云 / QQ 音乐后，曲库仍是空的（导入只标 ♥）——四处把下一步摆到正面：① 首启设置页导入完成后，页脚主按钮变成「完成，去入库」，starter 进度面板的出口变成「去「我喜欢」入库」，落点都是曲库页的「我喜欢」子页（页头就是「入库 N 首」）而不是空的通用曲库页；② 曲库为空且有未入库的喜欢时，空态改为「喜欢的歌已经带来，还没入库」+ 正文解释 ♥ 与入库的区别，主按钮直接「一键入库 N 首」（与页头同一条主机任务路径，见下文「一键入库」），次按钮「我喜欢」进列表逐首处理，保留「搜歌试听」；③ 曲库非空（starter / 已入库一部分）时空态不出现，改为卡片架头部显示「N 首还没入库」chip + 「一键入库 N 首」；④ 卡片架里未入库的卡片提示改为「还没入库 · 点击会先联网核实音源再下载，完成后播放」，鼠标不再是"禁用"样式（点击本来就有效） |
| 入库状态悬浮面板 | 任何来源（♥、导入曲目的「入库」/「一键入库 N 首」）的下载都显示在**右下角悬浮面板**（十三期起，见下）：有批次在跑时自动弹出，逐首显示排队中 / 入库中 / 已入库 / 已存在 / 失败（带原因），进度条 + 「已完成 / 总数」；可收起成一枚进度胶囊、可关闭；结束后列出汇总，已入库的歌可直接播放，一键「打开曲库」 |
| 一键入库 + 入库进度（十八期） | 「入库 N 首」改成**「一键入库 N 首」**：一次把全部未入库的歌交给主机的新「入库任务」`bundle/host/ingest.js`（`POST /dsh-music/api/liked/ingest`，body `{keys|all|front|limit}`），不再按 20 首截断、也不再在客户端逐首串行搜——主机串行核实音源（命中的缓存 / 7 天内的 none 不重查，其余走 MusicBrainz 浅层链，间隔 400ms），凑够 20 首就交给下载队列（点歌置顶的那首单独一批插队），运行中再点会**并入同一任务**。三种触发（一键入库 / 空态主按钮 / 点一首未入库的歌）都**立刻弹出右下角浮层**：多出一块「一键入库」区（role=status）——「核实音源 12/200 · 找到 10 · 未找到 2」进度 + 进度条 + 只列未解决的行（核实音源中… / 没找到可靠音源（有 N 个候选可选）/ 核实出错（原因悬停））+ 有待核实时可「停止」；点单首歌则先显示「核实音源中…」行，排进下载队列后这行消失、下载行接上。收起后的胶囊文案跟着任务走（「一键入库：核实 12/200」→「核实完成：找到 10，没找到 2，1 首出错」→「一键入库：没找到可靠音源」），任务结束保留结果直到用户关掉；页头 chip 与按钮同步转圈禁用。回归：`tests/ingest-test.mjs` 6 组、`client-render-smoke` 298/298 |
| 首启即设置 | 首次进入（曲库为空且未完成设置）自动打开设置页：顶部是插件真实 Logo（主机 `GET /dsh-music/icon.png` 提供包内 `icon.png`，取不到才退回内嵌图形）+ 欢迎语 + 三条要点；底部「先随便看看 / 完成」。「完成」= 原欢迎流程收尾：口味 + 曲库选择一起保存，选 starter 则就地显示下载进度再进推荐（导入过「我喜欢」且还有没入库的歌时，出口改到曲库页的「我喜欢」子页，见上行「导入后的引导」） |
| 老用户保存 | 老用户改完点「保存设置」只写口味/目录（0.8.5 起去掉按钮，改动自动落盘，见下文 0.8.5 节；主机对已就绪的 starter 不重复下载，failed/skipped 才会重试）；「我喜欢」页的入口直接滚到「喜欢列表同步」区块 |
| 原预览欢迎页 | 已移除（「预览欢迎页」按钮与 welcome 多步向导一并下线，`welcome` 相关 i18n 键同步清理） |

## 十三期新增（下载队列 + 迷你条/正在播放的喜欢按钮）
| 模块 | 说明 |
|---|---|
| 下载队列（置顶） | 主机下载改成真正的队列：有批次在跑时再点入库不再被 409 拒绝，而是**并进当前批次**——「我喜欢」里点一首还没入库的歌 → 立刻搜已核实的音源 → **插到待下载列表最前面**（当前这首下完就轮到它）；行尾「入库」同样置顶；「一键入库 N 首」交给主机入库任务（见上文「一键入库 + 入库进度」）。进度面板实时多出「排队中」的行；单次请求仍 ≤20 首、仍走 MusicBrainz 核实归档，与 spotify-sync 共用管线锁 |
| 入库状态悬浮面板 → 右下角 | 面板与胶囊改到**右下角**，和迷你播放条同一条右边线；迷你条在默认角落时自动叠在它上方（迷你条被拖走/隐藏/缩成悬浮标时就贴回角落）。逐首状态、进度条、播放、「打开曲库」不变 |
| 迷你条 ♥ / 👎 | 迷你播放条控制区（下一首之后）新增喜欢 / 不喜欢，与曲库行、正在播放页同一套语义（喜欢才入库、不喜欢从推荐剔除）；条宽 380 → 420 保证标题不被挤没 |
| 正在播放页 ♥ / 👎 | 歌手行下方一枚圆角「喜欢 / 不喜欢」药丸组，点红即喜欢（会在后台走核实入库） |
| 缩放位置同步 | 迷你条「缩小」后悬浮标落在**条子的右下角**（而不是跳回屏幕角落），点开也在原位展开；拖动后两套坐标各自记住，首尾衔接 |
| 点播修复 | 播放器处于「随机」模式时，点曲库 / 喜欢 / 队列 / 歌手页里的某一首会被随机起播成另一首——现在点哪首就从哪首开始，随机只作用于它后面的队列；「播放全部」仍按模式随机起播 |
| 后台找音源 → 入库图标亮起 | 导入完成后主机在**后台**逐首用 MusicBrainz 找已核实的音源（跟随全局限速，串行，不打扰前台），命中写回 `likes.json` 的 `source`；「我喜欢」里这些行的「入库」按钮换成实心圆**入库图标**（纯图标不带文字，与行尾其它图标同占 32px，时长 / ♥ / 👎 各列逐行垂直对齐）——点它、或直接点这首歌，不再当场搜索、直接置顶进下载队列；没找到的显示淡色虚线按钮（点了会再找一次，7 天内不重复扫）；已在曲库的行留同宽空位，列不跳动。页头有「查找音源 已处理/总数 · 已找到」进度 chip，列表每 5 s 自动刷新，按钮陆续亮起 |

## 十四期新增（视觉与体验整套焕新）
| 模块 | 说明 |
|---|---|
| 纵轴与字阶统一 | 全端 6 个页面统一共享纵轴（`1160px`）与三档清晰字阶（13–14 正文 / 12 辅助 / 11 徽标），消除重复曲库总数与空下拉框；「我喜欢」采用独立玫瑰色 `--dshm-love`，不再与报错红混用 |
| 正在播放页升级 | 宽屏双栏 + 封面低饱和环境漫反射微光；右栏升级为「歌词 / 接下来播放」全高切换（无歌词自动切队列），释放同步歌词阅读空间 |
| 迷你播放条减负 | 常驻控件精简为「上一首 / 播放 / 下一首 / ♥」+ `···` 溢出菜单（播放模式、收起、隐藏），标题区宽度翻倍；菜单智能向上弹出零裁切，悬浮标补全曲目提示 |
| 听歌历史页重构 | 重构为「浅底总览带（左主角数字 + 右 7 天趋势柱图）→ 等高双卡排行（补专辑封面 + 占比条）→ 账本式垂直列对齐时间线」三幕结构，修正计数单位为「次」 |
| 导航与快捷键 | 新增导航返回栈（歌手页/设置页动态显示「返回曲库/推荐/历史」）；补齐 `⌘/Ctrl+K` 搜歌、`Space` 播放/暂停、`←/→` ±5 秒快进、`Esc` 返回/清搜索；修复 `:focus-visible`、`prefers-reduced-motion` 与嵌套按钮无障碍问题 |
| 设置页与确认弹窗 | 首启页改左对齐杂志式报头；老用户进入设置默认收起三家平台卡片（按需展开扫码）；用自研 `ConfirmDialog` 取代原生 `window.confirm` |

## 十七期新增（「正宗」音源匹配：结构化查询 + 偏原版评分 + 候选拍板）

| 模块 | 说明 |
|---|---|
| 为什么之前总提示「没找到可靠的音源」 | 旧匹配把 `歌手 歌名` 当**自由文本**丢给 MusicBrainz 搜索（limit 8），返回的几乎全是翻唱（实测 `Bob Dylan Knockin' On Heaven's Door` 前 8 条 0 条是 Bob Dylan 本人的），客户端再按歌手一过滤就全军覆没；评分又在客户端（`bundle/client/index.js`）和主机（source-scan）各写一份，容易走样 |
| 结构化查询链（主机 `bundle/host/match.js`） | 按级下探、命中即停：`isrc:`（有码时优先）→ 每个歌手变体的 `artist:"A" AND recording:"T" AND dur:[±12s]` → 去时长的字段查询 → 去括号/feat 的干净歌名 → `artist + release:"专辑"` → （前台 deep 才走）全库 `recording:"T"` → `dismax` 自由文本兜底。Lucene 特殊字符转义，limit 8 → 25–50；未知歌手只按歌名查 |
| 偏原版评分 | 歌名一致 30 / 干净一致 24 / 包含 10；歌手覆盖不够只能当候选；标题带 live / demo / acoustic / instrumental / karaoke / cover / 翻唱 / 现场 等强标记 −15、remix / mono / version 等弱标记 −6；首发行属于 Live 发行或没有 Official 发行会扣分；时长与 Spotify 给的 `durationMs` 差 ≤2s +12（>20s −10）；专辑同名 +6；首次发行越早、发行版本越多越靠前 |
| 匹配收口主机端 | 新接口 `POST /dsh-music/api/library/match`（body `artist,title,album?,durationMs?,isrc?,key?,pick?,deep?`）返回 `{hit, candidates, level, query}`，hit 与候选都先 `archiveVerificationFile` 留档（否则下载路由的 `checkVerification` 会拒）；带 `key` 时把结果写回 likes 的 `source`（`level`、`candidates` 一并存，`SCAN_VERSION` 2 → 3 让旧的 found/none 全部按新规则重扫）。客户端删掉 `T2S_MATCH` / `normKey` / `pickMissingHit` 三百行评分代码，只剩「拿 hit → 入队」；后台扫描 source-scan 改调同一个 matcher（deep=false） |
| 候选拍板（客户端） | 自动没对上但 MusicBrainz 上有歌名接近的录音 → 弹窗列出候选：歌手 / 「歌手对不上（可能是翻唱）」/「现场版」/「非官方发行」标记、首次发行日期、时长、发行版本数、专辑，默认选第一行，`入库所选` 才会 `pick` 写回并置顶入队，`都不是，取消` 关闭；真的什么都没有才提示「没找到可靠的音源」 |
| 下载端选源（`media-core.js`） | `ytsearch5` → `ytsearch10`，不再只按时长差取第一个：排除标题带 cover / karaoke / remix / lyrics / instrumental / 翻唱 / 伴奏 / 纯音乐 等字样、目标歌名不带 live 时排除现场版；歌名命中 +10、频道含歌手 +6、官方 `Topic` 频道 +4、播放量 ≥10 万 +1，时长 ≤2s +12；全被排除才退回按时长最接近 |
| ISRC 读侧 | `likes.resolveInput` / `importItems` 接受可选 `isrc`（规整为大写 12 位）存入条目；条目有码时匹配链第一级就是 `isrc:`（MusicBrainz 的 isrc 索引已存在）。写侧在 spotify-sync：manifest 的新条目带 `isrc`，下次同步自动回填；`~/Music/spotify-liked/` 既有文件不动 |
| 回归测试 | 新增 `tests/match-test.mjs` 13 项（查询链 / 转义 / 多歌手 / 评分原版 > bootleg live > 标题带 live > 翻唱 / ISRC 优先 / 浅层 none → deep 命中 / pick 写回与 404 / 路由 400·405·Cache-Control / likes isrc / 从 spotify-liked manifest 读 isrc / YT 打分）；`source-scan-test` 重写 7 项（含后台扫描抗抖：MusicBrainz 偶发超时只把那一首排到队尾、连续 3 首不通才停摆并 2 分钟后自动重试）；`client-render-smoke` 262/262（新增候选弹窗：状态注入渲染、标记与元信息、确认 → `pick` → 下载 POST 带 `front:true`、none → 提示）；其余 `download-queue / icon-route / liked-sync / liked-sync-client` 全绿。真实 MusicBrainz 探针见 `docs/verification-v15.md` |

## 十九期新增（行级动态状态 · 单文件下载进度 · 推荐线评分统一 · 可停止）

| 模块 | 说明 |
|---|---|
| 为什么之前点了「入库」只在浮层里有反馈 | 行尾「入库」按钮只认后台扫描的三态（未扫 / 找到 / 没找到），点了之后这一行本身不变——核实、排队、下载、失败都只在右下角浮层里；而且后台音源扫描（`source-scan.js`）和「入库」已经统一走 `match.js` 的评分，**推荐线的核实**（`reco/verify.js`）却还是旧逻辑：任一歌手名互相包含 + 时长最接近，首条常是现场版或同名翻唱 |
| 行级动态状态（客户端 `buildAddStates`） | 「我喜欢」每行按 key 把三处状态连起来：当场核实行（客户端 matching）→ 一键入库任务（`ingest.items`）→ 下载队列（`download.items`，条目现在带 `key`）。同一枚按钮随阶段变化：**核实中**（转圈）→ **排队中 · 第 n 位**（角标，正在下载的那首算第 1 位）→ **搜索音源中 / 下载中 42% / 封装中**（进度环）→ **已入库**（✓，随后整行变成曲库行）；**失败**红描边、**时长不符**黄描边，悬停看原因、点了重试；自动没对上但有候选 → 虚线 + 角点「有 N 个候选，点击选择」。进行中禁点，连点不会重复核实或重复入队 |
| 单文件下载进度（主机） | `binaries.js` 的 `spawnOnce` 新增 `onLine` 按行回调 stdout/stderr；`media-core.processItem` 接 `hooks { onStage, onProgress }`：`searching` → `downloading`（yt-dlp 加 `--progress --newline`，解析 `[download] 42.3% of …`）→ `muxing`（ffmpeg 封装）；`download.js` 把 `stage` / `progress` 写回条目，`GET /dsh-music/api/download/status` 原样带回；`ingest.js` 交给下载队列的 hit 也附上 `key`。右下角浮层的下载行同样显示位次 / 搜索中 / 百分比 / 封装中 / 时长不符 |
| 推荐线评分统一（`reco/verify.js`） | `verify()` 改用 `match.js` 的 `toCandidate + rankCandidates`（歌名一致 + 歌手覆盖 + 偏原版录音室发行 + 时长佐证 + 翻唱 / 现场 / 伴奏扣分），查询词按 Lucene 短语转义（歌名带引号、括号不再 400）、limit 8 → 25；`matched.album` 取官方录音室发行。返回形状 `{artist, title, matched, releaseGroupIds, verification}`、缓存 / 负缓存逻辑都不变——只是「选哪条录音」和入库同一把尺子 |
| 可停止（误操作的回头路） | 「一键入库」一跑起来，页头那枚按钮自己变成红色「■ 停止入库」（曲库页头 / 我喜欢页头 / 空态主按钮三处都是），右下角浮层里核实阶段和下载阶段都能停；下载队列另给「■ 停止下载」。停止的语义：不再核实 + 作废核实过但没交付的 + **按 key 取消这一任务已交给下载但还没下完的歌**（`download.cancelKeys(keys)`；用户手动点的、已下载完的都不动），正在下载的那首 `killAll` 掉 yt-dlp 且**不重试、不封装**（`media-core.processItem` 的 `hooks.aborted()` 检查点：搜到源后 / 每次尝试前 / catch 内 / 产物确认后），条目按 `cancelled`「已停止」收尾而不是 fail；新路由 `POST /dsh-music/api/download/cancel {keys \| all}`。被停掉的行回到普通态可以再点 |
| 卡片架头部「我喜欢」「N 首」可点 | 非空曲库顶部的「我喜欢」标题和「N 首」计数本身就是按钮（`dshm-favs-jump`，保留原字体样式，hover 变品牌色），onClick 与「查看全部 ›」完全相同 → `setLibTab('likes')`；空态那枚头也同样可点 |
| 回归测试 | 新增 `tests/verify-rank-test.mjs`（stub 全局 fetch：1973 原版胜过排在最前的现场版与翻唱 / 短语转义 + limit 25 / 缓存复用 / 翻唱不算核实通过 / 负缓存 / 时长佐证 / 网络失败不落负缓存）；`download-queue-test` 补 key + stage + progress 回传 + 停止（按 key / all、kill 一次、cancelled 收尾、路由 400 / 405 / 200）；`ingest-test` 补交给下载队列的 hit 带 key + 停止时按 key 取消下载 / 作废 buffer / 计数一致；`client-render-smoke` 317/317，新增 16 项——下载中 42% 进度环 + 禁点 + 连点不发请求、搜索中、排价位次角标、核实中（任务 / 当场两种来源）、已入库 ✓、失败红描边 + 点击重试带 key、时长不符黄描边、浮层阶段文案、页头运行中变「停止入库」且点击调取消路由、浮层 pending=0 仍有停止、停止下载 → `cancel {all:true}`、cancelled 行「已停止」+ 汇总、停止后行回到普通态、过期任务排队态不算数 |

## 0.8.25 新增（汽水音乐「我喜欢的音乐」导入 · 汽水 App 扫码）

| 模块 | 说明 |
|---|---|
| 为什么做 | 喜欢列表只能从网易云 / QQ 音乐搬；用汽水音乐（抖音旗下）的人在上面点的 ♥ 没法带过来，只能重新搜重新点。 |
| 登录方式 | **汽水音乐 App 扫码**，登录链路是抖音 passport（`api.qishui.com/passport/web/get_qrcode/` → `check_qrconnect/`）。两件事必须做对，否则永远到不了「登录成功」：① passport 下发的二维码 **PNG 不能直接给手机扫**——解码出来是 `bff-pc.qishui.com/ucenter_web/app/sdk-next?…`，这个页面已 404（抖音 App 扫到只会打开「无法访问页面」）；二维码内容改成官方 PC 扫码路由 `https://bff-pc.qishui.com/light/invoke/scan_login?token=<passport token>&os=Windows&computer_name=…`，由 **汽水音乐 App**（首页右上 🔍 → 搜索页右上角取景框）识别成一次 PC 登录并弹确认；② token 进入 `scanned` 之后，passport 对**不带 `a_bogus` 签名**的 `check_qrconnect` 一律回 `error_code 7`「访问太频繁」——官方桌面端靠浏览器里的安全组件 `bdms.js 1.0.0.41` 给每个请求签名。所以主机的 `providers/qishui-signer.js`（零依赖）用本机 Chrome `--headless=new` 开一个隔离上下文，把 `https://api.qishui.com/__dsh_signer__` 就地应答成一页 HTML（origin 即 api.qishui.com），加载官方 CDN 的 `bdms.js` 并 `init({ aid: 386088, paths: ['/passport'] })`，再让页面用 XHR 发出我们拼好的 passport 请求（SDK 公共参数 + `msToken` + `account_sdk_source_info` + 设备身份 + `x-ss-stub`），校验最终 URL 里 `a_bogus` 44 字符且 `msToken` 一致；确认登录后从浏览器上下文读 `*.qishui.com` 的 cookie（含 HttpOnly 的 `sessionid`）。设备身份（`device_id` / `install_id` / `msToken`，不是账号凭据）落 `~/.dsh/dsh-music/qishui-device.json`（0600）。找不到 Chrome / Chromium / Edge 或 Node 无内置 WebSocket → 退回**未签名直连**（能出码，但扫码后可能被限流），二维码下方明示「装好 Chrome 后点重新生成」。二维码会话 6 分钟过期、90 秒没人轮询就关掉 Chrome；临时 profile 用完即删。 |
| 读什么 | 汽水的「我喜欢」= 自动歌单 **「我喜欢的音乐」**（点 ♥ 的歌都在里面；`collection/mixed` 对很多账号只回空信封）：先 `GET /luna/pc/me/playlist`（`cursor=''&count=100`）找 `title==='我喜欢的音乐'`（否则 `type===1` 且标题含「喜欢」），再 `GET /luna/pc/playlist/detail?playlist_id=&cursor=&count=100` 翻页（只取 `type==='track'`，拆 `entity.track_wrapper.track`，按 id 去重，上限 20 页）。账号没有这个歌单时才退回 `/luna/pc/me/collection/mixed` → `/luna/pc/user/collection/mixed?user_id=` → `/luna/me/collection/mixed`（`item_types=playable`）。汽水不提供收藏时间，`likedAt` 为 `null`（与 QQ 同）。 |
| 只读边界 | 主机只调 passport 登录、`/luna/pc/me`、我的歌单、歌单详情 / 收藏列表这些读接口；**不调用任何 `/collection/media`、歌单编辑等写接口**，不读 `track_player` 里的任何音频地址（音源仍只有 YT Music）。签名器只发 passport 的两个读接口。与网易云 / QQ 同一条导入链：`likes.importItems('qishui', tracks)` 合并进同一 ♥ 列表，行内来源小标「汽水音乐」，云端移除只提示不删。 |
| 平台核实 | `platform-verify.js` 新增汽水：MusicBrainz 没收录的汽水导入曲用公开的 `GET /luna/h5/seo_track?track_id=`（**不带登录态**）查歌名 / 歌手 / 专辑 / 时长，对得上就留档 `level: 'platform'`、链接 `https://www.qishui.com/track/{id}`；`media-core.js` 的 `TRUSTED_HOSTS` 加 `www.qishui.com`。顺序 netease → qq → qishui。 |
| 界面 | 「设置 → 喜欢列表同步」多一行「汽水音乐」（心形图标，QQ 音乐之后、Spotify 之前），展开就是二维码（本地按 url 画的 252px SVG，码在说明上方）+ 汽水 App 扫码指引 + 「登录后自动导入到「我喜欢」」；未签名通道时码下方多一行黄色提示。已登录显示昵称 / 已导入 N 首 / 「立即导入」「重新扫码登录」「断开连接」。`importBtnHint`、来源小标、`accounts.json` / `liked-sync.json` 的 `qishui` 键同步。主机是旧版（status 里没有 `qishui`）时行照样在，点了提示「汽水音乐导入需要更新主机插件」。 |
| 接口细节 | 路由：`POST /dsh-music/api/liked-sync/qishui/qr` → `{ key, url, png, signed, expiresIn, hint }`；`GET …/qishui/qr/poll?key=`（码语义与网易云同：801 等待 / 802 已扫待确认 / 803 成功 / 800 过期 / 804 失败）；`POST …/qishui/connect {cookie}`（已有登录态直接接入，主机用 `/luna/pc/me` 校验后保存；cookie 不回显）；`…/qishui/sync|refresh|disconnect` 同其他平台。PC 读接口公共参数与 libresoda 对齐：`aid=386088 app_name=luna_pc version_code=30030000 device_platform=windows …`，头 `User-Agent: LunaPC/3.3.0(359450208)` + `x-luna-*`；`status_code 1000016`「登录状态已失效」→ 401。 |
| 验证 | `qishui-provider-test` 16/16（含签名通道：请求经签名器、参数带 msToken / account_sdk_source_info / 设备身份、确认后 cookie 来自浏览器上下文、用完关闭；签名器打不开 → 直连 `signed:false` + warn；轮询中签名器断 → 804；空闲 90 秒由后台清扫关掉 Chrome、之后再轮询 → 800；dispose 关掉全部；歌单翻页 / 兜底 / 401）；`liked-sync-test` 33/33（路由 1+8+9，connect 校验，cookie 不出 host）；`platform-verify` 13/13；`liked-sync-client-test` 24/24；`client-render-smoke` 637/637（含未签名提示）。**真机（2026-12-07，用户本人账号）**：签名通道出码 → 汽水 App 扫码 → 21 次轮询 66 秒 `confirmed` → `/luna/pc/me` 200 → `POST qishui/sync` 660ms 导入「我喜欢的音乐」5 首（added 5 / existed 0）。未签名直连在同一账号复现了「scanned 后一直 error_code 7」。 |

## 0.8.24 修复（点歌后的行级状态 · 推荐行自己说「试听准备中」）

| 模块 | 说明 |
|---|---|
| 为什么做 | 在推荐页点一首还没缓存的歌，被点的那一行除了闪一下什么都没有：既不转圈也不变色，唯一的反馈在右下角「试听缓存」浮层里。网速慢时看起来像没点上。 |
| 根因 | `SongRow` 其实已经给封面加了 `dshm-playround-busy` 和一个 `span.dshm-spin`，但 `.dshm-spin` 只带 `animation`，没有尺寸 / 边框——「圆环」样式是一份按父元素白名单写的清单（`.dshm-playround` / `.dshm-col-refresh` / `.dshm-row-play` …），封面和浮层行都不在清单里，转圈是 0×0 的透明元素；busy 类的底色又被 40px 封面盖住。 |
| 行级状态 | 被点的行读 warm store 同一份数据（按 likeKey 对上浮层里的那一行）：**缓存中** → 品牌色 10% 浅底 + 封面压暗、16px 白色圆环居中转 + 理由行的位置换成「试听准备中…」（行里只有约 100px 宽，全句会被截；按钮 title / 无障碍名仍是「试听准备中，请稍候…」）；**整栏播放**里还没轮到的行同样转圈，文字是「排队中」；**失败** → 错误色 9% 浅底 + 封面 ⚠ + 「试听失败：主机原因」，浮层那行 12 秒后收走，行也跟着回常态，期间点一下 = 重试；就绪后行回到常态（首首就绪即开播，当前行照常高亮）。悬停时也保持状态底色。 |
| 不跳版 | 理由与状态文字叠在同一个 grid 格（`grid-area:1/1`），换成状态文字时理由只是 `visibility:hidden` 仍占着两行高度，行高不变、列表不跳；状态文字和理由一样最多两行（错误原因能读完）。没有理由的行（歌手页）状态文字就是单独一行。 |
| 无障碍 / 动效 | 封面按钮的 `aria-label` / `title` 跟着状态走（排队中 / 试听准备中 / 试听失败：原因），缓存中 `disabled` + `aria-busy`；转圈复用 `.dshm-spin`，已在 reduced-motion 清单里。点歌的轻闪在忙行上落到忙底色（` :where(.dshm-srow-busy).dshm-srow-flash` 换 keyframes），不会闪完透明再突然染色；`:where()` 让 reduced-motion 的 `animation:none` 继续生效。 |
| 顺带 | 右下角浮层里「试听缓存」行自己的转圈也补进圆环清单（此前只有一个灰点 + 文字）。 |
| 验证 | `client-render-smoke` 631/631（新增 10 项：空闲行无状态、整栏播放每行 busy + 排队中 / 准备中 + 理由隐藏、就绪后复原、单行点击即 busy、409 失败态文案 / ⚠ / 可重试、12 秒后复原、CSS token 与 grid 叠格、SongRow 接线、短句 / 两行上限 / 轻闪 keyframes）；真实 GUI 实测（截图 + DOM 量测）见 `docs/verification-row-state.md`。 |

## 0.8.23 新增（歌词反馈与修正 · 找到的歌词不对也能改）

| 模块 | 说明 |
|---|---|
| 为什么做 | 窦唯《Don't Break My Heart》被配上了一首同名英文歌（Yusei）的词：LRCLIB 按歌名搜到一首时长恰好只差 0.6 秒的「同名不同歌」，歌手对不上却仍被当成命中，而且直接短路了后面的网易云 / QQ（那边有歌手匹配的正确版本）。此前用户只能看着错的词没法改。 |
| 入口 | 三处轻量入口通向同一个修正弹窗：迷你条 ··· 菜单里的「歌词不对」、底部播放栏右侧的歌词修正图标按钮（👎 旁）、以及「正在播放」歌词页头常驻的「歌词不对？」文字按钮（不靠悬停才出现）；前两处点一下自动切到「正在播放」并直接弹出。唱片主题的歌词页头同样有；唱片主题的歌词区同样有；没歌词 / 纯音乐时「正在播放」右栏自动切到队列（既有设计不变），队列顶上多一条「暂时没有找到歌词 · 重新查找 / 手动贴歌词」；播放栏提示改为「…重新查找，或手动贴歌词」。 |
| 修正弹窗 | ① 哪里不对：歌手不对 / 时间轴对不上 / 歌词有错漏 / 不是纯音乐 / 缺翻译 / 其他（可多选一句备注）；② 换一版：列出 LRCLIB / 网易云 / QQ 搜到的所有候选，标出「歌手匹配」「带时间轴」「时长不符」「疑似同名不同歌」「当前」，点一版立刻替换；③ 或粘贴正确歌词：支持带时间轴的 LRC 或逐行文本；④ 这是纯音乐 / 恢复自动匹配；⑤ 只反馈，不改。 |
| 已修正标记 | 用户选的 / 贴的版本在页头显示「已修正」胶囊，不会被自动匹配覆盖（点「重新查找」也不会）；旁边「撤销」一键回到自动匹配。 |
| 匹配修复 | 歌手不匹配的 LRCLIB 搜索命中不再短路网易云 / QQ：三家都搜完，歌手匹配的优先；中文歌手对上纯英文歌手名时标「疑似同名不同歌」。上面那首现在直接命中 QQ 上窦唯的版本（56 行中文歌词）。0.8.22 留下的 LRCLIB 旧缓存（没有候选信息、可能就是这种错词）在升级后首次播放时按新管线重查一次（`attempts` 带 `cache:stale`），之后正常走缓存。 |
| 隐私 | 修正只保存在本机 `~/.dsh/dsh-music/cache/lyrics/`；每次反馈 / 修正追加一行到同目录 `feedback.jsonl`（曲目、原因、动作，不含路径），**不上传**，绝不动 `~/Music` 里的音频文件。 |
| 验证 | `lyrics-pipeline-test` 36/36（新增 24 项：候选合并排序、截图场景回归、pick / edit / reset / feedback、弱命中回退、歌手匹配直达、旧缓存迁移）、`client-render-smoke` 621/621（新增 70 项：五个路由、弹窗内容与动作、队列顶入口、文案成对、焦点不抢、迷你条 / 播放栏入口与愿望、紧凑头）；真实宿主接口全流程实测见 `docs/verification-lyrics-fix.md`。 |

## 0.8.22 新增 / 修复（歌词多渠道补全 · 找不到歌词有提示）

| 模块 | 说明 |
|---|---|
| 多渠道找词 | 管线改为：本地同名 `.lrc`（含 `Lyrics/` 子目录、UTF-16 / GB18030）→ 音频内嵌歌词标签 → LRCLIB（精确 + 搜索）→ 网易云音乐 → QQ 音乐 → 联网缓存 → `none`。网易云与 QQ 的搜索、取词都并行，单渠道 6.5s 超时、不拖住别的渠道；本地旧版 `none` 缓存（只有 LRCLIB 时代写下的）自动失效重查。 |
| 匹配质量 | 新增歌名 / 歌手 / 时长打分与版本扣分（现场、翻唱、DJ、伴奏、国语版等），并用内置繁简映射处理 `黃家駒`↔`黄家驹`、`我不難過`↔`我不难过` 这类标题；LRC 里的作词 / 作曲 / 平台标题行、括号主题曲说明会被清掉。 |
| 无歌词提示 | 根因是 `source:'none'` 的载荷 `data:null`，底部播放栏却用 `data` 判断 ready，导致「确实没歌词」永远落进空白分支。现在 `ready` 只看状态：底部栏显示「暂无歌词」或「纯音乐」胶囊 + 提示，加载失败显示「歌词加载失败」；迷你条、正在播放页同步兜底，「正在播放」里可点「重新查找」强制重跑全部渠道。 |
| 等待反馈 | 冷门歌首次查找要跨渠道，超过 1.5 秒仍在加载时，播放栏先显示「正在找歌词…」；1.5 秒内命中则不闪。 |
| 纯音乐 | LRCLIB 的 `instrumental`、内嵌 genre/comment、网易云 `nolyric` / `pureMusic`、QQ 的 `pure` 都会识别成 `source:'instrumental'`（不再误报成「没有歌词」）；纯音乐缓存 30 天，`none` 缓存 6 小时。 |
| 验证 | `client-render-smoke` 551/551、`lyrics-pipeline-test` 12/12（stub fetch：渠道回退、纯音乐、`none` 载荷 / 缓存 / `refresh=1`、繁简与匹配）；真实接口抽查：孙露《忘了你忘了我》与黄渤《我也曾经像你一样》由 QQ 补到 42 / 47 行，老狼·王婧《想把我唱给你听》由 LRCLIB 命中 48 行，Maksim《出埃及记》识别为纯音乐。 |

## 0.8.21 修复（♥/👎 与控制键不在同一水平线）

| 模块 | 说明 |
|---|---|
| 垂直对齐 | 0.8.20 把控制条整组居中后，♥/👎 那一组仍带着 `align-self:flex-start`：30px 的按钮贴着 46px 播放键所在的行的顶边，比其它键高出 8px。现在改成 `align-self:center`，整排按钮共用同一条水平中线（真 DOM 量：播放键 / 图标键 / 动作键的 `cy` 全部 139.16，差 0）。 |
| 验证 | `client-render-smoke` 550/550（控制条契约里加了「`align-self:center` 且不得出现 `flex-start`」两条断言）；CDP 量 380px 面板下各键 `getBoundingClientRect` 的垂直中心。 |

## 0.8.20 新增（两条轨道等长 · 控制条整组居中）

| 模块 | 说明 |
|---|---|
| seek 与音量两条轨道等长 | 正在播放页左栏原来 seek 行铺满、音量行被 `max-width:240px` 卡成一半长。现在两行共用同一组网格列：左列 40px（开始时间 / 音量图标）、中间 `minmax(40px,1fr)` 轨道、右列 40px（总时长 / 百分比），间距 10px；两条轨道的左右端点逐像素重合，时间与百分比各自两端对齐，窄面板下两行都铺满、不再被内容宽度缩回。 |
| 控制条整组居中 | 两条轨道之间那一行不再「随机贴左、♥/👎 贴右」：随机 / 上一首 / 播放 / 下一首 / ♥ / 👎 作为一个群组居中排在两条轨道的中线上，♥/👎 与下一首之间留 12px 呼吸；窄面板（≤760px）本来就居中，行为一致。 |
| 验证 | `client-render-smoke` 550/550（新增两条 CSS 契约：两行同列网格、控制条居中且不再有 `margin-left:auto`）；真 CSS + 真 DOM 在 380 / 422 / 500 / 700 / 760 / 900 / 1200 / 1445 八档宽度用 CDP 量 `getBoundingClientRect`，两条 `.dshm-slider-track` 的 x 与 width 全部一致；亮色、暗色、窄面板均渲染对照。 |

## 0.8.19 新增（前奏倒计时 · 无同步歌词兜底）

| 模块 | 说明 |
|---|---|
| 前奏不再空白 | 还没到第一句（前奏 / 长间奏）时，播放栏中央显示一枚「♪ 前奏 0:12」胶囊 + 首句预览（50% 透明度、超宽省略）。倒计时按播放位置每秒更新（`ceil(第一句时间 - 当前位置)`），第一句到点后胶囊重新挂载、三行歌词接上；暂停时节奏条冻结、数字停住；系统「减弱动态效果」时两个动画都关掉。只用本地歌词时间轴，不发请求。 |
| 没有同步歌词的兜底 | 整首没有歌词时中央给一枚胶囊：provider 明确说没有 →「♪ 纯音乐」，只有文本没有时间轴 →「♪ 暂无同步歌词」，右侧一行「点任意处进「正在播放」」。歌词还在加载 / 快照未知时保持空白，不把「还没加载」误报成「没有歌词」。 |
| 窄面板 | ≤560px 时同一条提示落在第二行歌词位（第一行仍是封面 + 歌名 / 歌手），悬停时第二行让给进度条，和前奏之外的行为一致。 |
| 验证 | `client-render-smoke` 548/548：倒计时 0:05 / 0:03 / 0:01、暂停冻结节奏条、纯音乐 / 暂无同步歌词两种胶囊、加载中不误报、胶囊与节奏条的 token / reduced-motion 契约；真 CSS 在 1445px 与 500px 渲染对照（前奏 / 有歌词 / 悬停 / 纯音乐 / 暂无同步歌词）。 |

## 0.8.18 新增（播放栏歌名 / 歌手常驻 · 点条面进「正在播放」）

| 模块 | 说明 |
|---|---|
| 播放栏常驻歌名 / 歌手 | 封面右侧两行（歌名 13px / 600，歌手 12px）在任何状态下都常驻：有当前歌词行、还没到第一句、整首没有同步歌词都一样。中央只放歌词，没有可显示的行时留白（不再用「歌名 · 歌手」顶上，避免与左侧重复）；悬停只把控制层淡入，文字不再进退。旧实现「没有同步歌词时藏起左侧两行、悬停才出现」正是用户反馈的「歌名和歌手只有悬停才出现」，已移除。 |
| 窄面板重排 | ≤560px：第一行封面 + 歌名 / 歌手，第二行整条宽的三行歌词（上一句 / 当前句 / 下一句）；悬停时第二行让给进度条，文字不动。 |
| 点条面进「正在播放」 | 播放栏条面上没绑功能的区域——封面、间距、时间文字、未知歌手 / 报错占位、隐藏态控件让出的空白——轻点即进「正在播放」；按钮 / 滑块 / 链接各自处理、不冒泡到这里；拖选文字后松手不算点击。 |
| 迷你条轻点 / 拖动 | 跨页迷你条同样：轻点标题区、把手或空白打开「正在播放」，按住拖动仍移动位置（指针捕获改挂在整条盒子上，快速一甩也不丢拖动）；把手支持 Enter / 空格打开、方向键微调；浏览器手势取消不算点击。光标改 pointer、拖动中 grabbing，提示文案改为「点击打开正在播放 · 拖动调整位置」。 |
| 验证 | `client-render-smoke` 541/541，新增条面死区点击、选择文本不触发、迷你条轻点 / 键盘 / 取消、播放栏文字常驻与窄条重排等断言；`packaging-check` / `import-smoke` / `cold-install-smoke` 全过，见 `docs/publishing.md` §29。 |

## 0.8.17 新增（喜欢 / 不喜欢边界修复 · 推荐点歌行动效 · 迷你条开关看得见状态）

| 模块 | 说明 |
|---|---|
| 喜欢 / 不喜欢 | `bundle/host/likes.js` 两处修复：`set({liked:false})` 的响应 `disliked` 改为如实回报（原固定 `false`，取消 ♥ 后若歌仍在 👎 名单会误报）；`setDislike({disliked:true})` 只在首次标记时记 `dislike` 口味事件（原对已标不喜欢的歌重复记）。客户端 `likeKey()` 补首尾空格裁剪与主机对齐（原界面查不到带空格曲目的 ♥ 状态）；`createLikesService.load()` 加 `loadSeq`，慢返回的旧列表响应不再覆盖刚写入的乐观状态（原偶发同时显示已喜欢又已不喜欢）。 |
| 状态机测试 | 新增 `scripts/like-dislike-matrix-test.mjs`：7 种初始状态（从未标记 / 已 ♥ / 已 👎 / 取消过喜欢在名单 / 👎 掉已 ♥ 的歌 / 手改文件同时 ♥ 与 👎 / 手改文件 ♥ 却还在名单）× 4 种操作 × 4 种曲目（曲库按 id / 按歌手歌名含大小写与空格变体 / 非曲库无核实 / 非曲库有核实触发下载）共 136 项，逐项比对响应字段、`likes.json` v2、`tasteOf`、三张列表、`statusOf`、事件种类与计数、音频文件 size / mtime 不变、下载次数；参数校验（404 无效 id / 404 曲目不存在 / 400 缺歌手或歌名）与 HTTP 路由方法。 |
| 推荐点歌行动效 | `SongRow` 的封面 ▶ 与标题区点击先 `flashRow(e)`：找最近 `.dshm-srow / .dshm-row`，加 `dshm-srow-flash`（1.1s：品牌色 26% 底 + scale .985→1，`color-mix` 走主题 token），`animationend` 收尾 + 1.6s 兜底、可重放；`reducedMotion()` 时不加类。工具栏提示 / 封面转圈等原反馈全部保留；行内 ♥ 按钮补 `stopPropagation`。 |
| 迷你条开关 | 新 `MiniToggle` 组件（播放栏 `dshm-playbar-toggle`）：开启 = `IconMini`，关闭 = 新画的 `IconMiniOff`（虚线小窗 + 斜杠），开启态 `.dshm-minitoggle-on` 品牌色底；`aria-label` 「迷你条：已开启 / 已关闭」、title 与点击后的 toast 明说「离开音乐面板后显示 / 不再悬浮」；toast 带 `at` 时间戳，面板挂载时超过 10 秒的旧 toast 直接清掉。 |
| 验证 | `client-render-smoke` 453 → 519（新增 ♥/👎 服务状态机 12 组、各入口按钮态、stale 响应竞争、flash 行为、开关方向 / toast / 图标切换）；`like-dislike-matrix-test` 136/136；变异复核：去掉任一修复对应用例必挂。既有 host 套件全绿，见 `docs/publishing.md` §28。 |

## 0.8.16 新增（Apple Music「喜爱的歌曲」+ 个人歌单同步：macOS 零操作 / 网页书签一步到位 · 试听缓存进度进浮层 · 三项同步缺陷修复）

| 模块 | 说明 |
|---|---|
| Apple Music 来源 | 「设置 → 喜欢列表同步」第四行。**零成本、不申请开发者账号、不收集 Apple ID、不读浏览器凭据、不碰 DRM**。组合适配器按平台自动择优：**Music.app**（仅 macOS，默认且零操作：系统 AppleScript 读 ♥ 曲目与歌单顺序，启动即同步、之后每 6 小时）、**网页书签**（Windows / Linux 主路径——在已登录的 music.apple.com 页面点一下书签，脚本用页面自带的 `MusicKit` 对象和页面自己的登录态读「喜爱的歌曲」与歌单，现改为下载文件由本机自动导入，见上）、**privacy.apple.com 文件导入**（全平台兜底：模糊表头解析 `Apple Music Likes and Dislikes.csv` / 本插件导出 json；只有播放历史的导出会被明确拒绝）。 |
| 收藏识别 | 不靠语言：网页用 Apple 自打的 `favorited` 标签，Music.app 用曲目 `favorited` 属性，再辅以 20 多种语言的「喜爱的歌曲」歌单名；收藏但未加资料库的歌也抓得到（读的是收藏列表本身）。 |
| 去重与差分 | 同曲按「歌手 + 歌名」归一化去重，ISRC / catalog id / 链接另存；重复同步零重复。**不完整快照不删歌**；只有完整快照才处理「取消收藏」，且只解除 Apple 来源关系——其他平台（网易云 / QQ / Spotify）或手动 ♥ 的条目一律保留，纯 Apple 导入的条目收起且不进「已取消」名单；网络异常 / 登录失效只记错误、不动数据。`likes.js` 新增 `removeSource(source, keys, createdKeys)`，`importItems` 对已存在条目回填 ISRC。 |
| 歌单 | 保留来源 id、顺序号、描述、是否收藏歌单；快照存 `~/.dsh/dsh-music/apple-music/playlists.json`，同步结果里报新增 / 更新 / 移除；不完整时保留旧快照。 |
| 与播放解耦 | Apple Music 曲目在插件内不能完整播放（DRM、无 token）；收藏只标 ♥，想听走既有「入库」音源核实流程。 |
| 安全 | 网页脚本不读 cookie / `media-user-token` / developer token（测试里有静态断言）；只下载带本机导出令牌的文件，本机只自动导入令牌一致的文件；后端校验 `Origin` 白名单（`https://music.apple.com`），拒绝时不回 `Access-Control-Allow-Origin`；一次性会话码 30 分钟过期；ingest 体上限 48 MB。 |
| 验证（Apple Music 单元） | 新增 `tests/apple-sync-test.mjs` 50 项：文件解析 / AppleScript 输出解析 / 书签脚本在 vm 沙箱里真跑（假 MusicKit：tags 识别、去重、isrc 补齐、未登录、无会话、本机不通下载）/ 同步编排（重复零新增、取消只解绑、不完整不删、跨平台保留、万首 ≤3s、20 万首 413）/ HTTP 路由（CORS、Origin 白名单、端到端 session→ingest→done）/ 客户端服务与渲染（真实 client 在沙箱跑）；既有 11 个测试脚本无回归。本机 macOS 真实 Music.app 只读实测通过；**订阅账号的真实收藏列表与 Windows / Linux 实机未验证**（见 `docs/apple-music/compatibility.md`）。 |
| 文档 | `docs/apple-music/`：`research.md`（技术调研报告）、`decision.md`（候选方案对比与决策依据）、`user-guide.md`、`security-and-limitations.md`、`test-report.md`、`compatibility.md`。 |
| 根因修复：网页书签「连不上 dsh-music（Failed to fetch）」 | 不是本机没开，是 music.apple.com 的内容安全策略（`connect-src` 只放行 `*.apple.com`）把页面脚本发往 `127.0.0.1` 的请求整个拦掉，Chrome / Safari / Firefox 一视同仁；只有顶层导航和下载不受限。所以**长期书签不再尝试直连本机**：点一下 → 下载带本机导出令牌的 `apple-music-日期.dsh-music.json` → dsh-music 监视下载目录（默认 `~/Downloads`）自动导入并把文件挪进 `~/.dsh/dsh-music/apple-music/imports/`。书签不含端口 / 会话，DSH 重启不用重拖。只自动导入令牌与本机一致的文件；`config.appleWatchDownloads=false` 关闭，`config.appleDownloadsDir` 改目录。一次性脚本（「生成脚本」）保留旧的直连回传路径。 |
| macOS 零操作自动同步 | DSH 启动后 15 s 内若从未同步 / 已到期就自动读一次 Music.app；Music 没开或失败则每 10 分钟补试直到成功；成功后按「上次成功 + 6 h」定时，重启不清零（`autoSyncHours=0` 关闭）。面板默认落在「Music.app」页签（其它平台默认「网页书签」）。 |
| 面板 | 书签模式下面板每 4 s 看一眼主机状态（打开后 3 分钟内），自动同步 / 自动导入的结果直接显示；第二步提示按是否开启监视给出「点完就结束」或「请手动导入」。 |
| 缺陷修复（发布前已修） | 开发期版本任何干净数据目录首次同步必 500 ENOENT（`storage.writeJson` 不建父目录）；不完整快照覆盖掉已知 id（CSV 导入后旧收藏变孤儿）；请求体超限 413 从未真正送达客户端（连接先被销毁）。详见 `docs/apple-music/deep-verification-2026-12-03.md`。 |
| 测试（真实 fs / HTTP 回归） | 新增 `tests/apple-sync-realfs-test.mjs`（真实 fs / HTTP / 书签脚本真实执行 / 1 万首规模 / 下载目录监视 / 启动自动同步）59 项；原 50 项、渲染冒烟 453 项、包装 16 项全部通过。 |
| 试听缓存进度 | 推荐页 / 歌手页 / 搜索点一首不在本地曲库的歌，以前只有封面按钮转圈 + 工具栏一行小字；现在同一件事也在右下角那块「入库队列」浮层里占一行（它本来就是"现在正在发生什么"的地方）：浮层自动弹出，行状态 排队中 → 试听加载中（转圈）→ 已就绪（绿点，点行即重播缓存流）/ 试听失败（红点 + 主机原因，如管线锁被占）。浮层里只有试听行时标题改成「试听缓存」、底部注明「试听缓存不入库，点 ♥ 才会下载」，不冒充入库队列，也没有停止 / 打开曲库按钮；与入库批次同屏时保留「入库队列」标题、试听块自带小节头。就绪 / 失败的行留 12 秒再收走（与单首核实行同节奏）；留档期内再点同一首，原行翻回加载中。整栏预热（点列头 ▶）时每首一行。实现：warm service 的 store 多一张 `rows`（`rowStatus` / `rowDone`），`DownloadFloat` 通过 `hooks.warm` 读它；搜索页与歌手页的点歌改为与推荐页同一套 `playSong(…, warm)` 路径。主机不改：preview 状态接口仍只有 downloading / ready / fail，所以行里没有百分比——要加需让 `host/preview.js` 把 `processItem` 的 hooks 透出来，留作下一步。 |
| 验证（试听缓存进度） | `client-render-smoke` 420 → 435，新增 15 项：点歌即出加载行、浮层自开 + 「试听缓存」标题 / 不入库底注 / 无停止与打开曲库按钮、role=status + 转圈 + 「试听加载中」、单行时计数文案、胶囊文案与 aria-label、就绪 → 可点播按钮（id `preview:<key>`）且全程无入库 / 下载请求、失败行带原因、运行中再点 busy 不加行、与下载同屏时保留「入库队列」标题 + 小节头、12s 自收、空行不渲染、zh / en 文案、搜索 / 歌手页走 warm 路径。 |

## 0.8.15 新增（播放栏歌词三行显示 · 细进度线）

| 模块 | 说明 |
|---|---|
| 播放栏歌词 | 音乐面板底部播放栏（`PlayBar`）常态从单行歌词改成三行：中央当前句 16px 加粗，左右分别是上一句 / 下一句（12px、60% 透明度、各自朝中央对齐、超宽省略），整排仍可点进「正在播放」。自然换句时整排左移一档、当前句淡入、离场句左移淡出（0.18s；`prefers-reduced-motion` 下不动画），跳播（`seekVersion` 变化）直接换内容、不做换句动画。没有同步歌词或前奏阶段中央仍退回「歌名 · 歌手」。底缘新增 2px 细进度线（品牌色 62% 不透明度，宽度 = 播放进度），悬停出控制层时随歌词一起让位。左区封面常驻、歌名在歌词态隐藏、控制层出现时歌名 / 歌手淡入；≤560px 时歌词层从封面右侧（44px）起排。控制层改为 `display:contents` 参与同一网格、不再叠在歌词上；`:has()` 同时识别悬停、键盘焦点与进度条拖动，焦点落在歌词按钮时优先保持歌词。 |
| 验证（播放栏） | `client-render-smoke` 420/420：三行歌词文本（上一句 / 当前句 / 下一句）、无歌词回退、自然换句动画标记、`seekVersion` 只在跳播时自增、细进度线宽度、窄容器歌词起点、控制层网格与 `:has()` 选择器、字串 zh / en 与主题色检查。 |

## 0.8.14 新增（面板底部播放栏）+ 修复（「正在播放」空白 · 面板错误兜底 · 曲库 / 喜欢两行合一）

| 模块 | 说明 |
|---|---|
| 面板底部播放栏 | 音乐面板底部常驻一条 docked 播放栏（`PlayBar`，`<footer class="dshm-playbar" role="region" aria-label="播放栏">`），分两层：**常态只显示一行当前歌词**（居中 15px；没有同步歌词或还没到第一句时退回「歌名 · 歌手」；点它进「正在播放」），**光标移入 / 键盘聚焦时浮出完整控制层**——与迷你条同一套元素：封面 + 歌名 / 歌手（点歌名进「正在播放」、点歌手进歌手页；歌手位出错时直接显示错误文本）、⏮ ⏯ ⏭、带两枚时间标签的进度条、♥、👎、播放模式、迷你条开关（右端四个按钮直接平铺，不再套 ··· 菜单；开关图标是画中画式的 `IconMini`）——此时歌词退成背景（14% 透明度 + 轻微模糊，不可点）；光标移出即回到只有歌词。触屏（`hover:none`）常显控制层。显示条件是**有已加载曲目**（暂停也在），首播前不渲染，不随播放状态闪进闪出；面板挂载时 `ui.panelActive=true`，跨页迷你条读到即让位（渲染 null 并 `publishRect(null)`，入库悬浮窗不再给一个不存在的条让位），离开面板自动回来、不改 prefs；设置页也铺这条栏（面板内一律由它控制）。**报头「迷你条」开关搬进这条栏**（报头不再放它），提示改为「悬浮迷你条：离开音乐面板后显示；面板内由底部播放栏控制」。栏上不放拖动 / 收起 / 隐藏——那些仍属于悬浮条。窄容器（≤760px）收掉时间标签、≤560px 进度条换到第二行（栏高 60→84px）；磨砂底与 sticky 表头同款、颜色全走 token、入场 0.22s 并在 reduced-motion 下降级 |
| 验证（播放栏） | `client-render-smoke` +24 例（414/414）：面板子节点顺序 bg→header→body→bar、栏内容七件套、暂停仍在 / 无曲目不渲染、出错时歌手位 role=alert / 无歌手名静态占位、设置页有栏、**歌词层**（当前行文本 / 无歌词与 trackId 不匹配时回退「歌名 · 歌手」/ 子节点顺序 lyric→ui）、**迷你条开关在栏内且报头无开关**、**右端平铺 ♥ / 👎 / 模式 / 开关且无 ··· 菜单**（源码级直连 `cycleMode` + `setDislike`、`IconMini` 两条 rect）、`panelActive` 时迷你条渲染 null 且 `miniRect` 归 null、收起的悬浮标也让位、字串 zh / en 齐全、CSS 无硬编码色。真实 GUI 实测（含悬停层 / 歌词实时跟播 / 深色 / 窄宽截图）见 `docs/verification-v17.md` |
| 根因 | 0.8.13 首页「▶ 播放」= `player.playAll(likedPlayable)`，把「我喜欢」曲目送进播放器；这类曲目的 `source` 不是来源字符串，而是后台音源扫描记录对象 `{ status, checkedAt, query, level, hit, candidates, v }`（`host/match.js` / `source-scan.js` / `ingest.js` 写入）。`bundle/client/index.js` 的 `sourceLabel()` 原样 `return source \|\| ''`，「正在播放」页把它塞进 `<span class="dshm-source-chip">`，React 抛 #31「Objects are not valid as a React child (found: object with keys {status, checkedAt, query, level, hit, candidates, v})」。DSH 壳层 `SlotErrorBoundary` 把 main 入口渲染成空 `<div data-slot-error="main">` 并 `abdicate`——之后点侧栏永远空白、无法进入，只剩独立的迷你播放条入口还活着 |
| 修复 | `sourceLabel()` 改成全函数：对象 → `t('sourceSpotify')`，非字符串 → `''`；新增 `nowSourceLabel(track, t)` 把来源与导入来源（网易云 / QQ 音乐）串成「Spotify 收藏 · QQ 音乐」；愿望单来源小标同样只接受字符串 |
| 兜底 | 面板 main 入口改注册 `PanelRoot` = `PanelErrorBoundary`（出错页换成可读错误卡 + 「回到曲库」，不再连累整个入口）+ `ViewReporter`（页签切换上报一行）；`window.error` / `unhandledrejection` / 含 stack 的 `console.error`（含壳层的 `slot entry crashed`）一并 POST 到主机新路由 `POST /dsh-music/api/client-report`，追加到 `<dataDir>/client-report.log`（JSONL，> 512 KB 清空）。壳层不会把 slot 崩溃落盘，以前这类错误只能开 DevTools 才看得见 |
| 自检 | `<dataDir>/SELF_CHECK_NOW` 标志文件 + `GET /dsh-music/api/debug/self-check`（一次性消费）：重载后挑一首 `source` 为扫描记录对象的收藏曲目，以 `playTracks(..., { autoplay: false })` 静默加载（不调用音频播放），自动切到「正在播放」并选中面板，结果写日志。用于回归这条路径 |
| 曲库 / 喜欢两行合一 | 曲库工具栏与「我喜欢」页头原是两套 markup + 两套 CSS（`.dshm-toolbar` / `.dshm-likes-bar`），主按钮一个在中段、一个在右缘，搜索一个描边一个幽灵，走带 ⏮⏭ 只在喜欢页有。现在合成一个共享组件 `ListBar`（`.dshm-listbar`）：`[身份 leading] [搜索（占满中间，两页都是幽灵样式）] [工具 tools] [计数] [前置 before] [▶ 播放] [模式] [同步中]`——搜索 `flex:1` 吃掉中间，主动作簇永远贴右缘，两页的播放键落在同一位置（残余差 = 曲库页多出的分组下拉宽度）。两页只差插槽：喜欢页给 `leading`（返回 + 标题 + 首数）与 `before`（入库 N 首），曲库页给 `tools`（分组下拉）；`ListBar` 自身不认识 `libTab`，原来工具栏里的 `libTab === 'likes'` 死分支一并删掉。页头不再放上一首 / 下一首（迷你条常驻已有走带；Apple Music / Spotify 的列表头也不放）：`skipInList`、`queueMostlyList`、`usePlayer(s => s.queue)` 选择器与 `.dshm-likes-transport` 样式全部移除。`.dshm-toolbar` CSS 保留（推荐风格页 / 歌手页仍在用） |
| 验证 | 真实 React 18.3.1 + jsdom + 真实主机数据：修复前 bundle 点首页「播放」再开「正在播放」→ 稳定复现 #31（队列 376 首里 337 首 `source` 是对象），壳层复刻边界兜出空 div；修复后同一路径正常渲染，小标「Spotify 收藏 · QQ 音乐」；模拟错误边界：出错页换成错误卡、`[data-slot-error]` 不出现、「回到曲库」可恢复。真实 GUI 内通过 `client-report.log` 抓到同签名的 #31（component stack：`span ← NowPlayingView`）确认根因 |

## 0.8.13 新增（「我喜欢」单行页头 · 首页播放直达；随包推出 0.8.11 冷启动兜底 / 0.8.12 内置 spotify-sync）

| 模块 | 说明 |
|---|---|
| 「我喜欢」页头收成一行 | 原来固定两行（返回 / 标题 / 一键入库黑胶囊 / 同步设置一行，搜索 / 播放我喜欢黑胶囊 / 播放模式又一行）收成一行到底：返回、标题与首数、搜索（占满中间，窄屏也不折行）、「入库 N 首」、「▶ 播放」、播放模式、同步设置。只留「播放」一枚实心按钮；「一键入库 N 首」改名「入库 N 首」并改成无边框的次要按钮（完整说明留在悬停与读屏），入库跑起来它仍变成红色「■ 停止入库 · 已处理/总数」，后台找音源时只在首数旁挂一枚旋转小图标（进度在 tooltip）。「N 首还没入库」胶囊不再单独占位 |
| 首页播放直达 | 曲库页「我喜欢」卡片架头部的那枚「一键入库」黑胶囊换成实心「▶ 播放」：点一下 = 播放整个喜欢列表并直接跳到「我喜欢」页（没有可播的歌时置灰）。入库入口收进「我喜欢」页头与空态主按钮（`ingestCta` 两处共用）；曲库页工具栏不受影响 |
| 0.8.12 · 仓库自带 spotify-sync | `bundle/spotify-sync/sync.py`（与技能版同一套锁 / 清单 / 命名 / 退出码，路径与工具改为环境变量 + 配置 + PATH + 常见目录查找）和 `auth.py`（Authorization Code + PKCE，只申请读喜欢歌单权限）。设置页 Spotify 检测顺序：`config.syncCommand` → PATH + 常见 bin 目录 → 技能脚本 → 内置脚本（内置脚本会跑一次 `--check` 列出缺的 `python3` / `yt-dlp` / `ffmpeg`）；没找到时带回实际搜过的目录，给针对性安装指引；新增「完成 Spotify 授权」按钮，token 写进 `~/.config/spotify-sync/refresh_token`，插件主机从不读取 |
| 0.8.12 · 入库管线不再"卡住不说话" | 取锁本身出错（`~/.config/spotify-sync` 不存在时的 ENOENT）时每首标失败并写明原因，不再无声悬成「排队」；运行中并入时按 key 去重（重复点入库不再把同一首塞进去几十次）；插件重载 / 停用打断批次时没下完的 key 落盘到 `ingest-resume.json`，下次启动交给入库任务自动续跑；YouTube 首轮全是歌词 / 翻唱就补搜「歌名 歌手 topic / audio」，第一名视频下不动换下一名够格的候选；`yt-dlp` / `ffmpeg` 也会到 `~/.local/bin`、`/opt/homebrew/bin` 等目录找（DSH 桌面进程的 PATH 往往只有 `/usr/bin:/bin`） |
| 0.8.12 · 平台核实层 | MusicBrainz 没收录的网易云 / QQ 导入曲，改到自己平台的歌曲页核实留档（`host/platform-verify.js`，公开接口、不带登录态）；后台扫描与一键入库共用，音频仍只从 YouTube 取 |
| 0.8.11 · 冷启动三栏有内容 | 第一次进插件、还没有任何历史和曲库时：歌手栏按热门流派（设置页选了口味则排前）到 MusicBrainz 取 20 位歌手，新歌栏按同一组流派取近 180 天首发并默认补 6 首网易云新歌榜中文曲，换一批不重复，理由里标明「冷启动探索」；空栏不再被当成「今天已生成」而整天不刷新（空栏 10 分钟后可重试）。另修：从未装过 spotify-sync 的机器试听 / 下载报 `ENOENT … spotify-sync/sync.lock`（锁会先建目录），试听失败提示不再重复「试听失败：试听失败：」 |
| 回归测试 | 新增 `tests/platform-verify.test.mjs` 12 项、`tests/bundled-spotify-sync.test.mjs` 6 项、`tests/cold-start-sections.test.mjs` 6 项、`tests/lock-and-sync-discovery.test.mjs` 7 项、`tests/media-core-search.test.mjs` 4 项、`tests/download-resilience.test.mjs` 4 项、`tests/binary-resolver.test.mjs` 3 项、`tests/download-service-client-test.mjs`；`client-render-smoke` 升到 321 项（单行页头结构 / CSS 不折行 / 首页「播放」= playAll + 跳页 / 入库跑起来首页不换按钮 / 扫描只挂小图标）；`scripts/v6b4-test.mjs` 契约更新为「PATH 清空 + 无内置脚本 / python 候选 → 不可用」，内置脚本路径单独断言；`packaging-check` 新增 2 项：内置 `spotify-sync/sync.py + auth.py` 必须在包内、包内不得有 `__pycache__` / `.pyc`（0.8.13 发布前发现 `files` 白名单漏了 `spotify-sync/`，装到用户机器上会退回"未检测到"） |

## 0.8.10 修复（音源匹配：旧「未找到」自动重扫 / 浅层全空再走 deep / 中文歌名容差 / 括号别名歌手）

- 本版随包一并发布上文**十九期**（入库行级动态状态 / 单文件下载进度 / 推荐线评分统一 / 可停止 / 卡片架头部可点）。
- **旧版本的「未找到」被当成近期查过**：「一键入库」与后台扫描对 `status: none` 的条目只看 7 天 TTL、不看匹配规则版本（`found` 那条路早就看了 `prev.v === SCAN_VERSION`），于是旧规则（v1/v2 全库文本检索）留下的几百条 none 在规则升到 v3 后一次都没被重查——一键入库几秒跑完、整批「未找到」。现在负缓存同样只认当前版本，旧版本的自动重查。
- **一键入库 / 后台扫描从不走 deep 级**：两处都 `deep:false`，只查 `artist:` 字段链；平台上合署「A / B」而 MusicBrainz 只署其中一人的录音，字段查询永远是 0，其实全库歌名 / 自由文本一查就有。新增 `deepOnMiss`：浅层连歌名对得上的候选都没有时再走 deep 两级；浅层已有候选（只是歌手对不上）的不多花请求。判断只在到达链尾时做一次。
- **中文歌名前后缀容差**：歌名门原本对中英文都套 0.8 长度比，「序幕：xxx」(9) vs 「xxx」(7) 直接丢弃——哪怕 MB 唯一命中就是正确录音、歌手简繁也对得上。现在含 CJK 的歌名互相包含且长度差 ≤3 字即视为同一首（拉丁歌名仍按 0.8）。
- **括号别名歌手**：「艺名(本名)」没有分隔符，整串当一个歌手，字段查询和本地比对都对不上 MB 的署名。现在括号里是 CJK 时拆成 [外, 内, 整串] 三个歌手，并各自生成字段查询。
- **`cleanTitle` 把 with 当成 feat 截掉**：「Dancing With Your Ghost」变「Dancing」，fields-clean / recording-clean 两级在找另一首歌。现在只截 feat / ft / featuring。
- `SCAN_VERSION` 3 → 4，旧的 found / none 结果自动重扫。回归测试：`match-test` 13 → 15（文本工具 / 查询链 / CJK 前后缀容差 / deepOnMiss 四组重写或新增）、`source-scan-test` 7 → 8（旧版本 none 不 force 也重查）、`ingest-test` 首组重写（六种缓存状态：当前版本 none 不重查、旧版本 none / 无版本 none / 旧版本 found 都重查，且每次 match 都带 `deepOnMiss`）。对真实 MusicBrainz 复跑：此前 none 的预告片音乐合署、港片配乐、多歌手合唱等 6 首全部命中并入库。
- 已知限制：歌手在 MB 上改名 / 署名漂移（如录音署旧艺名、实体叫新名且无别名）仍需按 MBID 解析歌手，本版未做；不在 MusicBrainz 上的录音（部分影视配乐、预告片厂牌、致敬乐队）仍显示未找到。

## 0.8.9 修复（迷你条 ··· 菜单被歌词透穿 / 点不到）

- 迷你播放条拖到**屏幕上半部**时，`···` 菜单改为向下展开、正好压在条自己的歌词 / 进度条上：此前当前歌词行会「透」过菜单显示（截图里菜单上那行加粗的字就是迷你条自己的歌词，不是宿主内容），「随机播放」「收起」两项点不到（点击落到条的拖动区，只有落在歌词行下方的「隐藏」偶尔能点）。条在下半部时菜单向上展开、飞出条外，所以一直正常。
- 原因是层叠上下文：`.dshm-mini-inner`（`position:relative; z-index:1`）形成独立层叠上下文，菜单的 `z-index:1200` 被关在里面只对内部有效；而 `.dshm-mini-seek` / `.dshm-mini-lyrics` 是同一层级、DOM 更靠后的兄弟（同为 `z-index:1` → 后者画在上面）。修法一行：把 `.dshm-mini-inner` 抬到兄弟之上（`z-index:3`），菜单的 1200 就能真正盖住进度条和歌词。
- 回归测试：`client-render-smoke` 301/301，新增两项——条在上半部（`top < 180`）时菜单带 `dshm-mini-menu-down`、下半部不带；`.dshm-mini-inner` 最终 `z-index` 高于兄弟层且低于菜单。去掉修复规则后第二项必挂。

## 0.8.8 新增（新歌栏加满 / 华语补位 / 三栏收口 / 一键入库）

- 本版随包一并发布上文**十七期**（「正宗」音源匹配 + 候选拍板）与**十八期**（「我喜欢」一键入库任务 + 入库进度浮层），以及下方的新歌栏 / 华语补位 / 收口区 / 二维码修复。
- 新歌推荐改为**以口味流派为主来源**：标签 = 设置页口味 ∪ 常听歌手标签 ∪ 曲库高频歌手的 MusicBrainz 标签（最多 8 个；actor / seen live 这类噪音标签丢弃，rock / pop 这类宽泛标签排后），每个标签按「首发日期在近 180 天」直查近期发行，每标签最多 6 张、每张最多 6 首，跨标签按 release-group 去重；仍不足 20 首时再把窗口放宽到近 365 天，只补 180–365 天的发行；曲库里的高频歌手（种子之外最多 4 位）也作为补充来源各取最近 2 张；「相似歌手」（多为乐队成员、发行稀少）降到最后。同一曲库实测：候选 4–5 首 → 22 首，成栏 20 首。
- 新歌候选改为**按构造核实**：候选自带 MusicBrainz recording MBID，核实记录直接落盘（URL 指向该 recording 页），不再逐首文本检索——20 首核实从约 20 次限速请求降到 0 次；旧缓存里没有 MBID 的候选仍走文本检索，下载侧留档比对不受影响。
- 来源发现有 **60 秒预算**：MusicBrainz 全局限速 ≥1.05 秒/请求，超预算即用已收集的候选出批，其余下次续取（缓存 7 天）。首次生成约 1 分钟，之后秒出。
- 新歌栏**华语补位**（0.8.8）：MusicBrainz 对华语新发行几乎没有收录（tag chinese / mandopop / cantonese 近 180 天各 0 张），曲库偏中文时新歌栏会清一色英文。现在两条路补：① 口味含中文 / 粤语，或曲库里 ≥30% 是中文歌手时，曲库里的中文歌手排到前面、逐批查谁近一年有新发行（按歌手缓存 7 天，每批最多新查 16 位，几批后查完全库）——实测多年没新发行的老歌手不再占名额，今年发过新专辑的中文歌手能进来；② 接入网易云公开「新歌榜」（无需登录，`config.recoCharts=false` 可关），只取中文歌手、近一年内发行、每张专辑最多 2 首、排除曲库 / 今日 / 近期已推 / 不喜欢，按曲库中文占比补位（口味明确要中文时至少 6 首、封顶 10 首），与 MB 两路合并按发行日降序取 20。榜单曲核实走新加的 `verifyPlatform`（歌曲页即凭证，source=netease），下载侧信任表同步放行 netease 官网域名并做留档比对。
- 三栏底部**收口区**：列表短时把剩余空间填成一枚徽章 + 「近期新发行 · 核实到 N 首」+ 一行说明 + 「换一批新歌」按钮；列表刚好满或超出时缩成一行「—— 共 N 首 · 已到底 ——」落在滚动内容末尾（不多占一像素，刚好满的栏不会被顶出滚动条）；空栏同样结构（「这一栏暂时没有内容」+ 该栏按钮）。满 / 短 / 空三态同一套视觉语言，不再依赖数据凑巧等于 20。
- 修复：设置页「喜欢列表同步」的扫码二维码在白底框里偏向右下、贴着圆角（`QrSvg` 的 viewBox 已从 −4 起算静区，模块又加了 4 格偏移 → 左上留 8 格、右下 0 格）。现在模块放在 0..n，四边静区各 4 格，二维码在框内居中；网易云和 QQ 共用同一组件，一处修两处好。
- 回归测试：`reco-test` 222/222（新增 T1–T4 共 17 条：标签整形、按构造核实落盘与缓存、候选带 MBID 走构造核实 / 无 MBID 退回文本核实、假 MusicBrainz 下的来源顺序与去重 / 专辑上限 / 365 天兜底 / 预算为零零请求；新增 U1–U4 共 26 条：verifyPlatform 落盘 / 与 MB 记录共存 / 同链接复用 / 非法输入、下载侧信任表放行 netease 与留档比对、新歌栏两路合并的目标数 / 排除规则 / 曲库歌手优先保留、曲库歌手新发行缓存分批查询），`tests/new-releases-refresh.test.mjs` 7/7（新增：发现调用收到曲库补充歌手与口味流派并集），客户端 `client-render-smoke` 299/299（新增：二维码模块在白底框内 0..n−1 居中）。

## 0.8.7 修复（新歌推荐刷新）

- 如果刷新找不到已核实的新歌，保留当天上一批中仍符合条件的推荐，不会用空列表覆盖。已标记不喜欢、已入库或近期播放过的曲目不会因此回来，也不会沿用昨天的结果。找到可用的新批时照常替换。
- 新增 6 个 HTTP 路由回归测试，覆盖空批、筛选、部分或完整更新及跨天。

## 0.8.6 新增（新歌推荐重推换批 / 试听播放体验）
| 模块 | 说明 |
|---|---|
| 新歌推荐「重新推荐一批」真正换批 | 修复新歌栏右上角的 ⟳ 点了没反应（今日栏 / 歌手栏一直正常）。根因：新歌候选生成完全确定性——固定取前 3 个种子歌手 × 最近 2 张发行、前 3 个口味流派 × 检索结果前 3 张专辑，MusicBrainz 结果又缓存 7 天；而重推的排除集只有今日栏 + 常听，**不含当前正在展示的新歌批**，于是每次都返回字节级相同的列表（实测 11ms、JSON 一致）。现在：三处取样窗口按游标轮换（种子歌手轮换 + 发行张数 2→最多 8、关系歌手起点错开、每个流派的专辑窗口每次错开 3 张），排除集加上当前展示批 + 最近 60 首新歌（`state.recentNew`，`cursors.new` 落盘）；候选不足 12 首时逐级放宽——先忘更早批次、再允许与当前批重合，宁重不空；跨天首次打开同样避开昨日那批。近期发行检索改为缓存完整过滤列表（≤25 张，cache key 升 `rgsearch-v2-`，旧的只存 6 张的缓存自然失效）。注意换出来的新批次要逐首过 MusicBrainz 核实（限速约 1 次/秒），前几次重推约 35–50 秒、按钮有转圈与横幅提示，缓存填满后变快 |
| 试听播放体验 | 推荐列表里点**当前正在播放**的那一行 = 暂停 / 继续（之前会从头重播）；点列表里还没缓存的歌直接走单曲试听（就绪后替换当前曲目），不再先把列表里的本地曲播起来；另一首试听正在准备时再点，提示「正在准备其他试听，请稍候…」而不是静默忽略；整栏播放时本地曲先起播、远程曲就绪后接进队列 |
| 三栏刷新互不干扰 | 三栏 ⟳ 各自独立记忙闲，重推一栏不再把另外两栏的转圈一起清掉；「生成推荐」成功后同步更新三栏视图里的今日栏并清掉其缓存标记；队列自动续播只对曲库曲目走宿主 `playbackNext`，试听队列由客户端自己接续；同步到宿主的曲目 / 队列仍只含曲库曲目 |
| 歌手卡流派标签 | 从 MusicBrainz 歌手标签取 `genreHint` 时跳过「seen live / grammy / award / born in」等噪音标签（取首个 ≤24 字符的非噪音标签） |
| 回归测试 | `reco-test` 178/178：新增 S1–S8（确定性候选池下连续重推三批零重合、池耗尽仍换批、状态落盘、跨天续推）与 F5–F7（近期发行检索完整缓存），把旧版 `index.js` 换回去 S2/S3/S4/S5/S8 必挂；其余门禁见 `docs/publishing.md` §18 |

## 0.8.5 新增（设置页改版）
| 模块 | 说明 |
|---|---|
| 老用户设置页改两列清单 | 原来四个区块各带图标芯片 + 副标题、三张平台卡 + 两张曲库卡叠在白底上、底部再压一条「返回 / 保存设置」页脚——同一页 5 种容器、2 套选中色。现在左侧 132px 只放区块名，右侧放控件，区块之间一条发丝线；三张平台卡并成一个容器按行分隔；页面高度 1316 → 830px（872 宽，−37%）；顶栏粘顶，返回箭头 + 「设置」+ 保存状态 |
| 自动保存，去掉「保存设置」 | 口味标签 400ms 防抖落盘、曲库单选点一下就存、目录输入失焦 / 回车时存；保存中再改动只记一笔、上一笔完成后补发，离开页面时冲掉未落盘的那笔；顶栏右侧「已保存」显示 2.4 秒，失败变同位置 `role=alert` 红字（滚到哪都看得见）。主机对已就绪的 starter 不重复下载 |
| 音乐库改一行单选 | 「本地曲库 / 默认曲库」两个标签 + 目录输入 + 一句提示（留空则沿用已扫描的曲库），不再用两张说明卡；首启向导仍保留两张卡 |
| 选中态统一成一套 | 口味标签选中从实心反白改为 9% 品牌色底 + 55% 描边；背景格子选中从插件蓝 `--dshm-brand` 改为宿主 `brand-primary`，并加右上角对勾角标（不只靠颜色）；格子放大到 96×58 |
| 对比度修复 | 「已就绪」2.20→5.82:1、「已保存」2.20→5.72:1、账号名 3.34→5.80:1、输入框占位符 3.34→5.80:1，右上角 3.29:1 的目录提示删除；状态绿用 `color-mix(state-success 55%, label-primary)` 生成，亮暗主题都过线 |
| 其它 | 平台行 hover 在亮色主题下原来不可见（`bg-layer-2` 与卡片同为白色），改用 `interactive-bg-hover`；首启向导去掉四个图标芯片、副标题不再悬挂缩进，其余布局不变；窄于 560px 两列折成一列 |

## 0.8.4 新增（背景预设重做 / 设置页即时背景 / 历史页透明卡片）
| 模块 | 说明 |
|---|---|
| 三套背景预设重做 + 删除点阵 | 小蓝鱼保持不变；晨雾 / 暖沙 / 唱片全部重画，色彩浓度从 6–20% 提到 40–60%、色块从「藏在角外」改成铺进画面，亮暗主题下一眼可辨：**晨雾**=三团横向雾带（左上青 / 右中薄荷 / 底部晨曦橘）、**暖沙**=右下亮沙丘 + 左下暗沙丘 + 顶部一线天光 + 全宽暖底、**唱片**=右下角为轴心的 12px 密纹 + 每 52px 一道分隔纹 + 紫色标签芯；暗色（宿主 `body[data-ds-dark-theme]`）每套单独再提一档，避免深底吸色；迷你条 / 悬浮球 / 预览小图同一套 CSS 按容器等比缩放。原「素净」点阵预设整套删除（CSS / 预设项 / 文案键），此前存过该值的用户自动回落到小蓝鱼，预设变为四套 |
| 设置页即时显示背景 | 设置页改为渲染在 `.dshm-panel` 壳内并挂同一个 `BgLayer`（和主面板共用 `ui.bg` 单一来源），点选预设立刻在本页生效、不用回主面板看；之前设置页直接 `return SettingsView`，既没有面板壳也没有背景层，一直是空白底 |
| 历史页透明卡片 | 历史统计卡 / 常听歌曲 / 常听歌手 / 不喜欢卡全部去掉底色只留描边，背景整片透出；sticky 日期分组头从 82% 降到 46% + 12px 磨砂（滚动时行不会透进文字）；推荐卡 / 歌手卡 / 设置 provider 卡等其它大面仍保持 66% 半透明 |

## 0.8.2 新增（面板背景预设 / 历史实时刷新 / 播放体验修复）
| 模块 | 说明 |
|---|---|
| 面板背景预设 | 整面板默认铺半透明品牌蓝底 + 小蓝鱼水印，设置页五套预设（小蓝鱼/素净/晨雾/暖沙/唱片）点选立即生效，迷你条与悬浮球同步；大面卡片改半透明让背景贯通整页（详见八期表「品牌 logo / 面板背景」条） |
| 历史实时刷新 | 播放事件（自然播完 / 手动切歌）落库即刷新历史页统计卡、排行榜与时间线，**不用切页**；驻留历史页每 15 秒自动刷新兜底；不喜欢 / 取消不喜欢也同步进统计；数据无变化不触发重渲染 |
| 歌词跳转修复（桌面端） | 修复桌面应用里点歌词行 / 拖进度条「跳一下又弹回原位」：音频原经桌面壳协议代理转发，响应被剥掉 Content-Length，媒体管线无法按字节区间 seek；现音频直连宿主本机 HTTP 源（该路由无需鉴权），歌词跳转与进度拖动即时生效；web 版行为不变 |
| 历史页滚动修复 | 历史页改为自滚动容器：长历史不再被裁掉、可正常滚动，日期分组标签正确吸顶 |
| 入库图标对齐 | 「我喜欢」行「入库」按钮改纯图标实心圆（32px，与行尾时长 / ♥ / 👎 各列逐行垂直对齐），已在曲库的行留同宽空位、列不跳动（详见十三期表） |

## 安装
插件以 bundle 形式安装在 desktop profile，**只用 `plugin_manager install_bundle`**（不手写 profile 配置）：
```
plugin_manager install_bundle  target=@vicyangorg/dsh-music@0.8.25
# 或 GitHub Release 附件：target=https://github.com/vicyangworld/dsh-music/releases/download/v0.8.25/vicyangorg-dsh-music-0.8.25.tgz
# 或本地源码：target=<项目>/bundle
```
以返回 `application: applied` 为准。安装后刷新现有 GUI 页面，左侧栏出现「音乐」面板。

## 使用
1. 点左侧栏「音乐」打开面板，曲库自动扫描。
2. 点曲目播放；正在播放页可看同步歌词、点歌手名打开歌手卡片。
3. 「推荐」页点「生成推荐」→ 得到 7 相近 + 3 探索，逐首可「试听」（不入库）；点 ♥ 喜欢才下载入库。
4. 入库（下载）进度看右下角的悬浮面板（有迷你播放条时自动叠在它上方）：有批次在跑时自动弹出，逐首状态 + 进度条；结束后汇总，可直接播放已入库的歌或「打开曲库」。完成后自动入库可播放。点「我喜欢」里还没入库的歌会**插到队列最前面**，其它来源排在其后。
5. 右上角「设置」（首次进入自动打开）：「喜欢列表同步」里 **网易云音乐**用手机扫码、**QQ 音乐**用手机 QQ 扫一扫（微信登录的账号改用行内的 Cookie 三步），登录成功即自动导入到「我喜欢」（之后可随时再导入）；**Spotify** 按页面上的 ①装 CLI ②授权 ③同步 三步走。导入的歌只打 ♥（页头会写「N 首还没入库」），想听直接点歌（**置顶**到入库队列）或点行尾「入库」/「一键入库 N 首」（主机入库任务，进度在右下角浮层）走核实下载，入库后即可播放；同一页还能改推荐口味（流派/语言）与音乐库目录。
6. 「历史」页查看收听记录。

## 数据位置（全部本地，无上传/无遥测）
| 路径 | 内容 |
|---|---|
| `~/Music/dsh-music/` | 喜欢入库的歌曲（本插件写入） |
| `~/Music/dsh-music/starter/` | 设置页可选的 starter 曲库（公有领域，署名见 `~/.dsh/dsh-music/starter.json`） |
| `~/Music/spotify-liked/` | Spotify 收藏（仅 spotify-sync CLI 写入，本插件不改） |
| `~/.dsh/dsh-music/history.jsonl` | 收听历史 |
| `~/.dsh/dsh-music/cache/` | 歌词/歌手/推荐发现/核实/封面与歌手图缓存 |
| `~/.dsh/dsh-music/reco-history.json` | 推荐批次留档 |
| `~/.dsh/dsh-music/likes.json` | ♥ / 👎 列表（含网易云 / QQ 音乐 / 汽水音乐导入来源 id） |
| `~/.dsh/dsh-music/accounts.json` | 网易云 / QQ 音乐 / 汽水音乐登录态（Cookie），**权限 0600**，仅在你主动连接时写入 |
| `~/.dsh/dsh-music/qishui-device.json` | 汽水 passport 的设备身份（device_id / install_id / msToken，不是账号凭据），**权限 0600**，首次扫码时生成 |
| `~/.dsh/dsh-music/liked-sync.json` | 三平台喜欢列表的导入状态（已知 id、上次结果） |

## 卸载
```
plugin_manager remove_bundle  target=@vicyangorg/dsh-music
```
如需清理数据，手动删除上表所列目录（`~/Music/dsh-music/`、`~/.dsh/dsh-music/`）；`~/Music/spotify-liked/` 是否保留由您决定。

## 已知限制
- 音源上限 YT Music ~128k AAC；个别曲目源头无封面或时长与 MusicBrainz 目标略有出入（软警告，仍可播放）。
- 推荐为传统算法 + MusicBrainz 发现，探索多样性依赖曲库与历史规模；不依赖任何 LLM。
- Spotify 取消收藏不触发本地删除，是否删本地文件由您决定。
- 歌词候选来自 LRCLIB / 网易云 / QQ 的公开接口，候选列表偶尔会搜不全；「换一版」没取到词时主机会直接提示，换一个或粘贴即可。修正只在本机，换电脑不会跟着走。
- 网易云 / QQ 音乐 / 汽水音乐喜欢列表导入走的是三家**未公开的 Web 接口**，可能随版本变动或风控失效；登录态会过期（重新扫码即可），Cookie 只存本机。导入**只读**：不会把本地 ♥ 推到云端，也不会从 QQ / 网易云 / 汽水取音频（音源仍只有 YT Music）。汽水扫码走抖音 passport：二维码内容是官方 PC 扫码路由（passport 自带的图指向已 404 的页面），必须用**汽水音乐 App**（不是抖音）扫；扫码后的轮询要带官方安全组件的签名，所以需要本机有 Chrome / Chromium / Edge（没有就退未签名通道，扫后可能一直「等待扫码」）。同一台机器反复取码可能被临时限流（等一会儿点「重新生成」）；汽水不提供收藏时间，导入的行按平台返回顺序记。

## 红线（设计约束）
不并发下载管线；绝不查看/移动/删除 `~/.config/spotify-sync/refresh_token`；推荐候选先联网核实再下载；推荐下载只写 `~/Music/dsh-music/`；歌手内容注明来源与日期；历史/缓存仅存本地。