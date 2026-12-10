# 从 dsh-music-panel 借什么：高价值点与体验提升清单

> 对照对象：[Aliboder/dsh-music-panel](https://github.com/Aliboder/dsh-music-panel)（本地克隆 `dsh-music-panel/`，停在 `7a3d579a`，v0.50.8 之后 7 个提交）。
> 上游 `main` 已经到 **0.50.9**（本地克隆之后又 9 个提交，以修复为主）；本文用 `git show origin/main:…` 读了其中三条体验修复（`5f2c805e`、`031cc541`、`be12fed2`），没有改动本地克隆。
> 本项目：`@vicyangorg/dsh-music` 0.8.28（`2c1b988` 之后）。
> 成文：2026-12-10。深度分析见仓库根的 `dsh-music-panel-分析报告.md`；逐条落地的流水账见 `docs/borrow-from-panel.md`。
> **增补（同日）**：按点名加了三条——§3.16 在线歌直接播、不下载；§3.17 各平台收藏的歌单；§3.7 改写成「对话输入框里的播放控制按钮」。

---

## 0. 一页结论

下面 23 条按「建议动手的先后」排。成本：**S** = 一个模块、几百行内、一次存档点；**M** = 跨主机和客户端、要配测试和文档；**L** = 动音频或渲染架构、要分几期。

| # | 候选 | 类型 | 价值 | 成本 | 一句话 |
|---|---|---|---|---|---|
| 1 | 一键验证 + AGENTS.md（§4.3） | 工程 | 高 | S | 测试入口散在二十几个脚本里，先收成一个命令，后面每一批都省事 |
| 2 | 在线歌直接播、不下载（§3.16）✅ | 体验 | 高 | M | 「我喜欢」页点 ▶ 其实是入库下载；取流只对带网易云 / QQ / 汽水 id 的歌生效 |
| 3 | 对话输入框里的播放控制按钮（§3.7）✅ | 体验 | 高 | S–M | 聊天时不打开面板也能上一首 / 播放暂停 / 下一首；设置里可开 |
| 4 | 播放失败策略（§3.1）✅ | 体验 | 高 | S | 一首放不出来就停住，而且在线歌的报错说成「文件可能已移动」 |
| 5 | 重启续播（§3.2）✅ | 体验 | 高 | S–M | 重开 DSH 队列和位置全没了 |
| 6 | 模型点歌工具（§3.5）✅ | DSH 原生 | 高 | M | 在对话里说「放一首晴天」，现在模型只能教你去看面板 |
| 7 | 队列三件套（§3.4）✅ | 体验 | 中高 | S–M | 下一首播放 / 移到末尾 / 从队列移除 |
| 8 | 各平台收藏的歌单（§3.17）✅ | 体验 | 中高 | M–L | 网易云 / QQ / 汽水里自建和收藏的歌单，现在只读到「我喜欢的音乐」一张 |
| 9 | 落盘加 .bak（§4.1）✅ | 工程 | 中高 | S | 喜欢、歌单、账号这些用户数据只靠 tmp + rename |
| 10 | 睡眠定时器（§3.3）✅ | 体验 | 中 | S | 15 / 30 / 60 分钟、播完这首停 |
| 11 | 文件夹变化自动重扫（§3.11）✅ | 体验 | 中 | S–M | 自己往曲库文件夹拷歌，不用再手点「重新扫描」 |
| 12 | 清空数据一张地图（§4.2） | 工程 | 中 | M | 应用内没有清空入口，数据位置散在 README |
| 13 | 整首预量 + 读 ReplayGain 标签（§3.8）✅ | 听感 | 中 | M | 头一遍听也能抬：带标签的按标签、没标签的本地歌面板空闲时在后台整首量一遍（存档点 `d1d3449`） |
| 14 | 均衡器（§3.10）✅ | 听感 | 中 | M | 十段 + 六套预设 + 自己拧；抬多少先让多少余量，不削波（`905cea4`） |
| 15 | 无缝接播 / 交叉淡入（§3.9） | 听感 | 中 | M–L | `ended` 之后才装下一首，曲间有空档 |
| 16 | 拼音搜索（§3.12） | 体验 | 中 | M | 打 `zjl` 找不到周杰伦 |
| 17 | 封面取色（§3.13） | 体验 | 中低 | S–M | 「正在播放」配色跟着封面走 |
| 18 | 有新版本提示（§3.14） | 体验 | 中低 | S | 现在靠用户自己去看目录 |
| 19 | 诊断环境自检（§4.4） | 工程 | 中 | S–M | 模型读日志就能判断「是不是环境问题」 |
| 20 | 起真插件的集成测试（§4.5） | 工程 | 中 | M | 入口只被 import 过，没被真正 apply 过 |
| 21 | 输入框上方歌词条（§3.7 的可选项）✅ | 体验 | 中低 | M | 跟着播放控制按钮做；占输入框空间，默认不开（存档点 `0ff8e3b`） |
| 22 | 说话 / 朗读时压低音量（§3.6）✅ | 生态 | 看调用方 | S–M | 路由名、窗口 API、参数形状都和 panel 一致；接口和实现一起做了，默认 30% / 300 毫秒 / 60 秒自动回来 |
| 23 | 逐字歌词（§3.15） | 体验 | 中 | M / L | AMLL 的逐字数据已经接进来，现在只用到行级 |

---

## 1. 先说清楚三件事

### 1.1 两个项目不是一类东西

| | dsh-music（本项目） | dsh-music-panel |
|---|---|---|
| 定位 | 本地曲库 + 反茧房推荐 + 喜欢才入库 | 在线多平台播放器（网易云 / QQ / 酷狗 / 波点 / 汽水 / Navidrome） |
| 在线平台 | 只读导入（喜欢列表、取流、歌词） | 搜索、歌单、收藏、点赞、评论全写 |
| 体量 | 主机 69 个模块，客户端一个 866 KB 的文件（12,815 行） | 35 万行，一半是上游 Folia 的镜像 |
| 依赖 | 0 个运行时依赖 | `pinyin-pro`、5 个平台 API 包、three / pixi |
| 智能部分 | 传统算法，零 LLM | 同样零 LLM（上游 Folia 的「歌词交给 LLM 换主题」它没搬，见 `src/client/render/folia/folia-local-theme.js:4`）；多一套歌词舞台渲染引擎 |

所以能借的是三类东西：**体验上的做法**（放不出来怎么办、重启回到哪、怎么定时停）、**DSH 原生的能力**（模型能点歌、别的插件能让它让一让）、**维护一个「人定纪律、模型干活」仓库的工程做法**。在线平台的全量写入、HiFi 输出、17 种歌词舞台，不在本项目的路线上。

### 1.2 许可证红线：只能借思路，不能抄代码

- panel 自 0.36.0 起是 **AGPL-3.0-only**（`THIRD_PARTY_NOTICES.md:83`），原因是它移植了同样 AGPL 的上游 Folia（`README.md:123`）。0.36.0 之前的旧版本是 MIT，但那时的代码已经不在现在的仓库里了。
- 本项目是 **MIT**（`LICENSE`、`bundle/package.json:8`）。

把 panel 的代码逐行搬进来，本项目就得跟着按 AGPL 开源。所以下面每一条都是**借行为规格、借常数、借接口形状，代码自己写**。panel 里从 Folia 镜像来的代码同理（Folia 也是 AGPL-3.0-only）。

已落地的那几条也是干净的——逐行比对过（只算 45 字符以上的语句）：`bundle/host/stream.js` 和 panel 的 `routes/online/stream.js` 逐字相同只有 6 行（都是 `.flac → audio/flac` 这种查表），和 `stream-cache.js` 相同 0 行；`metadata/amll.js` 相同 1 行（平台 id 的键名）；`trash.js`、`providers/index.js` 都是 0 行。`docs/borrow-from-panel.md` 里写的「照搬骨架」指的是结构和行为，不是代码。

### 1.3 证据怎么来的

- panel 侧：读本地克隆的源文件头注释、i18n 词典、`AGENTS.md`、CHANGELOG，以及上游新提交的 `git show`。
- 本项目侧：在 `bundle/` 里逐项探测下面 30 个关键词（睡眠定时、压低音量、交叉淡入、均衡器、拼音、目录监听、`.bak`、续播、清空数据、模型工具……），命中的再读上下文确认。下文每条「本项目现状」都带文件和行号，行号对应 `2c1b988`。
- DSH 宿主侧：扫了本机这版 DSH 的 1,298 个内置文件（65 MB），确认两个槽位名存在、没有内置功能在用 panel 的压低音量接口。
- 输入框槽位：本机 `app.asar` 里 `@deepseek-ai/dsh-cordis-client-runner` 自带一份槽位说明（每个槽位一句话，加注册项的含义），排布和尺寸看 `@deepseek-ai/dsh-client-ui-conversation` 的渲染代码。§3.7 引的就是这两处。

---

## 2. 已经借到手的（不用再列）

| 借鉴点 | 本项目的落地形态 | 存档点 |
|---|---|---|
| 统一来源适配层 + 能力表（最小版） | `bundle/host/providers/index.js` 的 `SPECS` 注册表，加平台 = 加一份 spec | `c6d00c6` |
| 失败隔离 | `CONSTRAINTS.md` 第 18 条：在线源失败只降级，不阻塞本地曲库 | — |
| AMLL 逐字歌词库 | `bundle/host/metadata/amll.js`，平台渠道都 miss 之后兜底 | `5846d05` |
| 取流对齐（查地址 + 宿主代理） | `bundle/host/stream.js`，三平台各加 `stream()` | `6bdb47c` |
| 多窗口主从 | Web Locks 锁 + BroadcastChannel 让位 | `9295db5` |
| 回收站 | `bundle/host/trash.js`，sidecar 记原位置 | `a0d07f5` |
| 响度均衡（边放边量） | 播放器里「元素 → 分析器 → 增益 → 出口」 | `2c1b988` |
| 诊断日志 + 模型只读工具 | `bundle/host/diagnostics.js`，工具名同 panel：`music_diagnostics` | `acfbbc1` |
| 听歌排行 | 历史页「榜单奖牌名次」卡片（0.8.26） | `e05153c` |
| 模型点歌工具 | `bundle/host/control.js`：主机入队，客户端常驻执行者长轮询，回执如实带回 | `6ac2fcc` |

另外两件 panel 有、本项目本来就有、不用动的：

- **界面中英两套**：本项目走宿主的 locale 服务（`bundle/client/index.js:12465` 的 `ctx.locale.register(NS, { zh, en })`），比 panel 自建 14 本词典 + 检查脚本更省。
- **键盘快捷键**：空格播放暂停、左右键快退快进 5 秒、⌘K 聚焦搜索、Esc 退回（`bundle/client/index.js:11397`）。

---

## 3. 体验提升点（按优先级）

节号一经发出就不重排（别处引用的 §3.x 不失效）；§3.16、§3.17 是后来点名加的，先后以 §0 的表为准。

### 3.1 播放失败：延迟跳曲、连续失败停住、文案说人话 —— ✅ 已落地（2026-12-10，存档点 `8d6ac06`，尾巴 `c897429`）

> 三步全部落地：失败分类 + 人话文案（`failPlayback` 收口，四类各一句）；延迟跳曲 + 连续失败停住（`afterFailure` 纯函数，`SKIP_DELAY_MS=3000` / `MAX_CONSECUTIVE_SKIPS=2`，手动播/停/选歌作废挂起的跳）；设置→播放加「放不出来时自动跳下一首」开关（默认开，与响度均衡同形态）。测试：client-render-smoke +9（978/978）。落地中修掉一个测试暴露的真 bug：判据 `streak+1>=2` 让第一次失败就停住，应为 `streak>=2`。
>
> **尾巴补齐（2026-12-10，存档点 `c897429`）**。上面第 1 步当时只做了半截：四类文案有了，但判类只看音源路径（`/dsh-music/stream` 就算平台、本地就算文件不在），没有探测，也没有「重新扫描」按钮和验收测试。这次补上：
>
> - **先探测再定性**（`bundle/client/index.js` 的 `probeFailure` / `classifyFailure`）：元素报错后对音源发一次 `Range: bytes=0-1` 的请求（600ms 超时），按 HTTP 状态加 `mediaCode` 判类——404 / 410 → 本地「文件不在了」、在线「平台没给」；415 / 422 和「有响应却解不出」→「格式放不了」；其余 4xx / 5xx 和探测不到 → 「网络或平台出了问题」。探测结果（HTTP 状态、上游 `code` / `case`）进诊断日志 `playback.failed`。同一次加载里元素 `error` 与 `play()` 拒绝只算一次失败。
> - **「重新扫描」钮**：只在「文件不在了」时出现在错误行里（`PlayError` 原子，唱片 / 正在播放 / 播放栏 / 迷你条四处共用）；重扫后文件回来了就接着放，回包里确实没有 → 「重新扫描过了，曲库文件夹里确实没有这个文件」。
> - **自动播放被浏览器拦下**单独一句（`NotAllowedError` → 「浏览器拦住了自动播放，点一下播放键就能接着放」），这时再按播放 = 重新装。
> - **计数归零的时机**：音频真的放出来那一刻归零（原来只有手动选歌才归零）；跳过用 `skipFailed`，队列越界时只有列表循环才回头。**单曲循环也照跳**（照上面「风险」里的建议，不然会卡死在同一首上；队列只剩一首时停住）。
> - 测试：client-render-smoke 的 §3.1 段整段重写，978 → 1007——规则表 / 分类表、四类各自的文案与诊断、去重、平台名、被拦、重新扫描两种结局、连续三首坏文件第 3 首停住、放出来后计数归零、单曲循环照跳、队尾停住、四处界面的钮。

**panel 怎么做**（上游 `031cc541`、`be12fed2`、`5f2c805e` 三个提交）

- 「不可播放的歌不再瞬间连续跳曲」：一串坏歌会让列表瞬间往下滚，提示来不及看清。照搬 Folia 的做法：失败后先停元素，提示停 **3 秒**再跳下一首（`SKIP_DELAY_MS=3000`，Folia 默认 5 秒），**连续 2 首**失败就停住（`MAX_CONSECUTIVE_SKIPS=2`，Folia 是 `MAX_UNAVAILABLE_AUTO_SKIP_COUNT=2`）。判断收在一张纯函数表里：`afterFailure(case, { autoSkip, streak, queueLength })`（`src/client/services/player/engine/online-failure.js`）。
- 排队中的跳转会被**手动播放 / 暂停 / 选歌、任何新的加载**取消——失败之后用户可能已经自己点了别的。
- 有开关：「无法播放时跳下一首；连续失败停止。」（`settings.autoSkipUnplayableDesc`）。
- 「提示不再显示上游原文」：toast 里出现「无法播放：Qishui did not return the track」这种平台包名加英文错误码。收口规则很糙但有效——**reason 里没有汉字，一律当技术信息**，原文 `console.warn` 进日志，toast 只给一句「无法播放这首歌，具体原因已记录在日志里」。
- 「按分类显示本地化文案」：主机把失败分类（`case`）放进错误体，`message` 保留上游原文给日志用；客户端按 `case` 取句子，分不出来才退回原文。Folia 对同一件事说的是「{平台}未返回音频」。

**本项目现状**

- `bundle/client/index.js:6339-6344`：元素报错 → `set({ playing: false, loading: false, error: t('audioError') })`，然后就没有然后了。不跳曲、不停顿提示，音乐直接停。
- 文案只有一句：`audioError: '音频加载失败，文件可能已移动或损坏。'`（`:316`）。本地文件确实对得上；但**在线取流失败也是走元素报错**（`/dsh-music/stream` 回 502 的时候），这时告诉用户「文件可能已移动」是误诊。
- 已经有的保护：响度均衡的跨源加载失败会先 `revertCors` 退回重载，不算播放出错（`:6342`）——这条新逻辑要继续让在它后面。

**怎么落地**

1. **失败分类**，一处收口。至少分四类，各一句人话：
   - 文件不在了（本地音频路由 404 / 410）→「这个文件已经不在曲库文件夹里了」+ 一键「重新扫描」；
   - 平台没给音频（`stream-info` 查不到地址）→「{平台}没有提供这首歌的音频」；
   - 取流中途断了（`/dsh-music/stream` 5xx）→「网络或平台那边出了问题」；
   - 解码不了（有响应但 `MEDIA_ERR_SRC_NOT_SUPPORTED`）→「这个文件的格式放不了」。
   上游原文、HTTP 状态、`media errcode` 全部进诊断日志（`logger.warn`，scope `Music:Player`）。
2. **延迟跳曲**：失败后提示停 3 秒再跳；手动播放 / 暂停 / 选歌 / 新加载取消排队；连续 2 首失败停住并保留最后一条错误。判断写成纯函数表，单测钉住「队列只剩一首 → 停住」「连续超上限 → 停住」「3 秒常量」。
3. 设置 → 播放 里加开关「放不出来时自动跳下一首」（默认开），和响度均衡放一行。

**成本**：S。**风险**：别和响度跨源逃逸抢（它先返回）；单曲循环模式下「跳下一首」的语义要先定（建议：单曲循环也照跳，不然会卡死在同一首上）。

**验收**：连续 3 首坏文件——第 1、2 首各停 3 秒后跳过，第 3 首停住并提示；诊断日志里有三条带原因的记录；在线歌失败不再说「文件可能已移动」；关掉开关后行为和现在一样。

### 3.2 重开之后回到上次（队列 + 位置）—— ✅ 已落地（2026-12-10，存档点 `6022847`）

> 落地形态：存主机的 `playback.json`（跟 profile 走，和 §4.1 的 `.bak` 原子写同一套），不存 `localStorage`。每 5 秒 + 暂停 / 切歌 / 关页前报一次；**选歌 / 跳歌那一拍才报整份**——队列里库里的记 id，没入库的推荐 / 试听条目存行内字段（title / artist / audioUrl / 时长），连当前下标一起给；超过 500 条只带当前这首往后的 500 条，下标按存下来的重数。位置心跳只报位置、时长、状态，队列没变不重发那一份。
>
> 恢复：窗口一开读回存档，队列、歌名、位置、模式都摆回去，**不出声**——播放栏多了行小标「上次听到 1:01」，播放键的提示是「继续播放」，按一下从原位置接着放。曲库里已经不在的条目跳过、下标往前挪；正在放的那首不在库 → 回到队列开头不出声；片尾（剩不到 3 秒或九成以上）从头放；上次是停着的 → 队列留着、位置归零。等曲库的时候用户先动手了，存档就作废，不去抢。
>
> 和「多窗口主从」的关系：没有另开写入口。位置心跳只在出声的时候走（暂停那一拍报一次就停），所以存档只会被正在出声的那扇窗口改写；恢复出来的窗口不出声，不会覆盖存档。
>
> 测试：`tests/playback-session.test.mjs`（8 项：校验、`.bak`、队列整份、下标、模式）+ client-render-smoke +23（1099 → 1122）——规则表、窗口一开恢复且不出声、播放栏 / 迷你条小标、从 61.5 秒接着放、心跳与整份上报、关页前补报、几种坏存档、`stop()` 清空。顺手修掉一个真 bug：曲库晚于恢复到的时候，`subscribe` 的监听不带参数会抛 `TypeError`。

**panel 怎么做**：`src/client/services/player/session/persist.js`（194 行）——队列快照、定时保存、启动恢复、位置回写；主机侧 `playback.json`（`MAX_QUEUE=500`，`.bak` 备份）。本地曲目要在库列表里对得上才恢复，在线曲目靠行内字段重建。

**本项目现状**：播放器初值是 `track: null`、`position: 0`、`queue: []`（`bundle/client/index.js:5568-5576`）；`localStorage` 里只有 `dsh-music.prefs`（偏好）和 `dsh-music.loudness`（响度记录）两个键，没有任何会话。重开 DSH 之后什么都没了，要去历史页重新找。

**怎么落地**

- 每 5 秒 + 暂停 / 切歌 / 关页前，把 `{ queueIds, queueIndex, position, mode }` 存起来。只存曲目 id 和位置；队列里没入库的推荐 / 试听条目存行内字段（和 panel 同样的处理）。
- 启动时恢复队列、歌名和位置，但**不自动出声**——浏览器不允许没有用户手势就播，本来也做不到。播放栏显示「继续播放」，点一下从原位置接着放。
- 已经不在曲库的条目跳过。
- 存哪儿有两个选择：`localStorage`（简单，清浏览器缓存会丢）或主机的 `playback.json`（跟 profile 走，配合 §4.1 的 `.bak`）。建议后者。

**成本**：S–M。**风险**：和「多窗口主从」的交互——多扇窗口各自的会话还是只有 leader 那扇写，要定清楚，别互相覆盖。

**验收**：放到一半完全退出 DSH 再开，队列、歌名、位置都在，点一下从原位置继续；删掉的歌不在恢复后的队列里。

### 3.3 睡眠定时器 —— ✅ 已落地（2026-12-10，存档点 `e03b8d8`）

> 落地形态：定时挂在 `createPlayer`（`apply()` 根上，不随面板 / 槽位卸载）——存的是**截止时间戳** `sleepAt`（墙钟），不是「还剩几分钟」，每秒刷一次 `sleepLeftMs`；到点暂停，曲目和位置都留着，按播放键能接着听。入口两处：播放栏右端一枚月牙键，点一下换一档（关 → 15 → 30 → 60 分钟 → 播完这首停 → 关；条面上不放菜单，和播放模式键同一套「轮换」），歌名旁挂「剩 14:09」小标；迷你条 ··· 菜单里一组五项（15 / 30 / 60 分钟 · 播完这首停 · 取消），··· 的提示里也带剩余时间。「播完这首停」是一次性标记，在 `advance(true)` 里生效（自然放完、平台试听到点都算），与倒计时二选一。截止时间戳、档位、标记都写 `dsh-music.prefs`：重开窗口按时间戳把剩余时间接上，过期的当没有。多窗口时管的是本窗口的播放器（在哪扇出声的窗口里设，就在哪扇生效）。
>
> 测试：client-render-smoke +28（1033 → 1061），覆盖到点暂停、不渲染界面倒计时照走、重开接上剩余时间、「播完这首停」、轮换顺序、两处界面。顺手修掉冒烟脚本的一个真问题：有两条断言失败时回的是一串 JSON 字符串当详情，`check()` 把非空字符串当真值记成了 PASS——其中播放栏那条其实早就红了（它数的是 3 颗钮，0.8.23 加「歌词不对」之后就是 4 颗）。现在字符串一律按失败算，并把详情打出来。

**panel 怎么做**：`src/client/services/player/host/sleep-timer.js`（104 行）。一个倒计时，到点暂停。两个细节值得照搬：**分钟数和截止时间戳都存进偏好**（重载之后还能对上还剩多久）；**从 `apply()` 根上启动，不放在会卸载的槽位里**——面板折起来定时器照样走。

**本项目现状**：没有（关键词「睡眠 / 定时停止 / sleepTimer」零命中）。

**怎么落地**：播放栏和迷你条的 ··· 菜单里加「定时停止：15 / 30 / 60 分钟 / 播完这首停 / 取消」；倒计时在播放栏上显示剩多少分钟；「播完这首停」是一个标记，在 `ended` 里生效。状态存 `dsh-music.prefs`。

**成本**：S。**验收**：设 1 分钟到点暂停；切到别的面板、把播放栏折起来都照走；关窗重开剩的时间对。

### 3.4 队列三件套：下一首播放 / 移到末尾 / 从队列移除 —— ✅ 已落地（2026-12-10，存档点 `eab702f`）

> 落地形态：三个纯运算 `queueInsertAfter / queueMove / queueRemove` 只动数组（进了 `player.rules`），上面四个动作都不碰音频元素——`playNext(track)`（队列外的一首插到当前歌后面）、`playQueueNext(index)`（队列里已有的行挪到当前歌后面）、`moveInQueue(from, to)`、`removeFromQueue(index)`。挪动 / 移除别的行时正在放的不受影响（下标跟着换，元素不动）；**移除正在放的这首 = 接着放它后面那首**，原来在放就接着放，最后一行也移掉才停。「下一首播放」挂进 `upNext`，只认排在当前歌后面的那些（后加的先播）；自然播完、放坏了自动跳都先放它——顺序 / 随机都照插，不去问主机的「下一首」；手动跳到更后面的歌，挂起的就地作废。
>
> 界面：队列页签每行悬停三颗钮（正在放的那行没有「下一首播放」，末行没有「移到末尾」）；曲库 / 搜索行、歌单详情行给一颗「下一首播放」，点了面板上出轻提示「下一首播放：××」。没做的：拖拽排序（可选项）；推荐卡片、歌手页、唱片墙不是 `TrackRow` 排的，没加这一格；「我喜欢」在库 / 不在库混排，多一格会错位，也不加。
>
> 测试：client-render-smoke +38（1061 → 1099）——纯运算表、插队后 `ended` 真的播它、随机模式、移除 / 挪动正在放的歌不断播、放坏了自动跳也先播挂起的、队列行三颗钮的接线。

**panel 怎么做**：队列每行悬停出三个动作（i18n 键 `p3.playNext`「下一首播放」、`p3.moveToEnd`「移到末尾」、`p3.removeFromQueue`「从队列移除」），插入后提示「已插入下一首」（`page.addedNext`）；另有拖拽排序。

**本项目现状**：队列是「正在播放」右栏的一个页签，行上只有点击跳播（`player.jumpTo(idx)`），追加只有 `appendTrack`（追加到队尾，`:6174`）。正在播的歌想挪走、想插一首到后面，都做不到。

**怎么落地**

- 播放器加三个纯队列运算：`playNext(track)`（插到当前歌后面）、`moveInQueue(from, to)`、`removeFromQueue(index)`——都是不碰音频元素的纯函数，先写单测再接界面。
- 队列行悬停出三个按钮；曲库、搜索、推荐、歌手页每首歌的次级菜单加「下一首播放」。
- 顺带可以做拖拽排序（panel 有；本项目现在没有任何拖拽）。

**成本**：S–M。**风险**：正在播的歌被移除或移动时不能断播（下标跟着换，元素不动）；移除当前歌 = 跳下一首。

**验收**：移除正在播的歌，下一首接着放；「下一首播放」后 `ended` 真的播它；随机模式下标不动。

### 3.5 模型点歌工具：在对话里说「放一首晴天」 —— ✅ 已落地（2026-12-10，存档点 `6ac2fcc`）

**panel 怎么做**：`index.js:223` 注册 `music_control` 工具，动作 `play`（按歌名 / 歌手找，可选来源）/ `pause` / `next` / `previous`。描述里明说「两秒内生效，**音乐面板不需要是打开的**」。实现分两半：

- 主机 `src/host/services/playback/control.js`（35 行）：工具跑在主机，播放发生在浏览器，所以工具只往一个队列里塞动作。
- 客户端 `src/client/services/player/engine/control-drainer.js`（97 行）：队列的**唯一消费者**，轮询 `/music/control/pending`。它必须比面板活得久——「折进停靠栏」「从没打开过」「别的窗口在放」这三种状态下面板组件都没挂载，消费者绑在面板上，队列就会一直积压到有人打开面板（工具说排队了，界面却没反应）。

**本项目现状**：只有只读的 `music_diagnostics`（`bundle/host/diagnostics.js:207`，注册在 `bundle/host/main.js`，`tools` 服务在才注册）。用户在对话里说「放一首周杰伦的晴天」，模型做不了，只能教用户去面板点。

**怎么落地**

- 工具 `music_control`（名字和 panel 对齐，模型换插件不用换说法），动作先只做四个：`play`（曲库内按歌名 / 歌手找，主机有现成的 `search.js` 本地过滤）、`pause`、`next`、`previous`。推荐里的歌要先下载，不在第一步里。
- 执行：主机入队 → 客户端轮询 `/dsh-music/api/control/pending`。执行者放在 `shell.overlay` 的常驻宿主里（`:12746`），不随面板卸载；多窗口时只有拿到主从锁的那扇消费（正好复用 `9295db5` 的锁）。
- **结果回写**：成功 / 没找到 / 需要用户点一下页面才能出声。模型拿到回执才能回话，不会干等。
- 每次执行记一行诊断日志；工具描述里写「播放失败先用 `music_diagnostics` 看日志，不要凭现象猜」（和 panel 同一句）。
- 边界：只读曲库、不下载、不删文件、不改歌单。写入类动作一律不加。

> **落地形态（2026-12-10，存档点 `6ac2fcc`）**
>
> - 工具 `music_control`（`bundle/host/control.js`，`tools` 服务在才注册）：`play`（曲库内按歌名 / 歌手找；不写关键字＝在放就接着放、没在放就随机放一首；给了 `track_id` 就放那一首）、`pause`、`next`、`previous`，别的动作不认。只读曲库，不下载、不删文件、不改歌单——推荐里的歌要先入库才点得到。
> - 主机不碰播放器：动作进一个内存队列，两条路由——`/dsh-music/api/control/pending`（长轮询，最多挂 25 秒）和 `/dsh-music/api/control/result`（回执）。
> - 执行者是插件应用里的常驻模块（`createControlRunner`，和播放器同生同灭），**面板从没打开过也能播**。
> - 回执如实带回，模型才好接话：成功（带歌名，后面还排了几首也说）/ 没找到（带名字最接近的几首）/ 浏览器拦了自动播放（「需要用户在应用窗口里点一下播放键」）/ 曲库是空的 / 选好了却放不出来（带原因）/ 根本没有应用窗口在跑。**选好了但一直没出声不报成功**——播放器每收到一次「真的出声了」的事件记一次数，执行者只认这次新出的声，不拿上一首残留的播放状态交差。
> - 回执一般两秒内到，最坏等 6 秒；没等到就直说「没能暂停」，不假装成功。每次执行记一行诊断日志；工具描述里带着「播放失败先用 `music_diagnostics` 看日志，不要凭现象猜」。
> - 和原计划的出入：执行者没有挂在 `shell.overlay` 上，也没有复用主从锁——它比面板更早起来、不随面板卸载；`play` 由主机只发给一扇窗口（先来先得），`pause` / `next` / `previous` 广播给所有窗口，每扇自己判断「是不是我在放」。
> - 测试：`tests/control.test.mjs`（16 条：一扇拿 play、广播与宽限、没人来取、回执翻成给模型的话、工具白名单、两条路由、`main.js` 接线）、client-render-smoke §3.5 段（20 条）。

**成本**：M。**风险**：模型误操作（白名单限制在上面四条）；自动播放手势限制（返回「需要点一下页面」，别让工具报成功却没声音）。

**验收**：面板从没打开过也能播；说「暂停」「下一首」两秒内生效；找不到的歌回「曲库里没有，最接近的是 ××」。

### 3.6 说话 / 朗读时自动压低音量 —— ✅ 已落地（2026-12-10，存档点 `fcd7991`）

**panel 怎么做**

- 主机 `src/host/services/audio-focus/ducking.js`（87 行）：「别的插件经 `/music/audio-focus/duck` 让播放器自动压低音量」。每个 reason 带 TTL——**调用方崩了也不会把播放器永久压住**。`DEFAULT_DUCK_LEVEL = 0.3`。
- 客户端 `src/client/services/player/host/audio-focus.js`（237 行）：同窗口 API `window.__dshMusicAudioFocus.begin('tts', { level: 0.3, fadeMs: 300 })`。
- 另一半 `voice-input-monitor.js`（185 行）是 Folia 的 Windows 麦克风占用监视：别的程序占着麦克风时暂停播放。和 ducking 分开放——「将来和上游比对时只 diff 这一个文件」。

**本项目现状**：没有。本机这版 DSH 的内置包里也没有任何东西在用 panel 这套接口（扫过 `audio-focus`、`__dshMusicAudioFocus`、`/music/` 三个关键词，零命中）。所以现在做出来没有现成的调用方。

**怎么落地**：先只**定接口**——路由名、窗口 API 名、参数形状都和 panel 一致，写给 panel 的朗读 / 语音插件两边通用。等用户真的装了朗读插件再接实现；接的时候 duck 增益和响度均衡增益要并联，别互相覆盖。Windows 麦克风监视不做（本项目没有跨平台拿麦克风占用的零依赖办法）。

**成本**：接口 S；实现 S–M。**验收**（接实现时）：`begin` 后 300 毫秒内降到 30%，TTL 到了自动回来；调用方不调 `end` 也不会一直压着。

> **落地形态（2026-12-10，存档点 `fcd7991`）**
>
> - 清单原文写的是「先只定接口」。做下来接口和实现一起做了（客户端那半只有几十行，分开做反而要多验一遍），常数照 panel 的：`DEFAULT_DUCK_LEVEL = 0.3`、`DEFAULT_DUCK_FADE_MS = 300`、`DEFAULT_DUCK_TTL_MS = 60000`（最长 5 分钟）。
> - **主机** `bundle/host/audio-focus.js`：一张登记簿（每个理由一份，同时几份取压得最狠的；每份带有效期，调用方崩了也不会把播放器一直压着）+ 三条路由——`POST /dsh-music/api/audio-focus/duck`（`{ reason, active, level?, fadeMs?, ttlMs? }`，和 panel 的 `/music/audio-focus/duck` 同形，只是挂在插件自己的前缀下）、`GET …/status`、`POST …/config`（听众的两项偏好，只在内存里）。状态一变就经点歌队列广播（`action: 'duck'`）给每一扇应用窗口。
> - **客户端** `window.__dshMusicAudioFocus.begin('tts', { level: 0.3, fadeMs: 300 })` / `.end('tts')` / `.status()`（名字和 panel 一致，写给 panel 的朗读 / 语音插件两边通用）。两层各管各的——本窗口这一层、主机那一层——生效倍率取两层里更低的，乘在元素音量上（`audio.volume = 用户音量 × 倍率`）；响度均衡是在音频图里另加增益，两者相乘、互不覆盖。按那一份的 `fadeMs` 渐变（30 毫秒一步），松开时按刚走掉的那一份的 `fadeMs` 淡回来。
> - 验收对照：冒烟 `scripts/client-render-smoke.mjs` §3.6 段 22 条（渐变、两层取更低、到期自动回来、广播、换歌换元素、关窗收走 API），主机 `tests/audio-focus.test.mjs` 7 项。
> - 没做：Windows 麦克风占用监视（panel 的 `voice-input-monitor.js`——本项目没有跨平台拿麦克风占用的零依赖办法）；也没有另建设置界面——这是给别的插件调的接口，面板上没有开关。

### 3.7 对话输入框里的播放控制按钮（设置里可开）—— ✅ 已落地（2026-12-10，存档点 `7bfd944`，尾巴 `c897429`；第 5 步歌词条 `0ff8e3b`）

> 落地形态：`conversation.input.right` 挂 `dsh-music.composer-controls`——三颗 34 像素圆钮 ⏮ ▶ / ⏸ ⏭，没歌或开关关着就返回 `null`，那个位置不占；设置 → 播放「在聊天输入框显示播放控制」默认关，开着时悬浮迷你条让位。第 1–4 步做完；第 5 步「输入框上方的歌词条」见下一条落地形态（存档点 `0ff8e3b`）。
>
> **尾巴补齐（`c897429`）**：①第 4 步的「错误边界」原来只有点击层面的 try/catch，现在 `ComposerRoot` 外面真包了一层 `ComposerBoundary`（类组件：出错 `componentDidCatch` 上报 `kind:'boundary'`、渲染 `null`，不把宿主的输入框带崩；垫片环境没有类组件时直通），三颗钮的点击处理包 `safeCall`。②补测试时抓到一个真 bug：`ComposerRoot` 从 `props.hooks.player`（那是 store，没有 `prev` / `toggle` / `next`）取播放器，inject 给的 `ui` 也是 store 却被当成 hook 用——**真机上三颗钮恒为 `null`，从没出现过**；冒烟里的替身自己传了 `usePlayer` / `useUi`，把它盖住了。现在按壳层规矩接线（`inject` 的 `hooks.X` → 组件 prop `useX`），测试改成从 inject 结果展开。client-render-smoke +5（1007 → 1012）；把旧接线放回去跑变异验证，8 条干净 FAIL。

**panel 怎么做**：

- 输入框这块占两个槽位（`src/client/app/plugin.js:218-262`）：`conversation.input.dock`（输入框正上方一整行，id `music-lyrics-above`）放当前句歌词；`conversation.input.right`（发送键左边，id `music-composer-cluster`，order 10）放一簇控制。
- 挂法是 `ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register(registration, component)))`，两个组件外面各包一层 SilentBoundary——输入框是宿主的地盘，自己出错自己咽，不能把输入框带崩。
- 右边那一簇其实只有一颗键：当前歌的队列按钮。`src/client/components/ui/composer/cluster.js:1-10` 的注释写得很直白——暂停和继续在上一行，侧边栏的走带一直在，所以这里不重复放。点开在旁边贴一个队列浮层，Esc 关。
- 两个开关默认都开（`src/client/stores/prefs/defaults.js:376-384`）。关掉是整个位置不出现，不是留个空壳（「Off removes the seat, not just its content」）。

**本项目现状**：槽位只有 `sidebar.panellist`（`bundle/client/index.js:12716`）、`main`（`:12725`）、`shell.overlay` 两个（`:12746`、`:12762`）。离开面板后只剩右下角迷你条（开关在面板底部播放栏，`:11795`）——在对话页里想切歌，要么点迷你条，要么打开面板。走带本身是现成的：`prev`（`:6240`，播过 3 秒先回到开头）、`toggle`（`:6256`）、`next`。

**本机这版 DSH 的输入框槽位**（说明来自 `@deepseek-ai/dsh-cordis-client-runner` 自带的契约，排布看 `@deepseek-ai/dsh-client-ui-conversation`）：

| 槽位 | 位置 | 一句话 |
|---|---|---|
| `conversation.input.right` | 发送键左边，和模型选择同一行 | 「紧凑的控制」；固定浮层必须 portal 到 `document.body`，输入栏会把它框住 |
| `conversation.input.dock` | 输入框卡片正上方，一整行 | 整行的条目；内置的 `queue`（order 20）和 `todo`（order 0）就在这里 |
| `conversation.composer.dock` | 输入框卡片下方 | 环境类的条目 |

- `conversation.input.right` 的排布：`standardControls`（`display:flex; gap:12px`）里依次是模型选择、自定义控制，后面是活动按钮和发送键（34×34 的圆钮）。输入框的「活动」面板展开时这一行**整行隐藏**。
- 注册项的 `id` 必填，而且**别撞内置的**：复用内置 id 会直接顶掉那一格（「reusing a shipped id puts you in THAT cell and replaces it」）。扫了本机全部 8,596 个文件，没有内置插件往 `conversation.input.right` 注册，这个位置是空的。

**怎么落地**：

1. `conversation.input.right` 放三颗圆钮：⏮ ▶ / ⏸ ⏭，和发送键一样的 34 像素；**不放歌名**（输入框里塞不下，歌名在迷你条上看）。
2. 没歌、或者开关关着，组件返回 `null`，那个位置就不占。
3. 设置加「在聊天输入框显示播放控制」，默认关。打开后在对话页里悬浮迷你条让位，不然屏幕上两套按钮（复用现在「面板挂载时迷你条让位」那套判断，`:11459`）。
4. 组件只读播放器状态（有没有歌、放没放），每个会话各挂一份，外面包错误边界；不碰内置的 `queue` / `todo`，也不往 dock 里塞东西。
5. 「输入框上方的歌词条」（panel 的 `composerLyrics`：音符 + 当前句 + 跟着封面走的强调色）放在这条后面再说。它占输入框的高度，是最容易招人烦的一种改版，所以单独一个开关、默认不开。

> **第 5 步落地形态（`0ff8e3b`）**：`conversation.input.dock` 挂 `dsh-music.composer-lyrics`（`id` 独立、order 30——排在待发队列之下、紧贴输入框卡片上方）。一行是一颗整行按钮：音符 + EQ（播放时动、暂停落平）+ 当前句；当前行算法与播放栏 / 迷你条 / 正在播放同一套（`position + 0.2s` 容差），前奏先亮首句（淡），没词 / 纯音乐 / 还在找 / 取词出错都兜底「歌名 · 歌手」——开着且有歌就永远不为空；没歌或开关关着返回 `null`，座位不占。歌词谁用谁取（面板没开过也有词）。点一下进「正在播放」。
>
> 强调色跟封面走：`createCoverAccent()` 把封面缩到 16×16，丢掉透明 / 近黑 / 近白的像素，按色相分 18 桶取最重的一桶（桶内取圆均值定色相），饱和度夹在 35–80%、亮度夹在 42–62%，整张图都没有彩色的（饱和度不足 0.18）就回 `null`、用主题品牌色。按封面地址缓存（算出来的结果同步可取，换回听过的歌不闪别的色；最多 100 张），跨源封面读不出像素（画布被污染）也安静回 `null`。设置 → 播放「在聊天输入框上方显示歌词条」，默认关，和三颗钮的开关互相独立。
>
> 两道保险同三颗钮：外面一层 `ComposerBoundary`（带槽位名 `conversation.input.dock`），点击处理包 `safeCall`。没做的：翻译开关（我方歌词模型没有翻译）。取色器后续给 §3.13 复用。

**成本**：控制按钮 S–M；歌词条 M。

**验收**：开关关着时对话页逐像素不变；开着且有歌才出现三颗钮，暂停 / 播放和面板一致；迷你条和控制钮不同时出现；输入框「活动」面板展开时不报错；窄屏不换行；截图 + 冒烟。

### 3.8 整首预量 + 读 ReplayGain 标签 — ✅ 已落地（2026-12-11，`d1d3449`）

> **落地形态**：两条都做了，都落在「这首按哪个数补」这一个次序上——**整首量过的记录 > 文件里的 ReplayGain 标签 > 现场量的零碎记录**。
> - **读标签**：主机扫标签时顺手读 ReplayGain 的 track gain / peak（`bundle/host/replaygain.js`：FLAC 读 Vorbis comment、MP3 读 TXXX 帧、MP4 读 freeform atom），随曲库条目下发（`replayGain: { gainDb, peakDb }`）。客户端按「参考水位 −18 dBFS − 标签增益」换算成这首歌的响度，第一次听就按标签补，峰值已知所以能安全地抬；现场量出来和标签差得多（超过 3 dB）时只在标签补偿 ±3 dB 内跟着修，不另起一套。
> - **后台预量**：面板开着、没放歌、页面在前台、均衡开着的时候，把**没有标签、也没整首量过**的本地歌（50 MB 以内、`/dsh-music/audio/` 来的）一首首拉下来用 `OfflineAudioContext` 解码，按秒分块、每块之间让出主线程，量完整首存起来（过门不到 10 秒的不存）。一放歌 / 关均衡 / 切到后台 / 收起面板 / 插件停用就停手，这一首不存、下次空闲再量；解不开、拉不到也记一条诊断，这一轮不再反复试。量法和现场量同一套（没有 K 加权，见下面「没做」）。
> - 记录条数上限 500 → 1200；整首量过的记录带 `w: 1`，不会被之后一小段现场读数换掉。
> - 设置页状态行多一种：「按文件里的 ReplayGain 标签：−15 dBFS，补偿 +0.5 dB」。
> - **没做**：K 加权（ITU-R BS.1770）——现场量和预量用的是同一套未加权门限响度，两边口径一致；换口径要两边一起换，留到以后单独做。诊断：`loudness.premeasure`。
> - 测试：`tests/replaygain.test.mjs`、client-render-smoke §3.8 段。

**panel 怎么做**：补偿的来源按次序挑——`file`（`effects/loudness/analyze.js`，107 行：用 `OfflineAudioContext` 把整首歌解码一遍，22.05 kHz，K 加权 + 门限响度，ITU-R BS.1770；按「曲目 + 体积」缓存在 `localStorage`，上限 1200 条）→ `played`（线上量）→ **曲目自带的 ReplayGain 标签**（主机 `services/media/replaygain.js`，85 行：FLAC 读 Vorbis comment、MP3 读 TXXX 帧，取 `REPLAYGAIN_TRACK_GAIN` 里的数字）→ 都没有才用估计，估计只压不抬。

**本项目现状**：只做线上那一条（`bundle/client/index.js` 的响度均衡，`2c1b988`）。没有 K 加权；要听够 10 秒才记；**头一遍听的歌只压不抬**；不读 ReplayGain 标签（`bundle/host` 里 `replaygain` 只在 `stream.js:12` 透传响应头时出现一次）。

**怎么落地**

1. 扫标签时顺手读 ReplayGain 的 track gain / peak，存进曲库索引。有标签的歌一装上就补，**首听也能安全地抬**（峰值已知，不会越过峰值线）。成本很低，先做。
2. 可选「后台预量」：面板开着、空闲的时候，用 `OfflineAudioContext` 把没量过的本地歌整首量一遍，带 K 加权（和人耳更一致，低频特别重的歌不会多压），结果按曲目 + 体积缓存，上限 500–1200 条。本地文件在 `127.0.0.1`、页面在 `dsh-app://`，能读进 `OfflineAudioContext` 是因为响度均衡那次已经把跨源头放给自己人了（`bundle/host/media-cors.js`）。

**成本**：标签 S；预量 M。**风险**：解码耗电、占内存——一次只量一首、面板可见时才做、超过 50 MB 的大文件跳过。

**验收**：带 ReplayGain 标签的 FLAC 首听即按标签补偿；预量过的歌首听直接补；关掉响度均衡后一切原样。（冒烟里按合成波形逐条对过：标签 −3 dB / 峰值 −2 → 抬 0.5 dB；预量过的歌首听直接 −7.98 dB。）

### 3.9 无缝接播 / 交叉淡入

**panel 怎么做**：`services/player/core.js` 双 deck（`audio` / `audioB`）+ `effects/crossfade.js` + `transition.js`；automix 还会对**还没开始的那首**先做分析（`automix/trackProfile.ts`：「live analyser 做不到的那一半」）。

**本项目现状**：单个 `<audio>`，`ended` 之后才去装下一首（`:6338` 的 `advance(true)`）。本地文件经主机的 Range 路由，空档通常几十毫秒；在线取流则会有明显的断口。

**怎么落地**：第二个 `<audio>` 提前装下一首，`ended` 时交换；可选 1–3 秒交叉淡入（设置，默认关）。预装只对本地文件做——在线流的地址 4 分钟过期，而且占带宽。现有的 `bindAudio` / 换元素逻辑（响度逃逸时已经在换元素）可以复用，主从锁、媒体卡片、响度图都要跟着「当前是哪个元素」走。

**成本**：M–L。**验收**：现场专辑曲间没有空档；交叉淡入时不爆音；系统媒体卡片切歌正确；多窗口主从不受影响。

### 3.10 均衡器 — ✅ 已落地（2026-12-11，存档点 `905cea4`）

> **落地形态**：十段（31、62、125、250、500、1k、2k、4k、8k、16k Hz，每段 ±12 dB、0.1 dB 一格；两端是搁架，中间八段是 Q=1.4 的峰）。音频图是「元素 → 分析器 → **余量增益 → 十个双二阶滤波器** → 响度补偿增益 → 出口」，所以均衡器和响度均衡是串着的两件事，哪个开关都不影响另一个；响度均衡关着的时候，均衡器自己把图立起来。六套预设照对方的品类（平曲 / 流行 / 古典 / 摇滚 / 人声 / 低音增强），数值是自己定的；自己拧过的记成「自定义」（预设是从曲线推出来的，不另存）。**抬多少先让多少余量**：按整条曲线的最高点先把整体衰减同样多（摇滚 5.5 dB、低音增强 6.6 dB、人声 5.2 dB……），只有衰减、没有限幅——不削波、不变味，代价是整体略轻一点，界面上直说「整体让出 N dB 余量」。默认关、平曲；开着且不平才接滤波器（平曲 = 不动声音），这时设置里才出预设、频响曲线和十根滑杆。**旁路**：跨源探不通、装不上、被掐成静音、音频上下文卡死、内核没有滤波器节点，都会把那一串摘掉、回到原样输出，设置里显示「均衡器现在用不了」并说明原因，诊断记 `eq.bypassed`（原因 + 路由）。开关和十段曲线存 `dsh-music.prefs` 的 `eq: { on, bands }`。测试：client-render-smoke +85（1279 → 1364），上面三条验收各有对应用例。没做：AutoEQ（耳机补偿曲线）和设备浏览器。

**panel 怎么做**：`effects/eq/{curves,presets}.js` + `eq-control.js` + `eq-presets` 存档；另有 AutoEQ（耳机补偿曲线）和设备浏览器。

**本项目现状**：没有（代码里的「均衡器」是在播的动效图标）。响度均衡已经建起「元素 → `AnalyserNode` → `GainNode` → 出口」，中间插一串 `BiquadFilter` 就有 EQ。

**怎么落地**：10 段图示 EQ（31 Hz – 16 kHz）+ 预设（平直 / 流行 / 古典 / 摇滚 / 人声 / 低音增强）+ 自定义存偏好；默认平直。响度均衡关着的时候 EQ 图要能独立成立。

**成本**：M。**风险**：响度均衡的跨源逃逸（元素退回不带 `crossorigin`）会让图失效——EQ 必须同步旁路，不能让声音变味或哑掉，要给提示。

**验收**：切预设听得出差别且不削波；触发逃逸时 EQ 自动旁路并提示；关掉 EQ 后音频图回到原样。

### 3.11 曲库文件夹有变化时自动重扫 — ✅ 已落地（2026-12-10，`1be876e`）

**panel 怎么做**：`src/host/services/media/watch.js`（101 行）+ 设置 `watchFolders`（**默认关**，`src/host/stores/config.js:20`）。文件变化 → **防抖 + 限速** → 整库刷新扫描：「批量导入只触发一次，下载目录再忙也不会让扫描器一直跑」。

**落地**（只借「盯着曲库根、去抖、扫完推一次」的思路，代码自写）：

- **监听**（`bundle/host/library-watch.js`）：每个曲库根一个递归 `fs.watch`，只认五种音频格式的文件名（半截文件、封面缓存、日志一概不理）；防抖 2 秒 + 最小间隔 10 秒，连拷 50 首只扫一次；扫描自己出错不炸定时器链。这台机器的 `fs.watch` 不支持递归（Linux 要 Node 20 以上）只提醒一次，手动重扫不受影响。
- **推送**（`bundle/host/events.js`）：`GET /dsh-music/api/events` 是一条 SSE 长连接（每 25 秒心跳、最多 8 个连接，超了回 503）。主机只推「扫到第几版」`{ scannedAt, count }`，不推整份曲库——面板手里的版本一样就不动，不一样才重拉。
- **面板**（`bundle/client/index.js` 的 `library.watch()`）：窗口一开先把曲库拉下来、落定之后才开始盯，不和首屏抢。不用 `EventSource`（桌面版页面在 `dsh-app://` 下，那条路给不给用没有保证），统一走 fetch 流式读、和其它接口同一条转发路径。三道保险：① 连上 8 秒一个字节都没收到 → 这条路把流攒着不放，退回每 20 秒问一次 `GET /dsh-music/api/library/version`（只回两个数），隔两次探一次事件流、回来就切回去；② 断了按 1 秒起步、翻倍、封顶 30 秒退避重连，连 3 次连不上（或主机明确回「没有」）才死心退回轮询；③ 70 秒没动静 → 这条连接多半死了，掐掉重连。网络回来、页面切回前台都立刻重连；关窗全停。
- **开关**：设置 → 音乐库「曲库文件夹有变化时自动重扫」，默认开，存主机的 `~/.dsh/dsh-music/settings.json`（`GET` / `POST /dsh-music/api/settings`，只认登记过的布尔键）；插件配置里写 `autoRescan: false` 可以写死、面板上改不动。关掉 = 监听句柄全收，零开销。首次引导没走完、starter 模式下不摆这个开关。

**没做**：热插拔的移动硬盘没单独处理（根目录不在了监听会报错，等下一次扫描后重连）。

**验证**：`tests/library-watch.test.mjs`（10 项：门 / 监听 / 事件流集线器 / 设置 / 版本路由），client-render-smoke §3.11 段（1099 → 1165）。验收里「拷进去 5 秒内出现」靠的是防抖 2 秒 + 增量扫描；「连续拷贝只触发一次」「关掉零开销」有测试。

### 3.12 拼音搜索

**panel 怎么做**：`pinyin-pro`（运行时依赖）给每首算「全拼 + 首字母」，按搜索文本缓存（`src/host/services/media/library.js:91-103`）。

**本项目现状**：0 依赖；搜索是简繁归一的子串匹配（`bundle/host/search.js`）。打 `zjl`、`qtx` 找不到。

**怎么落地**：不引运行时依赖——构建期用 `pinyin-pro` 生成一张「汉字 → 首字母」表：基本区 20,992 个字按码位排成一条约 21 KB 的字符串，运行时 `table[cp - 0x4E00]`。主机扫描时给每首算首字母串存进索引；搜索词是纯字母且长度 ≥ 2 时多匹配一路首字母。全拼可选（表更大）。

**成本**：M（主要是生成脚本和测试）。**验收**：`zjl`、`jay` 能找到周杰伦；多音字取常用读法（「重庆」→ `cq`）。

### 3.13 封面取色

**panel 怎么做**：`render/folia/folia-theme.js` / `folia-local-theme.js`——封面主色变成主题变量，喂给歌词舞台和背景。

**本项目现状**：取色器已经有了——`createCoverAccent()`（§3.7 第 5 步歌词条带进来的，存档点 `0ff8e3b`）：16×16 采样、18 个色相桶、灰图回 `null`、按封面地址缓存，结果是一句 `hsl(h s% l%)`。「正在播放」页和迷你条的配色还是固定的，这一条剩下的是「把取出来的色用到那两处」。

**怎么落地**：封面解码后缩到 16×16 取主色（过饱和、过暗、过亮的丢掉），按封面地址缓存；只给「正在播放」页背景加一层低饱和渐变，迷你条强调色跟着走；明暗两种模式下都保证文字对比度。

**成本**：S–M。**验收**：深色封面下文字仍然可读；取不到色回退品牌色。

### 3.14 有新版本了

**panel 怎么做**：`src/host/services/update/checker.js`（216 行）。全在主机，浏览器不碰 npm 和 GitHub；结果落盘 `update-check.json`——**重启先显示上次的结果，离线的机器安静工作**；来源依次 npm → npmmirror → GitHub releases；**失败的一次给更短的重试窗口**，一次抖动不会把更新藏很久；设置里有开关和间隔小时。

**本项目现状**：没有。分发是 npm + GitHub Release + 目录 PR，用户靠自己发现。

**怎么落地**：主机每 24 小时查一次 npm 上 `@vicyangorg/dsh-music` 的 latest；设置页顶部一行「有新版本 → 怎么更新」；设置里可关；检查结果记进诊断日志。隐私上只往 npm 发包名，README 的联网渠道清单补一行。

**成本**：S。**验收**：断网不报错；重启先显示上次结果；关掉开关一个请求都不发。

### 3.15 逐字歌词（排在后面）

**panel 怎么做**：17 种歌词舞台、逐字扫词（共用一个偏移时钟，有 offset 时当前行和扫词才不会错位）、YRC / QRC / TTML / KRC 解析（`src/client/utils/lyrics/**`，Folia 逐字镜像）。

**本项目现状**：歌词管线已经接了 AMLL（TTML 逐字源），但 `bundle/host/metadata/amll.js` 把它转成了 `{ lines, synced, source }` 行级；播放栏三行 + 「正在播放」逐句。

**怎么落地**：先只做逐字高亮——行数据里保留词级时间（`words: [{ t, d, text }]`），「正在播放」页的当前句按词高亮。沉浸舞台是另一回事：真要做，就对那一个块用 panel 的「逐字节镜像上游 + 适配层 + 校验」纪律，并且先查清许可证（见 §1.2，Folia 是 AGPL，这条十有八九做不了，只能自己做）。

**成本**：逐字高亮 M；舞台 L。

### 3.16 在线歌直接播，不下载 —— ✅ 已落地（2026-12-10，存档点 `4f8effc`；第 4 步 `a734b1a`）

> 第 1–4 步全部落地。第 1–3 步（`4f8effc`）：▶ 改回「只是听」（`playLiked` 先 `streamFirst`，无平台 id 时主机 `platform-verify.findSource` 搜出 id 写回 `sources`）；入库入口不动（♥ / 行尾「入库」照旧）；试听片说清楚（`preview` / `clipStartMs` 透传，播放栏挂「试听」标，到点自动切歌）。
>
> 第 4 步（`a734b1a`）：
>
> - **断了带位置重签**（`bundle/host/stream.js`）：上游回 403 / 404 / 408 / 429 / 5xx，或传到一半断了（连接被毁、说好的长度没给够、卡住不给了），丢掉缓存的地址带着原来的位置再签一个接着开；带 `Range` 的请求只换地址不换音质（换文件就对不上了），整首请求一个字节都没给出去时第二次重签降一档；一条响应最多重签 2 次，续不下去才回 502。
> - **失败原因四类人话**：网易云 / QQ 拿不到地址时说明是 `region-restricted`（无版权）/ `need-vip`（会员歌、已登录）/ `need-login`（会员歌、没登录），说不清就是 `no-audio`，随 `stream-info` / `stream` 的 404 一起回（`{ code: 'NO_STREAM', case }`）。客户端 `streamWhyText` 把 case 翻成一句话（`streamWhyRegion` / `streamWhyVip` / `streamWhyLogin`，平台名跟着来源走）；主机抽风（5xx、没应答）说「网络或平台那边出了问题」，不把 HTTP 503 甩给人；不认识的 case 不乱说，用回通用文案。
> - **四处都接上了**：播放栏 / 「正在播放」的报错（§3.1 的 `failText`）；推荐页点播回退预热也没成时，行上和提示里两句都留（平台原因在前、预热原因在后，`joinNotes`）；「我喜欢」页回退入库 / 「放不了」的提示前面先说平台原因；`request()` 把状态码和错误体捎在异常上（`err.status` / `err.body`），`streamInfo` 把主机的 404 原因原样交出去。
>
> 第 5 步（听完才落盘）是可选项，不做也不影响前四步——留作后补。测试：`tests/stream-providers.test.mjs`（新，15 条：两个平台的原因分类）、`scripts/stream-test.mjs` 67 条（重签 / 降档 / 续不下去 502）、client-render-smoke +19（1033/1033）。顺手修了冒烟脚本两处「时快时慢的假红」：`dlState` 声明挪到 fetchMock 之前、入库用例结束时等轮询链最后一拍落地（否则「重读曲库 / 喜欢」的请求会漏进后面哪个用例）。

**panel 怎么做**：

- 取流是一条专门的 HTTP 路由（`src/host/http/routes/online/streaming.js:38-320`）：页面问主机要 `/online/stream?provider&id&quality`，主机去平台换一个播放地址，自己当代理把音频转给页面。**取流过程中不往磁盘写。**
- 只有用户把一首歌听完了，页面才报一声 `/online/played`（`routes/online/cache.js:38-80`），主机自己再取一遍、确认是整首（时长够、不是换了个版本）才落盘（`services/media/cache-writer.js`）。没听完的歌一首都不占地方。
- 当代理会踩的坑它都写过了：播放地址是短效的，上游断了带着原来的位置再签一次（必要时降一档音质）；网易云的 404 是地区版权，别的 404 多半是「要登录或 VIP」，这两种各给一句文案；`Range` 一律带着转发（对 `Range` 回 200，Chromium 会以为不能拖动）。
- 播之前先问一声「这首是整首、试听片、还是没流」（`src/client/services/api/urls.js:16-40` 的 `onlineStreamInfo`），是试听片就明说是试听。

**本项目现状**：

- **「我喜欢」页点 ▶，其实是入库下载。** 不在曲库的歌，页面手里有下载服务（整机里一直有）就走 `playLikedFallback` → `addMissing`（`bundle/client/index.js:8819-8872`）：MusicBrainz 匹配 → 交给下载管线 → 写进 `~/Music/dsh-music/`。代码注释前后两句对不上——开头写「先问平台要临时播放地址直接开播」，紧接着写「有入库能力（download）时先入库（老语义，同 tick 浮层可见）；没入库能力才先取流」，实际按后一句走。想听一首、并不想收藏的歌，也会进曲库。
- 推荐页点 ▶ 是下载到试听缓存（`bundle/host/preview.js:1-4`，`~/.dsh/dsh-music/cache/preview/`，最多留 30 首，和入库、spotify-sync 共用一把锁——同一时刻只能下一首）。
- 取流其实已经有了，但只是备胎：主机 `/dsh-music/stream`（`bundle/host/stream.js:1-16`），客户端 `streamFirst`（`bundle/client/index.js:5286-5304`）。它只认 `item.sources` 里网易云 / QQ / 汽水的 id；而且把主机给的试听标记（`preview` / `clipStartMs`，`:3806`）丢掉了，播的是试听片也不说。主机这边没有「断了再签」，也没有「换低一档」。

**怎么落地**（大头在前三步）：

1. **把 ▶ 改回「只是听」**：`playLiked` 调个个儿，先取流，取不到再回下载。有平台 id 的歌（网易云 / QQ / 汽水导入的）直接问地址；没有平台 id 的（比如 Apple Music 导入的）先「搜一下再播」——复用 `bundle/host/platform-verify.js:100` 的核实器（标题拆成歌手 + 歌名、到平台公开搜索、`titleMatches` 两样都对上才认，`:1-40`）。这次要的不是核实记录，是那首歌的平台 id，顺手写回 `sources`，下次不用再搜。
2. **入库入口不动**：行尾「入库」、页头「入库 N 首」、点 ♥ 触发下载照旧。「想留」和「想听」从此是两个动作。
3. **试听片要说清楚**：`streamFirst` 把主机给的 `preview` / `clipStartMs` 传下去，播的是试听就在歌名旁标出来。
4. **主机补两样**（可以晚一步）：上游断了带着位置再签一次；失败原因分「地区没有 / 要 VIP / 要登录 / 平台抽风」，各给一句人话（和 §3.1 是同一张表）。—— ✅ 已做（`a734b1a`）
5. **听完才落盘**（可选）：取流时顺手写试听缓存，播完才转正。不做也不影响上面四步。—— 未做（可选项）

**成本**：第 1–3 步 M（测试主要加在 `playLiked` 和 `streamFirst` 两处）；第 4 步 S–M。

**验收**：「我喜欢」页点一首不在曲库的歌，几秒内出声，`~/Music/dsh-music/` 和试听缓存都不多出文件；点 ♥ 或「入库」照旧下载；一个平台都没登录（只有 Apple Music 导入）时搜不到、取不到流，就回退到现在的下载；断网时说的是「取不到流」，不是「文件可能已移动」。

### 3.17 各平台收藏的歌单 — ✅ 已落地（2026-12-10，存档点 `01325dd`）

> 落地形态：能力位 `caps.userPlaylists` + `caps.playlistKinds`（`bundle/host/providers/index.js`），三家都打开了——网易云两组（我建的 / 我收藏的），QQ 和汽水实测只拿得到「我建的」一组，所以只出一组。两条只读路由 `GET /dsh-music/api/liked-sync/playlists?provider=`、`GET …/liked-sync/playlist-tracks?provider=&id=&offset=&limit=`（`bundle/host/online-playlists.js`：和喜欢导入同一套登录态、按账号缓存 5 分钟、同一平台并发只打平台一次、没登录 401 且不发请求）；能力声明随 liked-sync 的 `status` 下发（`providers[平台].playlists.kinds`），界面按声明出来。客户端 `createOnlinePlaylistsService` + 「我喜欢」页顶部的「在线歌单」一块（按平台分组，某一家失败只坏它那一行：一句人话 + 重试）+ 歌单详情（返回 / 播放全部 / 点哪首从哪首播 / 滚到底取下一页）；歌单里的歌带平台 id，取流直接播，不入库、不下载（§3.16 同一条路）；主机只认曲库 id，这类歌不进主机队列。和原计划的差别：QQ 的「我收藏的」要另一套登录态的接口、汽水的收藏接口对一个只点过 ♥ 的账号只回空信封，这两家照实只出一组；没把听歌排行当歌单（本项目已有「听歌排行」）。
>
> **验证**：`tests/online-playlists.test.mjs`（17 项：网易云两组 + 翻页、QQ 自建 + 曲目新旧两套接口与兜底、汽水自建 + 游标翻页 + 缓存、归一、注册表、状态码、列表缓存、两条路由、能力声明），client-render-smoke §3.17 段（1165 → 1207，42 条：服务层 + 界面 + 接线），`scripts/verify-routes.sh` +3 条。验收里「退出登录后歌单入口消失」有测试（客户端跟着登录态走，开着的详情一并关掉）；「缓存清掉」没有单独做清空动作——主机缓存按账号 uid 认，退出 / 换账号后旧缓存读不到，5 分钟后自然过期。

**panel 怎么做**：

- 三个只读接口（`src/host/http/routes/online/library.js:173-285`）：`/online/my-playlists`（一个平台自建的 + 收藏的歌单）、`/online/playlist-groups`（所有支持的平台一次拿齐，**某个平台挂了只坏它自己那一组**）、`/online/playlist-songs`（一页 100 首，滚动加载）。
- 「哪些平台有这个能力」写在能力声明里（`capabilities.userPlaylists`，`folia-bridge/capabilities.js:34`），界面按声明出来，不写死哪几家。
- 歌单卡片分「自建」和「收藏」（`isOwned` / `kind: 'own' | 'collect'`）；平台的听歌排行（最近一周 / 年度 / 所有时间）也当成歌单插在最前面。

**本项目现状**：

- **网易云**：接口其实已经把所有歌单都返回来了。`bundle/host/providers/netease.js:190-214` 调的是 `/api/user/playlist`（一页 30 张），然后按「创建者是不是我」过滤，再只留一张「喜欢的音乐」——**收藏的歌单就在同一个响应里，被丢掉了**。
- **QQ**：能读自己建的（`fcg_user_created_diss`，`dirid === 201`），也能按 id 读任意歌单的曲目（`uniform_get_Dissinfo`，带 Cookie 能读私有的）；「我收藏了哪些」要另找一个接口（`qqmusic.js:99-160`）。
- **汽水**：`/luna/pc/me/playlist`、`/luna/pc/playlist/detail` 都在；和「收藏」有关的三条接口（`/luna/pc/me/collection/mixed` 等）对一个只点过 ♥ 的账号只回空信封（2026-12-07 实测），得先搞清要什么条件（`qishui.js:5-18`、`:62-64`）。
- 能力声明里没有这一项：`bundle/host/providers/index.js:1-13` 的 SPECS 里三家都只有登录、喜欢列表、账号、核实、取流这几类（网易云多一个搜索），没有歌单。

**怎么落地**：

1. 能力位先加：SPECS 里加 `userPlaylists` / `playlistTracks`，网易云和 QQ 打开，汽水先标「暂不可用」。界面按声明出来。
2. 网易云最省事：把那段过滤改成「我建的」和「我收藏的」两组，曲目接口不用动。
3. 两条只读路由（列出歌单、读歌单曲目），挂在现在的 `/dsh-music/api/liked-sync/…` 下面，用同一个账号、同一把 Cookie。
4. 「我喜欢」页加一个「在线歌单」入口，按平台分组；某个平台失败只提示那一组，别的照常。
5. 歌单里的歌都带着平台 id，取流直接能播（和 §3.16 配套）。

**只读**：往歌单里加歌、删歌、建歌单，都不做。

**成本**：M–L（网易云 M；QQ 的收藏列表、汽水要先探接口）。

**验收**：网易云登录后能看到自己建的和收藏的歌单，点进去能播；QQ 挂了不影响网易云那一组；退出登录后歌单入口消失、缓存清掉。

---

## 4. 工程做法（给维护者，也给模型）

### 4.1 落盘统一走「原子写 + .bak」—— ✅ 已落地（2026-12-10，存档点 `a5ddcf1`，收尾 `f86aed7`）

> 落地形态：`bundle/host/storage.js` 的 `writeJsonAtomic`（tmp → `fsync` → `rename`，替换前留 `.bak`，Windows 上 `EPERM` / `EBUSY` / `EEXIST` 等 40 毫秒重试一次）+ `withLock`（同路径的写串行）+ `readJsonWithBackup`（主文件坏了读 `.bak`）。`a5ddcf1` 把喜欢 / 歌单 / 下载 / 账号 / 入库留档这些用户数据改走它，并补了 `tests/storage.test.mjs`。`f86aed7` 收尾：下面「本项目现状」里数出来的几份手抄 tmp + rename（`reco/{index,discover,images,verify}.js`、`metadata/cache.js`）、回收站 sidecar、封面缓存和入库时下载的封面（二进制走新加的 `writeFileAtomic`：tmp + rename、不留 `.bak`）全部收走，主机里不再有第二份手写的落盘。回收站顺带补了两条：sidecar 半截回落 `.bak`；列表不把 `.info.json.bak` / `.tmp-*` 当条目，还原和彻底删除连它们一起清。有意保留的直接写只剩两处：诊断日志超过 512 KB 时清空（日志，不是状态）、`lock.js` 自己的 pid 文件。测试：`tests/storage.test.mjs` 7 项、`tests/trash.test.mjs` +2、`tests/verify-rank-test.mjs` +1。

**panel 怎么做**：`src/host/stores/json-store.js`。`writeJsonAtomic`：临时文件 → `fsync` → `rename`，替换前先把旧文件复制成 `.bak`；Windows 上 `rename` 偶尔被占用中的读挡住（`EPERM` / `EBUSY` / `EEXIST`），等 40 毫秒重试一次，再不行就整文件复制；`withJsonLock` 让同一路径的写串行；`readJsonWithBackup` 主文件坏了读 `.bak`。文件头一句说得很准：这些文件很小但是用户的（喜欢、歌单、统计、上次播放状态），进程写到一半被杀不能留下半截 JSON。

**本项目现状**：`bundle/host/storage.js:28-34` 的 `writeJson` 已经是 tmp + rename，但没有 `fsync`、`.bak`、并发锁，主机里没有任何一处 `.bak` 或 `.sync()`；同一个 tmp + rename 在 `accounts.js:40-42`、`metadata/cache.js`、`reco/{index,discover,images,verify}.js` 又各抄了一遍（一共 7 份）。真正非原子的是 `download.js:62`（下载运行记录）、`download.js:203`（续传清单）、`media-core.js:55`（核实留档，每条最多留 20 份）——都是直接 `writeFile` 覆盖。

**怎么落地**：`storage.js` 补齐 `fsync`、`.bak`、同路径串行、Windows 重试，读的时候主文件坏了退 `.bak`；所有 JSON 写入改走它。测试：半截 JSON 能从 `.bak` 恢复、并发写不丢更新。**成本**：S。

### 4.2 「清空插件数据」一张地图 + 覆盖测试

**panel 怎么做**：`src/host/app/data-clear.js`——「类别 → 要删的文件 + 要丢的内存副本」一张表，`STORE_OF_CATEGORY` 把每个类别显式列全（没有内存副本的写 `null`），`categoriesCovered()` 配合 `test/host/data-clear.test.mjs`：**新增一个类别没登记，测试就红**。两个顺序细节都写在注释里：先删文件再丢内存副本（反过来的话下一次写会把旧数据整个写回去）；`settings` / `accounts` 只能整体清空。AGENTS.md 那条「只加存储不更新清理视为未完成」就是靠这层落地的。

**本项目现状**：没有应用内清空入口，卸载说明是「手动删目录」。README 的「数据位置」表列了 12 项；本机 `~/.dsh/dsh-music/` 下实际有 29 项，其中 `downloads.json`、`library-cache.json`、`onboarding.json`、`reco-state.json`、`verifications/` 这几样本插件在读写了，README 里一次都没提。存储每加一处，表就更滞后一点——和 panel 加这张地图之前是同一种散法。

**怎么落地**：主机一张数据地图（喜欢 / 歌单 / 历史 / 偏好 / 缓存 / 歌词 / 回收站 / 日志 / 账号）+ 路由 + 设置页「数据」区。测试扫源码里的 `localStorage` 键和写进数据目录的文件名，没登记在地图里就红。**成本**：M。

### 4.3 一键验证 + AGENTS.md（建议最先做）

**panel 怎么做**：`npm run check`（17 项）+ `npm test`（165 个测试文件），命令块直接写进 `AGENTS.md`，配上「每做完一步打存档点」「没验证过的改动不要攒进存档点」「发版必须等用户明说」。

**本项目现状**：根目录有 `PRD.md`、`GOAL.md`、`TEAM.md`、`HANDOFF.md`、`CONSTRAINTS.md`，唯独没有「怎么验证」的单一入口。测试入口散在 `tests/*.test.mjs`（`node --test`，112 项）和 `scripts/` 下的 `*-test.mjs` / `*-smoke.mjs` 十几个（裸 `assert`，各自一条命令），再加上 `tests/` 里的 `cold-install-smoke`、`packaging-check`、`cold-start-audit`。README 的「验证状态」一行要列二十个名字。这不是猜的：本次会话维护响度均衡时就因为记错命令绕了几次（裸跑 `node --test` 会把别的目录的测试扫进来报 9 个失败；沙箱里 `npm pack` 要改 `npm_config_cache` / `npm_config_logs_dir` 才跑得起来）。

**怎么落地**：`scripts/verify-all.mjs` 一条命令跑全量，按「通过 / 失败 / 跳过」打汇总，任何一个失败就非零退出；根目录加 `AGENTS.md`，写清：验证命令、存档点纪律、发版要明示、改哪类文件要补哪类测试、**许可证红线（不抄 AGPL 代码）**、数据目录只写 `~/.dsh/dsh-music/`。**成本**：S。**收益**：之后每一批借鉴都少绕路，换会话、换模型也不用重新摸。

### 4.4 诊断加一个「环境自检」

**panel 怎么做**：上游 `516551f1`「诊断：舞台环境探针（主题来源 / 封面可加载 / Tailwind 生效 / 字体 / 尺寸）」。一次探针把**环境事实**写进日志，模型读日志就能判断「是不是环境问题」，不用猜。

**本项目现状**：`music_diagnostics` 有 `summary` 和 `query` 两个动作，只有事件没有环境。

**怎么落地**：加 `probe` 动作，一行一条写进诊断日志：数据目录可不可写、剩余空间、各曲库根还在不在、各有几个文件、上次扫描时间、下载要用的二进制在不在、平台登录态有没有（不打印凭据）、媒体路由自测（自己请求一次 `/dsh-music/audio`）、跨源头放行了哪些来源。**成本**：S–M。

### 4.5 起真插件的集成测试

**panel 怎么做**：`test/integration/runtime.test.mjs`——起真的 `apply`，临时 DSH home，假的 `webServer` 驱动路由，「最接近运行时、不依赖应用」；真实网络的用 `DSH_MUSIC_UPSTREAM=1` 门控。

**本项目现状**：`scripts/import-smoke.mjs` 只 `import` 入口并检查 `apply` / `inject` 的形状，**不执行 `apply`**。各路由都有自己的单测，但「装配有没有接对」没有运行时证据——回收站、诊断、取流接进 `routes.js` 靠的是单测加手测。

**怎么落地**：`tests/runtime-boot.test.mjs`：临时 DSH home + 假 `webServer`（`register` 收集路由表）+ 假 `tools` / `locale` → 调 `apply` → 断言关键路由都注册了、能请求通、`dispose` 之后不留东西。**成本**：M。

### 4.6 两个轻量哨兵（可选）

- **入口体积预算**：客户端现在是一个 866 KB 的单文件，没有构建、没有分包。panel 用 `test/client/client-chunks.test.mjs` 把「入口不超过预算」钉成断言（它从 17.9 MB 降到 3.4 MB 之后靠这个防回弹）。本项目先加一条预算断言防膨胀就够了；真要分包再照 panel 的 `chunks.json` 方案。
- **播放状态单一事实源**：panel 0.50.8 把 `state.playing` 删了，全部从媒体元素现算，「同一个事实只有一个存储点」。本项目的 `playing` 靠 `play` / `pause` / `playing` 事件维护（`bundle/client/index.js:6333-6338`），目前对得上，**不预先重构**；等真出现「按钮在跳、其实没声」这类不同步，照这个思路改。

---

## 5. 不建议借的

| 项 | 原因 |
|---|---|
| Folia 镜像 + 适配层 + SHA256 登记这套体系本身 | 它是为「逐字节跟一个上游」设计的；本项目没有要跟的上游，照搬等于白养 17 项检查。等真移植某个块时再对那一个块用 |
| 17 种歌词舞台、three / pixi 渲染栈、9 MB 视觉包 | 和「简约」的定位冲突；许可证也不允许（AGPL）。要也只是自己做一种 |
| HiFi（mpv 独占输出）、AutoEQ 耳机曲线库 | 重依赖、小众 |
| Navidrome / Subsonic、往平台歌单里增删歌、酷狗 / 波点、播客 | PRD 的非目标：本项目对平台**只读**。读歌单不算写，在借的清单里（§3.17） |
| 自建 i18n 词典 + 检查脚本 | 本项目已经走宿主的 locale 服务 |
| 「顺序 → 单曲 → 随机」一颗按钮轮转 | 本项目三态按钮用户已经习惯 |
| 运行时依赖 `pinyin-pro` | 用构建期生成表代替（§3.12） |
| 35 天 189 个版本的节奏 | 对方的节奏；本项目按存档点 + 明示发版 |

---

## 6. 建议的落地顺序

**第 0 批（先做，后面都省事）**：§4.3 一键验证 + AGENTS.md → §4.1 落盘加 `.bak`。

**第 1 批（体验补强，风险低，可以一条一个存档点）**：
§3.16 在线歌直接播（先做第 1–3 步）→ §3.1 播放失败策略（直接播以后取流失败会更常见，两条挨着做）→ §3.7 输入框播放控制按钮 → §3.3 睡眠定时器 → §3.4 队列三件套 → §3.2 重启续播 → §3.11 自动重扫。

**第 2 批（平台和 DSH 原生）**：§3.17 各平台收藏的歌单（网易云先做）→ §3.5 模型点歌工具 → §3.6 压低音量（接口 + 实现一起做了）→ §3.7 的歌词条（可选，默认不开，已做，`0ff8e3b`）。

**第 3 批（听感）**：§3.8 读 ReplayGain 标签 + 后台预量（已做，`d1d3449`）→ §3.10 均衡器（已做，`905cea4`）→ §3.9 无缝接播。

**随手做**：§3.14 新版本提示、§3.13 封面取色、§3.12 拼音搜索、§4.4 环境自检、§4.2 清空数据、§4.5 集成测试。

每一批的规矩不变：先写测试再接界面；主机和客户端各就各位后跑全量；每条通过就打存档点；版本号、tag、发布都等明示。

---

## 附：证据索引

**panel 侧（路径相对 `dsh-music-panel/`）**

| 主题 | 文件 |
|---|---|
| 失败策略（延迟跳曲 / 连续失败 / 取消） | `src/client/services/player/engine/online-failure.js`、`src/client/services/player/core.js`；上游提交 `031cc541` |
| 通俗文案 / 失败分类 | 上游提交 `be12fed2`、`5f2c805e`；`src/client/i18n/dicts/zh/library.js`（`page.playbackFailedNoReason`）、`settings-general.js`（`settings.autoSkipUnplayableDesc`） |
| 会话持久化 | `src/client/services/player/session/persist.js`、`src/host/stores/data`、`src/host/services/playback/playback.js` |
| 睡眠定时器 | `src/client/services/player/host/sleep-timer.js` |
| 队列行内动作 | `src/client/i18n/dicts/zh/panel.js:143-145`、`src/client/panel-v3/shell/queue.js` |
| 模型点歌 | `index.js:215-262`、`src/host/services/playback/control.js`、`src/client/services/player/engine/control-drainer.js`、`src/host/http/routes/control.js` |
| 压低音量 | `src/host/services/audio-focus/ducking.js`、`voice-input-monitor.js`、`src/client/services/player/host/audio-focus.js` |
| 输入框的两个槽位 | `src/client/app/plugin.js:218-262`、`src/client/components/ui/composer/cluster.js`、`composer/lyrics.js`、`src/client/stores/prefs/defaults.js:376-384` |
| 取流 / 听完才落盘 | `src/host/http/routes/online/streaming.js:38-320`、`routes/online/cache.js:38-80`、`src/host/services/media/cache-writer.js`、`src/client/services/api/urls.js:16-40` |
| 我的歌单 | `src/host/http/routes/online/library.js:173-285`、`src/host/providers/sources/folia-bridge/capabilities.js:34`、`folia-bridge/dto.js:188-202`、`src/client/components/online/playlist.js` |
| 整首预量 / ReplayGain | `src/client/services/player/effects/loudness/analyze.js`、`loudness/math.js`、`effects/volume-balance.js`、`src/host/services/media/replaygain.js` |
| 交叉淡入 / automix | `src/client/services/player/effects/crossfade.js`、`transition.js`、`services/automix/trackProfile.ts` |
| 均衡器 | `src/client/services/player/effects/eq/`、`engine/eq-control.js`、`src/host/stores/eq-presets.js` |
| 文件夹监听 | `src/host/services/media/watch.js`、`src/host/stores/config.js:20` |
| 拼音 | `src/host/services/media/library.js:91-103` |
| 封面取色 | `src/client/render/folia/folia-theme.js`、`folia-local-theme.js` |
| 检查更新 | `src/host/services/update/checker.js` |
| 原子写 + .bak | `src/host/stores/json-store.js` |
| 清空数据 | `src/host/app/data-clear.js`、`src/host/services/media/plugin-data.js`、`test/host/data-clear.test.mjs` |
| 环境探针 | 上游提交 `516551f1` |
| 集成测试 | `test/integration/runtime.test.mjs` |
| 分包预算 / 状态单一事实源 | `test/client/client-chunks.test.mjs`、`src/client/services/player/rules/playing.js` |
| 维护纪律 | `AGENTS.md` |

**本项目侧（行号对应 `2c1b988`）**

| 主题 | 位置 |
|---|---|
| 播放器初值 | `bundle/client/index.js:5568-5576` |
| 元素报错处理 | `bundle/client/index.js:6339-6344` |
| 播放状态靠事件维护 | `bundle/client/index.js:6333-6338` |
| `appendTrack` | `bundle/client/index.js:6174` |
| 队列页签（只有跳播） | `bundle/client/index.js:9469` 附近 |
| 槽位注册 | `bundle/client/index.js:12716`、`:12725`、`:12746`、`:12762` |
| locale 注册 | `bundle/client/index.js:12465` |
| 快捷键 | `bundle/client/index.js:11397` |
| 重新扫描 | `bundle/client/index.js:3666`、`:3849` |
| 取流（现有的） | `bundle/host/stream.js:1-16`；客户端 `bundle/client/index.js:5286-5304`（`streamFirst`）、`:3806`（`streamInfo`） |
| 点 ▶ 走下载 | `bundle/client/index.js:8819-8872`（`playLiked` / `playLikedFallback` / `addMissing`）、`bundle/host/preview.js:1-4`、`bundle/host/download.js:1-5` |
| 核实器（「搜一下再播」可复用） | `bundle/host/platform-verify.js:1-40`、`:100` |
| 平台能力声明 | `bundle/host/providers/index.js:1-13` |
| 歌单接口 | `bundle/host/providers/netease.js:190-214`、`qqmusic.js:99-160`、`qishui.js:5-18`、`:62-64` |
| 走带 / 偏好 / 迷你条让位 | `bundle/client/index.js:6240`（`prev`）、`:6256`（`toggle`）、`:1713-1719`（`readPrefs` / `writePrefs`）、`:11795`、`:11459` |
| 宿主的输入框槽位契约 | 本机 `app.asar`：`@deepseek-ai/dsh-cordis-client-runner/lib/client.js`、`@deepseek-ai/dsh-client-ui-conversation/lib/client.js` |
| 现有模型工具 | `bundle/host/diagnostics.js:207-211`、`bundle/host/main.js` |
| 落盘 | `bundle/host/storage.js:28-34`、`bundle/host/accounts.js:40-42` |
| 本地搜索 | `bundle/host/search.js` |
| 曲库扫描 | `bundle/host/library.js` |
| 入口检查（不执行 apply） | `scripts/import-smoke.mjs:18-22` |
| 失败隔离约束 | `CONSTRAINTS.md` 第 18 条 |
| 许可证 | `LICENSE`、`bundle/package.json` |
