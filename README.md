# dsh-music · 给 AI 时代留一间有呼吸感的本地音乐室

<p align="center"><img src="bundle/icon.png" alt="dsh-music logo — 戴耳机的蓝肥鱼" width="132"></p>

<p align="center">
  DeepSeek Harness Desktop（DSH）的 AI-Native 本地 + 在线音乐插件（<code>@vicyangorg/dsh-music</code> · MIT）<br>
  <b>零遥测、零后端、文件归你；Agent 听得懂现场、环境有声景、热爱可装帧。</b>
</p>

## 为什么做一款「AI-Native」音乐插件

大多数播放器只是曲库列表加一个播放键。`dsh-music` 在「全本地可控、文件归你、0 字节上传」的底线之上，围绕四个命题重塑 AI 时代的听歌体验：

1. **Agent 不失盲、策展零幻觉**
   - `music_context`（只读）让对话模型实时感知正在播放的歌、前后窗歌词、近 30 天口味倾向与最近凝固的「声音琥珀」。
   - `music_curate` 根据一句话心境，只从你的**真实已入库曲目**中按 `orderTracks` 编排歌单并写就策展序言（可选直接起播），绝不虚构不存在的歌。
   - `music_amber` 让模型也能在聊天中帮你检索或凝固某句打动人的歌词。
2. **零素材程序化声景与专注心流态**
   - Web Audio 原生实时合成 3 秒循环粉红/布朗噪声，经双二阶滤波塑造 `rain` / `snow` / `night` 自然底噪，支持 `auto` 随面板实时天气联动。
   - 音乐起播或电平升高时声景按 `measuredDb` 自动温和 Ducking，暂停后缓步回升；一键进入 `focusMode` 专注心流态，粒子与游动背景即刻退后。
3. **听过的记忆可以装帧（声音琥珀 & Mixtape）**
   - **声音琥珀（Lyric Amber）**：把正在唱的那句歌词、此刻笔记、天气标签与时间戳凝固进 `amber.json`，以同源 HTML 纸感书页引擎渲染导出 2× 高清 PNG。
   - **Mixtape 实体卡与无服务器配方**：任意歌单可生成黑胶/磁带 J-Card，并导出纯本地 Base64 配方码（`DSHM-MIX-v1:...`），复制进聊天即可跨机本地还原匹配，不经过任何中心服务器。
   - **耳朵年鉴 & 本周回声**：12 张故事页（封面拆封、十二耳相、年度字与封面取色印章、先猜后揭），全部本机生成。
4. **静水流深的视觉克制**
   - 琉璃质感小蓝鱼、歌曲页签轻量化呼吸条、明暗双主题实时跟随、网易云 / QQ / 汽水 / Apple Music / Spotify 收藏单向只读汇流——只取流、不改云端，点 ♥ 才经由核实入库。

> 版本说明：当前已发布稳定版为 `0.8.34`（AI-Native 演进四幕 + `docs/DESIGN.md` 视觉提纯）；**`0.9.0` 预留给下一次大变化**，随后按 `0.9.x` 递增，不使用 `v1.0`。完整逐版演进历史见 [CHANGELOG.md](CHANGELOG.md)。

## 界面预览

| 曲库 | 推荐 | 歌手页 |
| :---: | :---: | :---: |
| <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/library-shelf.webp" width="280" alt="曲库：我喜欢横幅 + 卡片横排"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/reco-hero.webp" width="280" alt="推荐：主打横幅 + 分组封面墙"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/artist-page.webp" width="280" alt="歌手页：横幅 + 歌曲墙"> |
| <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/liked-full.webp" width="280" alt="我喜欢完整列表"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/queue.webp" width="280" alt="播放队列"> | <img src="https://raw.githubusercontent.com/vicyangworld/dsh-music/main/bundle/docs/assets/history.webp" width="280" alt="收听历史"> |

## 安装与上手

在 DSH Desktop 中通过 `plugin_manager install_bundle` 安装（不要手改 profile 配置）：

```text
plugin_manager install_bundle  target=@vicyangorg/dsh-music@0.8.34
# 或使用本地开发目录：target=<项目>/bundle
```

安装后刷新页面，点击左侧栏「音乐」图标打开面板：
- **即刻聆听**：扫描本地曲库与内置 Starter 曲库；支持拼音首字母搜歌（`zjl` → 周杰伦）、逐字歌词（`LRC/YRC/QRC/KRC/AMLL`）、单曲歌词偏移、ITU-R BS.1770 K 加权响度均衡、10 段均衡器与曲间淡入。
- **跨端协同**：在聊天输入框上方显示实时歌词条，发送键旁挂载迷你播控浮窗；对话中直接调用 `music_control` / `music_context` / `music_curate` / `music_amber` / `music_diagnostics`。
- **喜欢同步**：支持网易云 / QQ 音乐 / 汽水音乐扫码只读导入、Apple Music（macOS `Music.app` 或网页桥接窗口）与内置 `spotify-sync`；推荐采用 7 相近 + 3 探索传统算法，先试听、喜欢才核实下载入库。

详细操作说明与完整模块清单见 [bundle/docs/DETAIL.md](bundle/docs/DETAIL.md)。

## 本地数据与红线

- **唯一写入口**：所有插件状态、缓存、歌词修正、歌单、声音琥珀（`amber.json`）、回收站与 7 天自清诊断日志均写于 `~/.dsh/dsh-music/`；入库音频只写 `~/Music/dsh-music/`；`~/Music/spotify-liked/` 仅作只读来源。
- **透明数据地图**：设置页「清空插件数据」严格对应 `bundle/host/data-map.js` 的 11 类数据账本（32 条落盘点 + 2 个浏览器存储键），支持分类或一键全清（不动本地曲库文件）。
- **设计红线**：不并发下载管线；绝不查看/移动/删除 `~/.config/spotify-sync/refresh_token`；推荐候选必须先核实留档再下载；歌手信息注明来源与日期；除明确请求外 0 外部遥测。

## 验证与开发

```bash
node scripts/build-client.mjs          # 零依赖组装 client/ 19 个模块 → bundle/client/index.js
node scripts/verify-all.mjs            # 全量自动化测试与一致性门禁
node scripts/visual-matrix.mjs         # 离线真实 Chrome 多视口/双主题/聊天栏 16 帧视觉矩阵巡检
```

- 演进细节与历史版本：`CHANGELOG.md`
- 发布流程、目录 PR 与版本校验明细：`docs/publishing.md`
- 工程规范与交付门禁：`AGENTS.md`
