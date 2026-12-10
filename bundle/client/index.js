/**
 * dsh-music — Client half (S1: 曲库 + 播放 + UI 骨架).
 *
 * Single self-contained browser artifact, registered through the Harness
 * module loader. No build step, no Harness Client package imports: React
 * comes from the browser module table; every color is a --dsw-alias-* theme
 * token so light/dark follow the host. Visible text goes through the Client
 * locale service (namespace `dshMusic`, zh + en).
 *
 * Surfaces (verified against ui-layout / ui-sidebar contracts):
 *   - sidebar.panellist : global "音乐" panel icon (owner props {size, active})
 *   - main (keyed)      : the music panel, key = 'music'
 *   - shell.overlay     : persistent mini player, mounted across navigation
 *
 * The audio engine is a singleton owned by apply() (NOT by any React
 * component), so playback survives main-panel switches; the mini player in
 * shell.overlay stays mounted and keeps controlling it.
 *
 * Host contract (agreed with 磐石, S1): same-origin HTTP routes under
 * /dsh-music — GET api/library, POST api/rescan, prefix audio/ (Range),
 * prefix cover/, GET api/events (SSE: library), GET api/library/version,
 * GET/POST api/settings. See bundle/host and docs for the Host half.
 */
window.__ModuleLoader__.load({
  id: '@vicyangorg/dsh-music',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useMemo, useRef, useCallback } = React;

    /* The mini player should sit above every panel/dialog of the DSH shell.
     * Portalling to <body> is the only reliable way to escape a host stacking
     * context; when react-dom is not in the module table we fall back to a
     * fixed, very high z-index node rendered in place. */
    let ReactDOM = null;
    try { ReactDOM = require('react-dom'); } catch { ReactDOM = null; }
    function portalToBody(node) {
      if (!ReactDOM || typeof ReactDOM.createPortal !== 'function' || typeof document === 'undefined') return node;
      return ReactDOM.createPortal(node, document.body);
    }

    const NS = 'dshMusic';
    const PANEL_ID = 'music';

    /* ================================================================
     * 1. Locale dictionaries (zh primary, en fallback)
     * ================================================================ */
    const zh = {
      themeTitle: '界面主题',
      themeClassic: '默认',
      themeRecord: '晨雾唱片',
      playgroundComing: '即将开发',
      playgroundLab: '音乐实验室',
      playgroundPlaylist: 'AI 歌单',
      playgroundBox: '音乐盲盒',
      playgroundStory: '共创故事',
      recordLocal: '本地曲库',
      recordLibraryDetails: '完整曲库',
      recordRecoDetails: '全部推荐',
      recordClose: '关闭',
      panel: '音乐',
      welcomeTitle: '欢迎使用 dsh-music',
      welcomeSub: '本地优先的音乐库与推荐。花一分钟告诉我你想听什么，我把界面调到合你口味。',
      settingsTitle: '设置',
      settingsHint: '喜欢列表同步 · 推荐口味 · 音乐库',
      settingsBack: '返回界面',
      settingsSaved: '已保存',
      settingsFirstRunNote: '第一次来？先把下面三项过一遍，之后随时能回来改。',
      setLikedTitle: '喜欢列表同步',
      setTasteTitle: '推荐口味',
      setLibTitle: '音乐库',
      setAutoRescanLabel: '曲库文件夹有变化时自动重扫',
      setAutoRescanHint: '开着：往曲库文件夹里放进新歌、改名或删除，几秒后自动重扫、面板跟着刷新；关了：只在点「重新扫描」时更新。',
      setAboutTitle: '关于',
      setAboutVersion: '当前版本 {version}',
      setUpdateCheckLabel: '自动检查新版本',
      setUpdateCheckHint: '开着：主机每 24 小时去 npm 上看一眼本包有没有更新的版本，只在真有更新时在这页顶部提一句；关了：一个请求都不发，想知道有没有新版本就自己看插件列表。',
      updateCheckNow: '现在检查',
      updateChecking: '正在查…',
      updateAvailable: '有新版本 {version}（当前 {current}）',
      updateAsk: '在对话里对模型说：把 dsh-music 插件更新到 {version}',
      updateCopy: '复制这句话',
      updateCopied: '已复制',
      updateCopyFailed: '复制没成：浏览器拦了剪贴板，请手动选中上面那句复制。',
      updateIsLatest: '已是最新（刚查过）。',
      updateCheckFailed: '这次没查成：npm 和镜像站都没回，稍后会自动再试。',
      bgTitle: '面板背景',
      bgLogo: '小蓝鱼',
      bgMist: '晨雾',
      bgDune: '暖沙',
      bgVinyl: '唱片',
      setLibLocalShort: '本地曲库',
      setLibStarterShort: '默认曲库',
      setPathHint: '留空则沿用已扫描的曲库。',
      /* 设置页「播放」：响度均衡（记录只在本机浏览器里；诊断只报「有没有生效」，不带测量值） */
      setPlayTitle: '播放',
      setPlayAutoSkipLabel: '放不出来时自动跳下一首',
      setPlayAutoSkipHint: '一首歌放不出来就停住并说明原因；队列里还有歌时等 3 秒自动跳下一首，连着放坏两首就停住。',
      setComposerLabel: '在聊天输入框显示播放控制',
      setComposerHint: '聊天框旁出现 ⏮ ▶/⏸ ⏭ 三颗按钮，不打开面板也能走带；播放时右下角的悬浮迷你条让位。',
      setComposerLyricsLabel: '在聊天输入框上方显示歌词条',
      setComposerLyricsHint: '聊天框正上方出一行当前歌词（音符 + 歌词，配色跟封面走），点一下进「正在播放」；没在放歌时不占位置。',
      setLoudnessLabel: '响度均衡',
      setLoudnessOn: '开',
      setLoudnessOff: '关',
      setLoudnessHint: '把每首歌往同一个响度水位上补：过响的压低、过轻的抬高。文件里带 ReplayGain 标签的直接按标签补；没标签的歌在面板开着、没放歌时后台量一遍（量过之前头一遍只压不抬）。记录只留在本机，关掉就恢复原样输出。',
      setLoudnessMeasuring: '正在测这首歌的响度…',
      setLoudnessWaiting: '点一下页面任意处后开始（浏览器要求先有一次操作才允许处理声音）',
      setLoudnessUnavailable: '当前这首歌用不了响度均衡，播放不受影响',
      setLoudnessActive: '已测得 {db} dBFS，补偿 {gain} dB',
      setLoudnessTag: '按文件里的 ReplayGain 标签：{db} dBFS，补偿 {gain} dB',
      setEqLabel: '均衡器',
      setEqHint: '十段（31 Hz – 16 kHz）：按口味挑一套预设，或自己拧。默认平曲、不动声音；抬起来的部分会先让出同样的余量，所以不削波、只会略轻一点。',
      setEqPresetLabel: '预设', setEqPresetFlat: '平曲', setEqPresetPop: '流行', setEqPresetClassical: '古典', setEqPresetRock: '摇滚', setEqPresetVocal: '人声', setEqPresetBass: '低音增强', setEqCustom: '自定义',
      setEqHeadroom: '整体让出 {db} dB 余量：抬起来的部分先压回去，不削波',
      setEqBandsLabel: '各段增益', setEqBandAria: '{hz} 这一段的增益',
      setEqBypassed: '均衡器现在用不了（这个环境，或这首歌浏览器没让插件处理声音），原样输出，播放不受影响',
      setFadeLabel: '曲间衔接',
      setFadeHint: '一首快放完时，下一首已经装好、在曲末交叉淡入几秒——中间没有空当。在线流和试听片段接不了，照常放完再加载。',
      setFadeOff: '直接切',
      setFadeSecs: '淡入 {n} 秒',
      settingsFinishHint: '完成后随时能从右上角「设置」回来修改',
      welcomeSkip: '先随便看看',
      welcomePoint1: '播放本地曲库，歌词与歌手资料齐全',
      welcomePoint2: '按你的口味推荐，喜欢的歌才入库',
      welcomePoint3: '所有数据只留在这台电脑上',
      welcomeTasteTitle: '你喜欢听什么？',
      welcomeTasteSub: '可以多选，也可以跳过；之后随时能在推荐里调整。',
      welcomeGenres: '流派',
      welcomeLanguages: '语言',
      welcomeLibTitle: '从哪里开始？',
      welcomeLibSub: '已经有本地音乐就选第一个；没有的话，我准备了一个免费的公共版权 starter 曲库。',
      welcomeLocalTitle: '使用我已有的音乐库',
      welcomeLocalBody: '扫描 ~/Music/dsh-music、spotify-liked 等默认目录',
      welcomeStarterTitle: '用插件默认 starter 曲库',
      welcomeStarterBody: '几首 CC0 / 公有领域曲目，逐首核实并署名',
      welcomeStarterHint: '曲目会串行取回到 ~/Music/dsh-music/starter，完成后自动入库；网络失败会跳过，不影响使用。',
      welcomeLocalHint: '完成后会立即扫描曲库并进入曲库页。',
      welcomeFinish: '完成',
      welcomeFinishLikes: '完成，去入库',
      welcomeStarterDownloading: '正在准备 starter 曲库…',
      welcomeStarterReady: 'starter 曲库已就绪',
      welcomeStarterSkipped: '网络不可用，已跳过 starter，稍后可在推荐页探索',
      welcomeCredits: '曲目与许可',
      welcomeEnter: '进入推荐',
      welcomeSaveFail: '保存失败，请重试',
      genre_jazz: '爵士',
      genre_classical: '古典',
      genre_electronic: '电子',
      genre_blues: '布鲁斯',
      genre_reggae: '雷鬼',
      genre_soul: '灵魂乐',
      genre_folk: '民谣',
      genre_metal: '金属',
      genre_funk: '放克',
      genre_ambient: '氛围',
      lang_zh: '中文',
      lang_en: '英语',
      lang_yue: '粤语',
      lang_ja: '日语',
      lang_ko: '韩语',
      lang_fr: '法语',
      lang_es: '西班牙语',
      lang_pt: '葡萄牙语',
      lang_it: '意大利语',
      welcomeTasteNote: '偏好只用于微调探索批次，不会锁死你的推荐；之后随时能改。',
      favsTitle: '我喜欢',
      favsEmpty: '还没有喜欢的歌——点任意歌曲的 ♥，它就会进入这里。',
      favsCardMuted: '还没入库 · 点击会先联网核实音源再下载，完成后播放',
      artistReadyToast: '歌手页已就绪',
      pageReadyToast: '页面已加载完成',
      closeNotice: '关闭提示',
      libTabsLabel: '曲库视图',
      libTabLibrary: '曲库',
      libTabLikes: '我喜欢',
      libHeroTitle: '{songs} · 约 {dur}',
      libHeroHours: '{h} 小时',
      libHeroMinutes: '{m} 分钟',
      libHeroSub: '{a} 位歌手 · {b} 张专辑',
      /* 三十六期：四个 tab 的横幅——封面即播放键，文案一套：随机播放{范围}；在播 → 暂停 / 继续 */
      tabHeroPlayTip: '随机播放{scope}',
      tabHeroScopeLibrary: '整个曲库',
      tabHeroScopeAlbum: '一张专辑',
      tabHeroScopePlaylist: '一张歌单',
      tabHeroScopeLikes: '我喜欢',
      albumHeroTitle: '{n} 张专辑',
      albumHeroSub: '{a} 位歌手 · 共 {k} 首',
      playlistHeroTitle: '{n} 张歌单',
      playlistHeroSub: '共 {k} 首 · 约 {dur}',
      likesHeroSub: '已入库 {n} 首',
      /* 三十三期：歌单（曲库内智能歌单） */
      libPlaylists: '歌单',
      playgroundPlaylistHint: '从你的曲库里挑一组歌，按你的说法编排成歌单',
      playlistGen: '生成歌单',
      playlistGenTitle: '生成歌单',
      playlistGenQuery: '想听什么',
      playlistGenQueryPh: '来点爵士、深夜放松、华语 老歌…（留空 = 随心听）',
      playlistGenHint: '只从你已入库的歌里挑：全部立即可播，不会出现找不到音源的条目。按你的听歌记录（完播、跳过、♥）打分，再按歌手、专辑交错编排。',
      playlistGenDuration: '时长',
      playlistGenMinutes: '{n} 分钟',
      playlistGenSongs: '{n} 首',
      playlistGenLang: '语言',
      playlistGenLangAny: '不限',
      playlistLangZh: '华语',
      playlistLangJa: '日语',
      playlistLangKo: '韩语',
      playlistLangEn: '欧美',
      playlistGenExplore: '探索比例',
      playlistGenExploreHint: '探索位 = 你喜欢或常听、但与这次说法不匹配的歌，穿插在正中之间换换口味。',
      playlistGenPerArtist: '每歌手最多',
      playlistGenGo: '生成',
      playlistGenBusy: '正在挑歌…',
      playlistsHint: '歌单按你的说法从曲库里挑歌并编排；随时重新生成或删除。',
      playlistsEmptyTitle: '还没有歌单',
      playlistsEmptyBody: '说一句想听什么，从你的曲库里挑出一组歌——全部已入库，立即可播。',
      playlistPlayAll: '播放全部',
      playlistOpen: '打开',
      nowFromPlaylist: '来自歌单「{title}」',
      nowFromLikes: '来自「我喜欢」',
      nowFromAlbum: '来自专辑「{title}」',
      playlistPlayingHint: '正在播放：{title} · 第 {i}/{n} 首',
      playlistDelete: '删除歌单',
      playlistDeleteConfirm: '删除歌单「{title}」？歌里的歌不受影响。',
      playlistRename: '改名',
      playlistBack: '返回歌单',
      playlistFrozen: '已封卷',
      playlistSourceGenerate: '智能生成',
      playlistSourceManual: '手动',
      playlistSourceStory: '原声歌单',
      playlistNonePlayable: '这张歌单里的歌都不在曲库里了，无法播放。',
      playlistMissingHint: '{n} 首的文件已不在曲库，已置灰。',
      playlistEmptyTitle: '歌单是空的',
      playlistEmptyBody: '这张歌单没有任何歌曲。',
      /* 三十四期：手动建单 */
      playlistNew: '新建歌单',
      playlistNameLabel: '歌单名',
      playlistNamePh: '给这张歌单起个名字',
      playlistDescLabel: '简介（可选）',
      playlistCreate: '创建',
      playlistAddSongs: '添加歌曲',
      playlistAddTitle: '添加歌曲到「{title}」',
      playlistAddSearchPh: '搜歌名或歌手',
      playlistAddSelected: '已选 {n} 首',
      playlistAddGo: '添加 {n} 首',
      playlistAddNone: '没有匹配的歌',
      playlistInPlaylist: '已在这张歌单里',
      playlistRemoveTrack: '从歌单移除',
      playlistEmptyManualBody: '这张歌单还是空的：点「添加歌曲」从曲库里挑。',
      likesEmptyTitle: '还没有喜欢的歌',
      likesEmptyBody: '在曲库里点 ♥，歌曲会自动入库并出现在这里。',
      dislikeBtn: '不喜欢',
      undislikeBtn: '取消不喜欢',
      undislikedBtn: '已标记不喜欢，点击取消',
      statDislikes: '不喜欢',
      dislikesTitle: '不喜欢的歌',
      dislikesEmpty: '还没有标记不喜欢的歌',
      /* 九期：名单入口与弹窗（取消喜欢名单 / 不喜欢名单） */
      dislikesEntry: '不喜欢的歌 ({n})',
      dislikesEntryHint: '推荐只避开这一首，不影响同歌手的其他歌；随时可撤销',
      listLoading: '正在加载…',
      removedListEntry: '已取消喜欢的歌 ({n})',
      removedListHint: '同步网易云 / QQ 音乐时先跳过这些歌（云端仍是喜欢状态），不再自动加回「我喜欢」。可以恢复喜欢，或忘记它让同步重新加回',
      removedListTitle: '已取消喜欢的歌',
      removedListEmpty: '名单是空的：取消喜欢的歌若在云端仍为喜欢，会出现在这里',
      removedListOn: '{d} 取消喜欢',
      removedRestore: '恢复喜欢',
      removedRestoreTitle: '重新标 ♥ 并移出名单（会入库）',
      removedForget: '忘记',
      removedForgetTitle: '移出名单：下次同步若云端仍喜欢，会重新加回',
      genre_pop: '流行',
      genre_rock: '摇滚',
      genre_hiphop: '说唱',
      genre_punk: '朋克',
      genre_country: '乡村',
      welcomePathLabel: '音乐目录（可选）',
      welcomePathPlaceholder: '~/Music/我的音乐',
      welcomePathHint: '留空则使用已经扫描到的曲库；填了会自动挂载并重新扫描。',

      tabLibrary: '曲库',
      tabReco: '推荐',
      tabNow: '正在播放',
      searchPlaceholder: '搜索歌曲、歌手或专辑',
      rescan: '重新扫描',
      rescanning: '扫描中…',
      tracksUnit: '首',
      artistsUnit: '位',
      previewBusy: '正在准备其他试听，请稍候…',
      playAll: '播放全部',
      shufflePlay: '随机播放',
      loading: '正在扫描曲库…',
      loadError: '曲库加载失败',
      retry: '重试',
      emptyLibraryTitle: '曲库还是空的',
      emptyLibraryBody: '搜歌手或歌名就能在线试听，喜欢的歌会自动入库；已有音乐也可以放进扫描目录。',
      emptyLikedTitle: '喜欢的歌已经带来，还没入库',
      emptyLikedBody: '导入网易云 / QQ 音乐只是标了 ♥、还没下载。点「入库」会逐首联网核实音源、找到的自动下载到曲库，进度在右下角实时可见；下载完就能在这里播放。',
      emptySearchCta: '搜歌手/歌名试听',
      emptyAddDirHint: '默认扫描目录（支持 mp3 / flac / m4a / wav 等）：',
      emptyRescanCta: '重新扫描曲库',
      emptyDirNote: '也可以在插件配置里用 directories 自定义扫描目录。',
      exploreChip: '探索批次',
      recoColdTitle: '还没有收听历史',
      recoColdBody: '先搜歌手或歌名试听，喜欢的歌会自动入库；听过几首后这里会按你的口味推荐。',
      unknownAlbum: '未知专辑',
      unknownArtist: '未知歌手',
      nowPlaying: '正在播放',
      queue: '播放队列',
      queueEmpty: '队列空空如也，去曲库点一首歌吧。',
      noTrackTitle: '还没有在播放的歌',
      noTrackBody: '去曲库挑一首，按下播放，这里会变成你的专属播放台。',
      goLibrary: '去曲库',
      play: '播放',
      pause: '暂停',
      paused: '已暂停',
      resume: '继续',
      /* §3.2 重启续播：重开之后摆回来的那一首 */
      resumePlay: '继续播放',
      resumeAt: '上次听到 {time}',
      resumeAtTitle: '队列和位置是重开之前存的，点一下从原位置接着放',
      locate: '定位',
      locateTitle: '定位到正在播放的歌曲',
      prev: '上一首',
      next: '下一首',
      shuffle: '随机播放',
      shuffleOn: '随机播放：开',
      repeat: '循环模式',
      repeatOff: '循环：关',
      repeatAll: '循环：列表循环',
      repeatOne: '循环：单曲循环',
      volume: '音量',
      mute: '静音',
      unmute: '取消静音',
      stop: '停止并关闭',
      miniLabel: '迷你播放条',
      openNow: '打开正在播放',
      playError: '播放出错',
      recoTitle: '推荐',
      recoBody: '基于你的收听历史，每批约 10 首：7 首口味相近 + 3 首强制探索（流派 / 语言 / 年代轮换，还有"意外之喜"位），帮你打破信息茧房。',
      recoNote: '每首候选都会先联网核实真实存在，附推荐理由；试听不占空间，喜欢的歌才自动入库到 ~/Music/dsh-music。',
      recoTaste: '口味相近',
      recoSimilar: '相近',
      recoExplore: '强制探索',
      recoVerify: '联网核实',
      searchEmpty: '没有匹配的歌曲，换个关键词试试。',
      untitled: '未命名',
      sourceSpotify: 'Spotify 收藏',
      sourceDsh: '推荐入库',
      sourceApple: 'Apple Music',
      seekLabel: '播放进度',
      playTrack: '播放这首歌',
      scanFailedHint: '请确认 Host 半已安装并启用（/dsh-music/api/library）。',
      networkError: '无法连接音乐服务，请确认插件 Host 半已启用。',
      /* §3.1 四类失败各一句人话：missing（文件不在了，旁边给「重新扫描」）/ platform（平台没给音频）/
       * network（网络或平台那边出了问题）/ unsupported（格式放不了）；blocked = 浏览器拦了自动播放；gone = 扫过了确实没有 */
      audioFailMissing: '这个文件已经不在曲库文件夹里了（可能被移动或删除）。',
      audioFailPlatform: '{platform}没有提供这首歌的音频，换一首试试。',
      audioFailNetwork: '网络或平台那边出了问题，稍后再试。',
      audioFailUnsupported: '这个文件的格式放不了，换一首试试。',
      audioFailBlocked: '浏览器拦住了自动播放，点一下播放键就能接着放。',
      audioFailGone: '重新扫描过了，曲库文件夹里确实没有这个文件。',
      audioFailPlatformAny: '平台',
      /* §3.16 第 4 步：在线歌拿不到整首的原因，各给一句人话（和 §3.1 是同一张表；平台抽风走 audioFailNetwork） */
      streamWhyRegion: '{platform}没有这首歌的版权（可能已下架或当前地区放不了）',
      streamWhyVip: '这首歌是{platform}的会员歌曲，当前账号听不了整首',
      streamWhyLogin: '这首歌是{platform}的会员歌曲，登录{platform}后再试',
      lyricsTitle: '歌词',
      lyricsNone: '暂无歌词，仅播放',
      lyricsLoading: '歌词加载中…',
      lyricsError: '歌词加载失败',
      lyricsRetry: '重试',
      lyricsSourceEmbedded: '内嵌标签',
      lyricsSourceLrclib: 'LRCLIB',
      lyricsSourceSidecar: '本地歌词文件',
      lyricsSourceNetease: '网易云音乐',
      lyricsSourceQq: 'QQ 音乐',
      lyricsSourceAmll: 'AMLL 歌词库',
      lyricsSourceWeb: '联网补齐',
      lyricsSourceManual: '手动修正',
      lyricsSource: '歌词来源',
      lyricsFixOpen: '歌词不对？',
      lyricsFixOpenAria: '反馈或修正这首歌词',
      lyricsFixManualEntry: '手动贴歌词',
      lyricsFixTitle: '歌词不对？',
      lyricsFixSub: '换一版、贴一版，或只说说哪里不对。修正只保存在本机。',
      lyricsFixReason: '哪里不对',
      lyricsFixReasonWrong: '是别的歌',
      lyricsFixReasonTiming: '时间轴对不上',
      lyricsFixReasonText: '有错字 / 漏字',
      lyricsFixReasonMissing: '歌词不全',
      lyricsFixReasonInstrumental: '纯音乐识别错了',
      lyricsFixReasonTranslation: '翻译有问题',
      lyricsFixReasonOther: '其他',
      lyricsFixNote: '补充一句说明（可选）',
      lyricsFixNotePlaceholder: '比如：这是另一个歌手的同名歌',
      lyricsFixCandidates: '换一版',
      lyricsFixUseHint: '点一版就用它',
      lyricsFixCandidatesLoading: '正在找其他版本…',
      lyricsFixCandidatesEmpty: '没找到其他版本，试试粘贴歌词',
      lyricsFixCandidatesError: '候选拉取失败',
      lyricsFixCurrent: '当前',
      lyricsFixArtistMatch: '歌手匹配',
      lyricsFixSynced: '带时间轴',
      lyricsFixWeak: '时长不符',
      lyricsFixScriptMiss: '疑似同名不同歌',
      lyricsFixPickedByYou: '你选的',
      lyricsFixPasting: '或粘贴正确歌词',
      lyricsFixPastePlaceholder: '[00:12.34] 第一句\n[00:15.00] 第二句\n……也可以只贴纯文本',
      lyricsFixSave: '保存',
      lyricsFixInstrumental: '这是纯音乐',
      lyricsFixReset: '恢复自动匹配',
      lyricsFixSend: '只反馈，不改',
      lyricsFixSendHint: '先选一个原因，或写一句说明',
      lyricsFixClose: '关闭',
      lyricsFixBusy: '处理中…',
      lyricsFixPicked: '已修正',
      lyricsFixPickedHint: '这版歌词是你修正过的，不会被自动匹配覆盖',
      lyricsFixUndo: '撤销',
      lyricsFixNotInstrumental: '这不是纯音乐？',
      artistOpen: '查看歌手',
      artistIntro: '简介',
      artistNews: '近期动态',
      artistTrivia: '逸闻趣事',
      artistSimilarArtists: '相似歌手',
      artistSimilarSongs: '相似歌曲',
      kindFact: '事实',
      kindRumor: '传闻',
      citeLink: '来源链接',
      citeSource: '来源',
      noSection: '暂无内容',
      statPlays: '播放次数',
      statSeconds: '总时长',
      statSongs: '歌曲数',
      statArtists: '歌手数',
      statSkipped: '跳过次数',
      statCompletion: '平均完整度',
      trendTitle: '近 7 天',
      topSongs: '常听歌曲',
      topUnplayable: '该歌曲当前不在曲库，无法播放',
      topArtists: '常听歌手',
      playsUnit: '次',
      modeOne: '单曲循环',
      modeOrder: '顺序播放',
      modeShuffle: '随机播放',
      hideMini: '隐藏迷你播放条',
      showMini: '显示迷你播放条',
      recoToday: '今日推荐',
      recoArtist: '歌手推荐',
      recoNew: '新歌推荐',
      recoSectionEmpty: '这一栏还没有内容，点「换一批」生成。',
      deleteTrack: '删除',
      revealTrack: '在 Finder 显示',
      deleteConfirm: '从曲库移除「{title}」？本地文件会移入回收站，可在「设置 → 回收站」还原。',
      deleteLikedConfirm: '这是 Spotify 收藏里的歌。删除只会移除本地文件（移入回收站，可在设置里还原），不会取消云端收藏。',
      deleteFailed: '删除失败',
      /* 二十五期：曲库行不再有 🗑，删文件挪到设置页的「已取消喜欢的歌 / 不喜欢的歌」名单里（主动点、二次确认） */
      deleteLocalBtn: '删除本地文件',
      deleteLocalTitle: '把这首歌的音频文件移入回收站（可在「设置 → 回收站」还原）；喜欢 / 不喜欢标记不受影响',
      /* 回收站：删掉的本地文件先挪到这里，设置页可还原 / 彻底删除（不自动清理） */
      trashEntry: '回收站',
      trashHint: '删除本地文件时先挪到这里，可随时还原或彻底删除；不会自动清理',
      trashTitle: '回收站',
      trashEmpty: '回收站是空的：删除本地文件后会先挪到这里',
      trashRestore: '还原',
      trashRestoreTitle: '放回原来的位置并重新扫描曲库；原位置被占就另存为「文件名 (restored)」',
      trashPurge: '彻底删除',
      trashPurgeTitle: '从磁盘永久删除这个文件，无法撤销',
      trashPurgeConfirm: '永久删除「{title}」？这一步无法撤销。',
      trashOriginal: '原位置',
      trashUnknownPath: '原位置未记录',
      trashRestored: '已还原「{title}」，曲库已重新扫描',
      dislikeFailed: '操作失败',
      searchTypeSong: '歌曲',
      searchTypeArtist: '歌手',
      searchWebTitle: '网上补全（MusicBrainz）',
      searchNoLocal: '本地曲库没有匹配，可以试试下面的在线补全。',
      styleBtn: '搜风格',
      stylePlaceholder: '描述一种风格，如：深夜爵士 / 粤语经典',
      styleLoading: '正在按风格检索并逐首核实，约需几十秒…',
      styleError: '风格搜索失败',
      styleEmpty: '没有匹配这个风格的已核实歌曲，换个描述试试。',
      interpretedAs: '理解为',
      styleChip: '风格',
      backToReco: '返回推荐',
      colToday: '今日推荐',
      colArtist: '歌手推荐',
      colNew: '新歌推荐',
      playColumn: '播放本栏',
      likeBtn: '喜欢',
      likedBtn: '已喜欢',
      unlikeBtn: '取消喜欢',
      previewLoading: '试听准备中，请稍候…',
      previewFail: '试听失败',
      previewNoVerify: '该曲目缺少核实记录，暂无法试听',
      previewLabel: '试听（不入库）',
      /* 二十七期：右下角浮层里的「试听缓存」块（点歌 → 缓存中 → 就绪可点播 / 失败原因） */
      previewFloatTitle: '试听缓存',
      previewFloatReady: '已就绪',
      previewQueued: '排队中',
      previewRowLoading: '试听准备中…',
      previewFloatHint: '试听缓存不入库，点 ♥ 才会下载',
      preview30s: '试听',
      preview30sTitle: '平台只提供 30 秒试听，播完自动切下一首',
      modeHintOne: '单曲循环：反复播放当前这首',
      modeHintOrder: '顺序播放：按队列依次播放',
      modeCycleHint: '点击切换播放模式',
      /* §3.3 睡眠定时器 */
      sleepTitle: '定时停止',
      sleepMinutes: '{m} 分钟后停',
      sleepAfterTrack: '播完这首停',
      sleepAfterShort: '播完这首停',
      sleepLeft: '剩 {time}',
      sleepCancel: '取消定时',
      /* §3.4 队列三件套 */
      addedNext: '下一首播放：{title}',
      queuePlayNext: '下一首播放',
      queueMoveEnd: '移到末尾',
      queueRemove: '从队列移除',
      sleepHint: '到点自动暂停。折起面板、切到别处都照走，重开之后剩的时间照算',
      sleepCycleHint: '点一下换一档：15 → 30 → 60 分钟 → 播完这首停 → 关',
      modeHintShuffle: '随机播放：每轮打乱不重复',
      artistPageBack: '返回',
      artistSongs: '歌曲',
      artistLoading: '正在打开歌手页…',
      artistError: '歌手页加载失败',
      artistNoSongs: '这位歌手暂时没有已核实的歌曲。',
      miniNeedsTrack: '播放任意歌曲后，这里会出现迷你播放条',
      miniCollapse: '收起',
      miniExpand: '展开',
      miniDrag: '点击打开正在播放 · 拖动调整位置',
      miniLyrics: '歌词',
      playList: '播放该列表',
      recoGenerate: '生成推荐',
      recoRegenerate: '换一批',
      recoGenerating: '正在生成推荐（每首候选先联网核实，约需半分钟）…',
      recoRefresh: '重新推荐本栏',
      recoRefreshHint: '只重算这一栏，其余两栏保持当天已固化的内容',
      recoRefreshing: '正在重新推荐这一栏…',
      colEndToday: '共 {n} 首 · 已到底',
      colEndArtist: '共 {n} 位歌手 · 已到底',
      colEndNew: '近期新发行 · 核实到 {n} 首',
      /* 收口区展开（列表明显短于栏高）时才显示的正文与按钮 */
      colEndTodayBody: '今日份已全部展示，明天再来会有新一批',
      colEndArtistBody: '按曲库口味推断，点开可查看歌手页',
      colEndNewBody: '来自曲库歌手的新发行、口味流派近况与华语新歌榜（近半年为主，不够时放宽到一年），每张专辑最多 2 首，核实通过后才展示',
      colEndNewCta: '换一批新歌',
      heroPlay: '先听这首',
      heroPlayAll: '播放全部 {n} 首',
      heroTocTitle: '今天这 {n} 首',
      heroTocFoot: '往下还有新歌 {n} 首、歌手 {m} 位',
      groupBecause: '因为你常听 {seed}',
      groupExplore: '换换口味',
      groupSurprise: '意外之喜',
      groupMore: '更多推荐',
      groupPlay: '播放这组',
      favsLatest: '最近添加',
      listModeWall: '封面墙视图',
      listModeList: '曲目单视图',
      listModeToggle: '切换封面墙 / 曲目单',
      libSongs: '歌曲',
      libAlbums: '专辑',
      albumBack: '返回专辑列表',
      albumOpen: '打开专辑',
      playAlbum: '播放专辑',
      albumNone: '未归专辑',
      albumVarious: '{n} 位歌手',
      albumTracks: '{n} 首',
      recoRefreshBusy: '这一栏正在生成中，请稍后再试',
      recoEmptyTitle: '还没有推荐',
      recoEmptyBody: '基于你的收听历史生成一批 10 首：7 首口味相近 + 3 首强制探索（流派/语言/年代轮换），每首都先联网核实真实存在，杜绝幻觉歌曲。多听几首歌，推荐会更懂你。',
      recoError: '推荐生成失败',
      downloadTitle: '入库队列',
      downloadBtn: '入库',
      downloading: '入库中…',
      downloadDone: '已入库',
      downloadFail: '失败',
      downloadPlay: '已入库，曲库已刷新，可直接播放。',
      downloadClose: '关闭下载面板',
      downloadCollapse: '收起',
      downloadExpand: '展开',
      downloadQueued: '排队中',
      downloadSkip: '已存在',
      downloadFinished: '已结束',
      downloadPillRunning: '入库中 {done}/{total}',
      downloadPillDone: '已入库 {ok} 首',
      downloadPillDoneFail: '已入库 {ok} 首，{fail} 首失败',
      downloadSummary: '完成：{ok} 首入库，{fail} 首失败',
      downloadSummaryAll: '全部 {ok} 首已入库',
      downloadOpenLibrary: '打开曲库',
      downloadPlayOne: '播放这首',
      downloadError: '入库失败',
      downloadIdle: '暂无入库任务',
      syncBtn: '同步 Spotify',
      syncing: '同步中…',
      syncCloud: '云端收藏',
      syncAdded: '新增入库',
      syncRemoved: '云端移除',
      syncOk: '本地已有',
      syncFail: '失败',
      syncMissing: '本地缺失',
      syncError: '同步失败',
      /* 喜欢列表导入（网易云 / QQ 音乐，只读） */
      importBtn: '导入喜欢列表',
      importBtnHint: '从网易云音乐 / QQ 音乐 / 汽水音乐的「我喜欢」只读导入到本地（不下载）',
      /* §3.17 在线歌单（只读） */
      onlinePlTitle: '在线歌单',
      onlinePlOwn: '我建的',
      onlinePlCollect: '我收藏的',
      onlinePlLoading: '正在读取歌单…',
      onlinePlFail: '{platform}的歌单没拿到',
      onlinePlNone: '在{platform}还没有歌单',
      onlinePlBack: '返回我喜欢',
      onlinePlLoadMore: '加载更多',
      onlinePlLoadingMore: '正在加载…',
      onlinePlEmpty: '这张歌单里还没有歌',
      onlinePlFailTracks: '歌单里的歌没拿到',
      onlinePlCount: '{n} 首',
      importTabNetease: '网易云音乐',
      importTabQq: 'QQ 音乐',
      importTabQishui: '汽水音乐',
      importQishuiQrStep1: '用汽水音乐 App 扫码登录',
      importQishuiQrHint: '打开汽水音乐 App，点首页右上角的「搜索」（放大镜），再点搜索页右上角的「扫码」图标（取景框），对准二维码后在手机上点「确认登录」。请用汽水音乐 App（不是抖音）：抖音扫到会打开一个已失效的网页。',
      importQishuiQrNote: '导入的是你在汽水音乐里的「我喜欢的音乐」歌单（点 ♥ 收藏的歌都在里面）；汽水不提供收藏时间，列表按平台返回顺序记。',
      importQishuiUnsignedNote: '没找到 Chrome，这次走的是未签名通道：能出码，但扫码后可能被汽水服务端限流、一直停在「等待扫码」。装好 Chrome 后点「重新生成」再试。',
      prvQishuiHow: '汽水 App 扫码连接',
      importQrLoading: '正在生成二维码…',
      importQrWaiting: '等待扫码…',
      importQrConfirmed: '已扫码，请在手机上确认登录',
      importQrDone: '登录成功',
      importQrExpired: '二维码已过期，请重新生成',
      importQrRegenerate: '重新生成',
      importQrHint: '打开网易云音乐 App → 左侧菜单「我的」→ 右上角「+」或设置里的「扫一扫」，对准二维码，登录后自动完成连接。',
      importQqConnect: '连接',
      importConnecting: '连接中…',
      importSyncNow: '导入到「我喜欢」',
      importSyncing: '导入中…',
      importReQr: '重新扫码登录',
      importDisconnect: '断开连接',
      importResDisliked: '本地 👎 跳过',
      importResUnavailable: '云端已下架',
      importResRemoved: '云端已移除',
      importResRemovedHint: '仅提示：不会取消本地 ♥，也不会删除文件',
      importResUnlinked: '已取消喜欢未加回',
      importResUnlinkedHint: '这些歌云端仍是喜欢，但你本地取消过 —— 按取消喜欢名单跳过。点开可查看、恢复或忘记',
      importDoneLine: '已导入 {total} 首到「我喜欢」：新增 {added}，之前已有 {existed}',
      importNextHint: '导入只是标了 ♥、还没下载。下一步到「我喜欢」点「入库」：先联网核实音源再下载，完成后就能在曲库里播放。',
      importViewLikes: '去「我喜欢」入库',
      importQrStep1: '用手机扫码登录',
      importQrStep2: '登录后自动导入到「我喜欢」',
      importAutoNote: '扫码并在手机上确认后会立刻导入一次。登录凭据只保存在本机、不上传；插件只读你的「我喜欢的音乐」，不改云端任何内容。',
      importQqPrivacy: '登录凭据只保存在本机（~/.dsh/dsh-music/accounts.json，权限 0600），不上传；可随时断开连接。',
      importQqQrStep1: '用手机 QQ 扫一扫登录',
      importQqQrHint: '打开手机 QQ → 右上角「+」→「扫一扫」，对准二维码，在手机上确认登录。',
      importQqBusyHint: '手机提示「登录频繁」？今天扫码次数太多，等 30 分钟～2 小时再试，期间别反复扫。',
      importQqQrNote: '登录后自动导入到「我喜欢」。用微信登录 QQ 音乐的账号扫不了，请改用 Cookie。',
      importQqUseCookie: '用 Cookie 连接（微信登录的账号）',
      importQqUseQr: '改用手机 QQ 扫码',
      importQrReportHint: '重新生成后再扫一次；还是不行的话，把括号里的内容发给我们。',
      prvQqHowCookie: '扫码或粘贴 Cookie',
      importQqStep1: '在浏览器登录 QQ 音乐网页版',
      importQqOpen: '打开 y.qq.com',
      importQqLoginHint: 'QQ 或微信登录都可以，登录后别关这个标签页。',
      importQqStep2: '复制登录凭据到剪贴板',
      importQqCopy: '复制命令',
      importQqCopied: '已复制',
      importQqStep2Hint: '在 y.qq.com 页面打开开发者工具（{keys}）→ Console，粘贴命令并回车',
      importQqFallback: '命令不好用？在 y.qq.com 打开开发者工具（{keys}）→ Network → 刷新页面 → 点任意一个请求 → 复制 Request Headers 里的 Cookie 整行。',
      importQqStep3: '粘贴到这里，自动连接并导入',
      importQqPlaceholder: '粘贴 Cookie，例如 qm_keyst=…; uin=…',
      importQqNeedKey: '没拿到登录凭据（qm_keyst）。请先在 y.qq.com 登录，再按上面的方法复制一次。',
      importKnownLine: '已导入 {n} 首',
      importLastSyncLine: '上次 {time}',
      prvNeteaseHow: '扫码连接',
      prvQqHow: '扫码连接',
      spStep1: '安装 spotify-sync 命令行（可选）',
      spStep1Ok: '已检测到 spotify-sync，这一步不用管。',
      spStep1Hint: '还没检测到 spotify-sync 命令。这是可选功能，没有它也能听歌；装好后点「重新检测」，或在插件配置里指定 syncCommand / syncScriptPath。',
      spInstallGuide: '安装方法：把 spotify-sync 技能目录里的 scripts/sync.py 链接到 PATH 上的某个目录，例如 `ln -s <技能目录>/scripts/sync.py ~/.local/bin/spotify-sync`，然后点「重新检测」。也可以在插件配置里把 syncScriptPath 指向 sync.py（不需要执行位，插件会用 python3 -I 运行）。',
      spSearched: '已查找：{dirs}',
      spFoundCli: '已找到：{path}（直接运行）',
      spFoundScript: '已找到脚本：{script}（由 {python} -I 运行）',
      spRecheck: '重新检测',
      spStep2: '完成 Spotify 授权',
      spStep2Ok: '已找到授权凭据。',
      spStep2Hint: '还没找到授权凭据。登录凭据由 spotify-sync 自己保管（~/.config/spotify-sync/refresh_token），本插件只检查文件在不在、从不读取。按 spotify-sync 的说明登录授权一次，再点「重新检测」。',
      spStep3: '同步收藏到本地曲库',
      spBody: '新增的收藏会下载到 ~/Music/spotify-liked 并并入曲库；已有的不重复下载。',
      spStateNoCli: '未安装',
      spBundledScript: '使用插件内置的 spotify-sync 脚本（由 {python} 运行，无需另外安装；只需 yt-dlp、ffmpeg、ffprobe 在 PATH 或常见目录里）。',
      spToolMissing: '还缺：{tools}。安装后点「重新检测」（macOS：brew install yt-dlp ffmpeg；Debian/Ubuntu：sudo apt install yt-dlp ffmpeg；yt-dlp 还需要 deno 用于过 YouTube 的 JS 校验）。',
      spAuthBtn: '完成 Spotify 授权',
      spAuthHint: '还没授权。点下面的按钮：插件会用 PKCE 方式打开 Spotify 登录页（只申请「读取收藏」权限），登录并同意后凭据会保存到本机 ~/.config/spotify-sync/refresh_token（插件不会读取它）。首次需要在自己的 Spotify 开发者后台建一个 App，重定向地址填 http://127.0.0.1:8888/callback，Client ID 写进 ~/.config/spotify-sync/config.json 或环境变量 SPOTIFY_CLIENT_ID——详见 bundle/spotify-sync/README.md。',
      spAuthWaiting: '等待你在浏览器里完成授权…（授权页没弹出来就点「打开授权页」）',
      spAuthOpen: '打开授权页',
      spAuthCancel: '取消',
      spStateNoAuth: '待授权',
      spStateReady: '已就绪',
      spStateChecking: '检测中…',
      setLikedSub: '把你在音乐 App 里「喜欢」的歌带进来：只读、不改云端；导入的歌先进「我喜欢」，想听再入库。',
      addMissing: '入库（联网核实后下载）',
      addMissingQueued: '已加入入库队列，完成后自动出现在曲库',
      addMissingQueuedFront: '「{title}」已置顶到入库队列，下载完成后自动出现在曲库',
      nowLikesLabel: '喜欢 / 不喜欢',
      addMissingSearching: '还没入库：正在找已核实的音源，找到就加入下载队列…',
      /* 十八期：一键入库（主机 ingest.js 任务 + 右下角浮层进度） */
      addMissingBatch: '入库 {n} 首',
      addMissingBatchHint: '逐首联网核实音源，找到的自动分批下载（串行、不并发）；进度在右下角，可随时停止',
      addMissingNoneBatch: '这些歌暂时都没找到可靠音源',
      ingestStarted: '已开始一键入库：逐首核实音源，找到的自动下载；进度见右下角',
      ingestTitle: '一键入库',
      ingestProgress: '核实音源 {done}/{total} · 找到 {found} · 未找到 {none}',
      ingestPill: '核实音源 {done}/{total}',
      ingestPillNone: '{none} 首没找到可靠音源',
      ingestStop: '停止',
      ingestStopped: '已停止',
      ingestStopAll: '停止入库',
      ingestStopProgress: '停止入库 · {done}/{total}',
      ingestStopHint: '停止核实 / 下载，取消还没下载的歌（正在下载的会中断；已下载的保留）',
      ingestStopDownloading: '停止入库 · 下载 {done}/{total}',
      downloadStop: '停止下载',
      downloadStopHint: '取消所有还没下载的歌（正在下载的会中断；已下载的保留）',
      downloadCancelled: '已停止',
      downloadCancelledCount: '已停止 {n} 首',
      downloadStuck: '有 {n} 首没处理完（下载管线中断过）——可点「重试」，或重启插件后自动续跑',
      downloadRetry: '重试',
      ingestFinished: '核实完成：{found} 首交给下载，{none} 首没找到',
      ingestFailedSuffix: '，{failed} 首出错',
      ingestChecking: '核实音源中…',
      ingestQueued: '已交给下载',
      ingestNone: '没找到可靠音源',
      ingestNoneCands: '没找到可靠音源 · 有 {n} 个候选可选',
      ingestSkip: '已在曲库',
      ingestError: '核实出错',
      matchCandidates: '没有完全对上的 · 请从候选里选',
      addMissingNone: '没找到可靠的音源，去曲库搜「{title}」试试',
      /* 十七期：自动匹配没对上时的候选选择弹窗（MusicBrainz 上最接近的录音，由用户拍板） */
      matchPickTitle: '为「{title}」选音源',
      matchPickSub: '没找到 {artist} 的原版录音。下面是 MusicBrainz 上歌名最接近的录音，看准歌手和版本再入库：',
      matchPickList: '候选录音',
      matchPickOtherArtist: '歌手对不上（可能是翻唱）',
      matchPickLive: '现场版',
      matchPickBootleg: '非官方发行',
      matchPickFirst: '首次发行 {date}',
      matchPickReleases: '{n} 个发行版本',
      matchPickNote: '入库前仍会联网核实并留档；不确定就先别选，点歌名去曲库搜搜看。',
      matchPickNone: '都不是，取消',
      matchPickConfirm: '入库所选',
      matchPickQueueing: '正在核实…',
      addReady: '已找到可靠音源，点击入库',
      addNone: '暂未找到可靠音源，点击再找一次',
      /* 十九期：行尾「入库」动态态 */
      addChecking: '正在核实音源…',
      addQueued: '排队入库中 · 第 {n} 位',
      addSearching: '正在搜索音源…',
      addDownloading: '下载中 {pct}%',
      addMuxing: '下载完成，正在封装…',
      addDone: '已入库',
      addFailed: '上次没入库成功：{note}，点击重试',
      addMismatch: '已入库，但时长与原版相差较大，请听一下确认',
      addCandidates: '自动没对上，有 {n} 个候选，点击选择',
      downloadQueuedPos: '排队 · 第 {n} 位',
      downloadMismatch: '时长不符',
      scanProgress: '查找音源 {done}/{total} · 已找到 {found}',
      scanHint: '导入后会在后台逐首核实音源（MusicBrainz / 网易云·QQ 歌曲页）；找到的行会亮起实心入库图标，点歌也会直接入库',
      addMissingHint: '这些歌只标记了 ♥、还没下载。点歌后面的入库按钮会先联网核实再下载。',
      importEnabledOff: '主机已关闭喜欢列表导入（配置项 likedSync = false）',
      importCookieEmpty: '请先粘贴 Cookie',
      srcNetease: '网易云',
      srcQq: 'QQ 音乐',
      srcQishui: '汽水音乐',
      tabHistory: '历史',
      historyTitle: '收听历史',
      historyEmpty: '还没有播放记录，去曲库放几首歌吧。',
      historyLoading: '历史加载中…',
      historyError: '历史加载失败',
      historySkipped: '跳过',
      historyComplete: '完整度',
      verified: '已核实',
      statDaily: '最近 7 天播放',
      playsUnitN: '{n} 次',
      miniToggle: '迷你条',
      miniMore: '更多操作',
      miniDislikeHint: '只针对这一首：推荐不再推它，不影响同歌手的其他歌',
      /* 二十五期：👎 / 撤销 👎 之后的一条轻提示（迷你条 ··· 菜单里点完菜单就关了，没有这条就像没反应） */
      dislikeToast: '已不喜欢「{title}」· 推荐不再推它',
      dislikeToastCleared: '已不喜欢「{title}」· 同时取消了 ♥',
      undislikeToast: '已取消不喜欢「{title}」',
      miniFabPlaying: '正在播放：{title} — {artist}（点击展开）',
      miniFabPaused: '已暂停：{title} — {artist}（点击展开）',
      /* 二十六期：面板底部播放栏 + 迷你条开关的新语义（面板内由播放栏控制，悬浮条只在离开面板后出现） */
      barLabel: '播放栏',
      /* 前奏 / 没有同步歌词时的中央提示（0.8.19） */
      barIntro: '前奏',
      barIntroAria: '前奏还剩 {time}，即将「{line}」。点击打开正在播放',
      barInstrumental: '纯音乐',
      barNoSynced: '暂无同步歌词',
      barNoSyncedAria: '只有文本歌词，没有时间轴。点击打开正在播放查看',
      barNoSyncedHint: '仅有文本歌词，进「正在播放」查看',
      barNoLyrics: '暂无歌词',
      barNoLyricsHint: '点任意处进「正在播放」重新查找，或手动贴歌词',
      barNoLyricsAria: '暂时没有找到歌词。点击打开正在播放，可重新查找',
      barInstrumentalHint: '纯音乐，没有歌词；识别错了可进「正在播放」修正',
      barInstrumentalAria: '纯音乐，没有歌词',
      barLyricsError: '歌词加载失败',
      barLyricsErrorHint: '点任意处进「正在播放」重试',
      barLyricsErrorAria: '歌词加载失败。点击打开正在播放重试',
      lyricsInstrumental: '这首歌是纯音乐，没有歌词',
      lyricsNotFound: '没有找到歌词',
      lyricsNotFoundBody: '已查过本地歌词文件、内嵌标签、LRCLIB、网易云和 QQ 音乐。',
      lyricsSearchAgain: '重新查找',
      miniToggleHint: '悬浮迷你条已开启：离开音乐面板后显示；面板内由底部播放栏控制。点击关闭',
      /* 二十九期：开关要让人看懂——图标分「开 / 关」两枚，标签 / 提示 / 轻提示都把状态说出口 */
      miniToggleOn: '迷你条：已开启',
      miniToggleOff: '迷你条：已关闭',
      miniToggleHintOff: '悬浮迷你条已关闭：离开音乐面板后不再悬浮。点击开启',
      miniShownToast: '悬浮迷你条已开启 · 离开音乐面板后显示',
      miniHiddenToast: '悬浮迷你条已关闭 · 离开音乐面板后不再显示',
      backTo: '返回{target}',
      artistPageTitle: '歌手',
      confirmDeleteTitle: '删除本地音频',
      confirmDeleteBtn: '移入回收站',
      cancelBtn: '取消',
      durationHours: '{h} 小时 {m} 分',
      durationMins: '{m} 分',
      dayToday: '今天',
      dayYesterday: '昨天',
      lyricsClickHint: '点击歌词跳转',
      tabNowQueue: '接下来播放',
      searchMatchedCount: '匹配 {shown} / {total} 首',
      histSummaryFoot: '{songs} 首歌 · {artists} 位歌手 · 平均完整度 {pct}%',
      histSummarySkip: '{n} 次跳过',
      histSummaryDislike: '{n} 首不喜欢',
      panelCrashedTitle: '音乐面板出了点问题',
      panelCrashedBody: '这一页渲染时出错，已在这里兜住：其他页面和迷你播放条不受影响。',
      panelCrashedReset: '回到曲库',
      /* 十九期：Apple Music 收藏 / 歌单同步（网页书签脚本 · macOS Music.app · 隐私导出文件） */
      importTabApple: 'Apple Music',
      appleStateNever: '未同步',
      appleStateReady: '已同步 · {n} 首收藏',
      appleStatePartial: '快照不完整 · {n} 首',
      appleStateBusy: '同步中…',
      appleIntro: '只读取你自己的「喜爱的歌曲」与个人歌单，不碰 Apple ID 密码和登录凭据；三台电脑（macOS / Windows / Linux）走同一条网页脚本路径，macOS 另可由 Music.app 自动同步。',
      appleEnabledOff: '主机已关闭 Apple Music 同步（配置项 appleMusic = false）',
      appleMethodWeb: '网页脚本',
      appleMethodNative: 'Music.app',
      appleMethodFile: '导入文件',
      appleWebStep1Title: '把「{label}」拖到书签栏',
      appleWebStep1Hint: '拖不动就复制脚本：在 music.apple.com 页面按 ⌥⌘J / F12 打开控制台粘贴运行（Chrome 首次需先输入 allow pasting）。书签长期可用，DSH 重启也不用重拖；每次点击同步一次。',
      appleWebStep2Title: '打开 music.apple.com 登录，然后点书签栏里的它',
      appleWebStep2Hint: '脚本在页面内读取「喜爱的歌曲」与歌单，下载一个 apple-music-日期.dsh-music.json 到 {dir}；Apple 页面的安全策略不允许脚本直接连本机，所以请回到「导入文件」里选它。',
      appleWebStep2HintAuto: '点完就结束：脚本在页面内读取「喜爱的歌曲」与歌单，下载到 {dir}，dsh-music 会自动导入（只认自己书签导出的文件），结果会显示在这里。',
      appleAutoImported: '已自动导入刚才下载的 Apple Music 文件。',
      appleWebBookmarkLabel: 'Apple Music → dsh-music',
      appleWebDragTitle: '按住拖到浏览器书签栏（Safari 为「个人收藏」栏）',
      appleGenScript: '生成脚本',
      appleCopyScript: '复制脚本',
      appleCopyFailed: '复制失败：浏览器拒绝了剪贴板访问，请手动全选复制',
      appleOpenSite: '打开 music.apple.com',
      appleProgress: '正在接收 {n} / {total} 首',
      appleProgressIdle: '等待页面回传…',
      appleNativeHint: '直接读取 Music.app 里标为「喜爱」的歌曲（与界面语言无关）和你的歌单；同步时会顺手打开 Music.app。',
      appleNativeHintAuto: '直接读取 Music.app 里标为「喜爱」的歌曲（与界面语言无关）和你的歌单，不用手动操作：DSH 启动后自动同步一次，之后每 {h} 小时一次（Music.app 没开就每 10 分钟补试）。',
      appleNativeStatus: 'Music.app {state}',
      appleNativeRunning: '运行中',
      appleNativeNotRunning: '未运行',
      appleNativeNoAutomation: '未授权自动化：首次同步时系统会弹窗，请允许',
      appleNativeSync: '立即同步',
      appleNativeUnsupported: 'Music.app 原生读取仅 macOS 可用；Windows / Linux 请用网页脚本。',
      appleFileHint: '支持 privacy.apple.com 导出的「Apple Music Likes and Dislikes.csv」「Apple Music Library Activity.json」，以及本插件网页脚本导出的 JSON。文件只在本机解析，不会上传。',
      appleFilePick: '选择文件',
      appleFileParsing: '解析中…',
      applePlaylists: '歌单',
      applePlaylistsEmpty: '还没有歌单快照：先用网页脚本或 Music.app 同步一次',
      applePlaylistFavorite: '收藏歌单',
      applePlaylistTracks: '{n} 首',
      applePlaylistIncomplete: '不完整',
      appleClearCache: '清理缓存',
      appleDisconnect: '断开连接',
      appleLastSync: '上次同步 {time}',
      appleSourceWeb: '来源：网页脚本',
      appleSourceNative: '来源：Music.app',
      appleSourceFile: '来源：文件导入',
      appleNoticeCleared: '已清理 Apple Music 的本地快照（♥ 列表不受影响）',
      appleNoticeDisconnected: '已断开：Apple Music 来源关系与快照已清除；已导入的 ♥ 会保留，可在喜欢列表里手动取消',
      appleError: '操作失败：{msg}',
      closeBtn: '关闭',
    };
    const en = {
      themeTitle: 'Theme',
      themeClassic: 'Default',
      themeRecord: 'Misty Vinyl',
      playgroundComing: 'Coming soon',
      playgroundLab: 'Music Lab',
      playgroundPlaylist: 'AI Playlists',
      playgroundBox: 'Music Blind Box',
      playgroundStory: 'Collaborative Stories',
      recordLocal: 'Local library',
      recordLibraryDetails: 'Full library',
      recordRecoDetails: 'All recommendations',
      recordClose: 'Close',
      panel: 'Music',
      welcomeTitle: 'Welcome to dsh-music',
      welcomeSub: 'A local-first music library and recommender. Tell me what you like and I will tune the panel to you.',
      settingsTitle: 'Settings',
      settingsHint: 'Liked-list sync · taste · library',
      settingsBack: 'Back to the app',
      settingsSaved: 'Saved',
      settingsFirstRunNote: 'First time here? Walk through the three sections below — you can change everything later.',
      setLikedTitle: 'Liked-list sync',
      setTasteTitle: 'Taste',
      setLibTitle: 'Library',
      setAutoRescanLabel: 'Rescan automatically when the library folder changes',
      setAutoRescanHint: 'On: new, renamed or deleted files are rescanned within seconds and the panel follows. Off: the library only updates when you press Rescan.',
      setAboutTitle: 'About',
      setAboutVersion: 'Current version {version}',
      setUpdateCheckLabel: 'Check for updates automatically',
      setUpdateCheckHint: 'On: every 24 hours the host asks npm whether a newer version of this plugin exists, and the top of this page mentions it only when there is one. Off: no request is ever sent — look at the plugin list yourself if you want to know.',
      updateCheckNow: 'Check now',
      updateChecking: 'Checking…',
      updateAvailable: 'Version {version} is available (you have {current})',
      updateAsk: 'Tell the model in the conversation: update the dsh-music plugin to {version}',
      updateCopy: 'Copy this line',
      updateCopied: 'Copied',
      updateCopyFailed: 'Copy failed — the browser blocked the clipboard. Select the line above and copy it manually.',
      updateIsLatest: 'You are up to date (checked just now).',
      updateCheckFailed: 'Could not check this time — npm and the mirror did not answer. It will try again later.',
      bgTitle: 'Panel background',
      bgLogo: 'Blue fish',
      bgMist: 'Mist',
      bgDune: 'Dune',
      bgVinyl: 'Vinyl',
      setLibLocalShort: 'My music',
      setLibStarterShort: 'Starter library',
      setPathHint: 'Leave empty to keep the library already scanned.',
      setPlayTitle: 'Playback',
      setPlayAutoSkipLabel: 'Skip ahead when a track fails',
      setPlayAutoSkipHint: 'A track that will not play stops with a reason; with more songs queued it waits 3 seconds and moves on — two failures in a row stop it.',
      setComposerLabel: 'Show playback controls in the chat input',
      setComposerHint: 'Puts ⏮ ▶/⏸ ⏭ next to the chat input so the queue can move without opening the panel; the floating mini player gives way while a track plays.',
      setComposerLyricsLabel: 'Show a lyric strip above the chat input',
      setComposerLyricsHint: 'Puts the current lyric line right above the chat input (note icon + lyric, tinted by the cover); click it to open Now Playing. It takes no space while nothing plays.',
      setLoudnessLabel: 'Loudness equalisation',
      setLoudnessOn: 'On',
      setLoudnessOff: 'Off',
      setLoudnessHint: 'Nudges every track towards one loudness level: loud masters down, quiet ones up. Tracks with a ReplayGain tag in the file follow the tag; untagged ones are measured in the background while the panel is open and nothing is playing (until then a first listen is only ever turned down). Readings stay on this device; turn off for untouched output.',
      setLoudnessMeasuring: 'Measuring this track…',
      setLoudnessWaiting: 'Starts after you click somewhere on the page (browsers require a gesture before processing audio)',
      setLoudnessUnavailable: 'Loudness equalisation is unavailable for this track; playback is unaffected',
      setLoudnessActive: 'Measured {db} dBFS, adjusting by {gain} dB',
      setLoudnessTag: 'From the ReplayGain tag in the file: {db} dBFS, adjusting by {gain} dB',
      setEqLabel: 'Equaliser',
      setEqHint: 'Ten bands from 31 Hz to 16 kHz: pick a preset or drag the faders. Flat by default, so the sound is untouched; boosted ranges give up the same headroom first, so nothing clips — it just gets slightly quieter.',
      setEqPresetLabel: 'Preset', setEqPresetFlat: 'Flat', setEqPresetPop: 'Pop', setEqPresetClassical: 'Classical', setEqPresetRock: 'Rock', setEqPresetVocal: 'Vocal', setEqPresetBass: 'Bass boost', setEqCustom: 'Custom',
      setEqHeadroom: 'Headroom: {db} dB. Boosted ranges are scaled back first, so nothing clips',
      setEqBandsLabel: 'Band gains', setEqBandAria: '{hz} band gain',
      setEqBypassed: 'The equaliser is unavailable here (this environment, or the browser will not let the plugin process this track); playback is unaffected',
      setFadeLabel: 'Gapless & crossfade',
      setFadeHint: 'The next track is loaded ahead and crossfades in near the end, with no gap in between. Online streams and previews cannot be preloaded and load as usual.',
      setFadeOff: 'Straight cut',
      setFadeSecs: 'Fade {n} s',
      settingsFinishHint: 'You can come back any time via “Settings” in the top-right corner',
      welcomeSkip: 'Just browse',
      welcomePoint1: 'Play your local library with lyrics and artist profiles',
      welcomePoint2: 'Recommendations tuned to your taste; only liked songs are saved',
      welcomePoint3: 'Everything stays on this computer',
      welcomeTasteTitle: 'What do you like to hear?',
      welcomeTasteSub: 'Pick as many as you want, or skip; you can change this later in Recommendations.',
      welcomeGenres: 'Genres',
      welcomeLanguages: 'Languages',
      welcomeLibTitle: 'Where should we start?',
      welcomeLibSub: 'Already have local music? Pick the first one. Otherwise I prepared a free public-domain starter library.',
      welcomeLocalTitle: 'Use my existing music',
      welcomeLocalBody: 'Scan ~/Music/dsh-music, spotify-liked and other default folders',
      welcomeStarterTitle: 'Use the built-in starter library',
      welcomeStarterBody: 'A few CC0 / public-domain tracks, verified and credited one by one',
      welcomeStarterHint: 'Tracks download one at a time to ~/Music/dsh-music/starter and are added automatically; network failures are skipped, never blocking.',
      welcomeLocalHint: 'The library will be scanned right away and you will land in Library.',
      welcomeFinish: 'Finish',
      welcomeFinishLikes: 'Finish & add to library',
      welcomeStarterDownloading: 'Preparing the starter library…',
      welcomeStarterReady: 'Starter library is ready',
      welcomeStarterSkipped: 'Network unavailable — starter skipped, explore Recommendations instead',
      welcomeCredits: 'Tracks & licences',
      welcomeEnter: 'Open Recommendations',
      welcomeSaveFail: 'Could not save — please try again',
      genre_jazz: 'Jazz',
      genre_classical: 'Classical',
      genre_electronic: 'Electronic',
      genre_blues: 'Blues',
      genre_reggae: 'Reggae',
      genre_soul: 'Soul',
      genre_folk: 'Folk',
      genre_metal: 'Metal',
      genre_funk: 'Funk',
      genre_ambient: 'Ambient',
      lang_zh: 'Chinese',
      lang_en: 'English',
      lang_yue: 'Cantonese',
      lang_ja: 'Japanese',
      lang_ko: 'Korean',
      lang_fr: 'French',
      lang_es: 'Spanish',
      lang_pt: 'Portuguese',
      lang_it: 'Italian',
      welcomeTasteNote: 'Preferences only bias the discovery batch - nothing is locked, and you can change them any time.',
      favsTitle: 'Liked',
      favsEmpty: 'No liked songs yet — hit the heart on any song and it lands here.',
      favsCardMuted: 'Not in the library yet · click to verify online, download, then play',
      artistReadyToast: 'Artist page ready',
      pageReadyToast: 'Page ready',
      closeNotice: 'Dismiss',
      libTabsLabel: 'Library views',
      libTabLibrary: 'Library',
      libTabLikes: 'Liked',
      /* 三十三期：歌单（曲库内智能歌单） */
      libPlaylists: 'Playlists',
      playgroundPlaylistHint: 'Pick a set of songs from your library and sequence them to match your request',
      playlistGen: 'Make a playlist',
      playlistGenTitle: 'Make a playlist',
      playlistGenQuery: 'What do you feel like',
      playlistGenQueryPh: 'Some jazz, a chill late night, mandopop oldies… (empty = anything goes)',
      playlistGenHint: 'Picked only from songs already in your library — every track plays instantly, nothing unverified. Songs are scored by your listening history (completion, skips, ♥), then interleaved by artist and album.',
      playlistGenDuration: 'Length',
      playlistGenMinutes: '{n} min',
      playlistGenSongs: '{n} songs',
      libHeroTitle: '{songs} · about {dur}',
      libHeroHours: '{h} h',
      libHeroMinutes: '{m} min',
      libHeroSub: '{a} artists · {b} albums',
      tabHeroPlayTip: 'Shuffle {scope}',
      tabHeroScopeLibrary: 'the whole library',
      tabHeroScopeAlbum: 'an album',
      tabHeroScopePlaylist: 'a playlist',
      tabHeroScopeLikes: 'liked songs',
      albumHeroTitle: '{n} albums',
      albumHeroSub: '{a} artists · {k} tracks',
      playlistHeroTitle: '{n} playlists',
      playlistHeroSub: '{k} tracks · about {dur}',
      likesHeroSub: '{n} in your library',
      playlistGenLang: 'Language',
      playlistGenLangAny: 'Any',
      playlistLangZh: 'Chinese',
      playlistLangJa: 'Japanese',
      playlistLangKo: 'Korean',
      playlistLangEn: 'Western',
      playlistGenExplore: 'Explore',
      playlistGenExploreHint: 'Explore slots = songs you like or play often that don\'t match this request, interleaved for a change of pace.',
      playlistGenPerArtist: 'Max per artist',
      playlistGenGo: 'Generate',
      playlistGenBusy: 'Picking songs…',
      playlistsHint: 'Playlists are picked from your library and sequenced to your request; regenerate or delete any time.',
      playlistsEmptyTitle: 'No playlists yet',
      playlistsEmptyBody: 'Say what you want to hear and pick a set from your library — all local, ready to play.',
      playlistPlayAll: 'Play all',
      playlistOpen: 'Open',
      nowFromPlaylist: 'From playlist “{title}”',
      nowFromLikes: 'From Liked Songs',
      nowFromAlbum: 'From album “{title}”',
      playlistPlayingHint: 'Playing from {title} · {i}/{n}',
      playlistDelete: 'Delete playlist',
      playlistDeleteConfirm: 'Delete playlist "{title}"? The songs themselves are unaffected.',
      playlistRename: 'Rename',
      playlistBack: 'Back to playlists',
      playlistFrozen: 'Frozen',
      playlistSourceGenerate: 'Generated',
      playlistSourceManual: 'Manual',
      playlistSourceStory: 'Story',
      playlistNonePlayable: 'None of the songs in this playlist are in your library anymore; nothing to play.',
      playlistMissingHint: '{n} songs are no longer in your library and are greyed out.',
      playlistEmptyTitle: 'This playlist is empty',
      playlistEmptyBody: 'This playlist has no songs.',
      playlistNew: 'New playlist',
      playlistNameLabel: 'Name',
      playlistNamePh: 'Give the playlist a name',
      playlistDescLabel: 'Description (optional)',
      playlistCreate: 'Create',
      playlistAddSongs: 'Add songs',
      playlistAddTitle: 'Add songs to “{title}”',
      playlistAddSearchPh: 'Search by song or artist',
      playlistAddSelected: '{n} selected',
      playlistAddGo: 'Add {n}',
      playlistAddNone: 'No matching songs',
      playlistInPlaylist: 'Already in this playlist',
      playlistRemoveTrack: 'Remove from playlist',
      playlistEmptyManualBody: 'This playlist is empty — tap “Add songs” to pick from your library.',
      likesEmptyTitle: 'No liked songs yet',
      likesEmptyBody: 'Hit the heart on any song to add it to your library and to this list.',
      dislikeBtn: 'Dislike',
      undislikeBtn: 'Undo dislike',
      undislikedBtn: 'Marked as disliked — click to undo',
      statDislikes: 'Disliked',
      dislikesTitle: 'Disliked songs',
      dislikesEmpty: 'Nothing disliked yet',
      dislikesEntry: 'Disliked songs ({n})',
      dislikesEntryHint: 'Recommendations skip only these songs, not other songs by the same artist; undo any time',
      listLoading: 'Loading…',
      removedListEntry: 'Unliked songs ({n})',
      removedListHint: 'Skipped when syncing NetEase / QQ Music (still liked in the cloud), so they are not re-added to Likes. Restore a like, or forget it so a sync can add it back',
      removedListTitle: 'Unliked songs',
      removedListEmpty: 'Nothing here: songs you unliked that are still liked in the cloud will show up in this list',
      removedListOn: 'Unliked {d}',
      removedRestore: 'Like again',
      removedRestoreTitle: 'Mark ♥ again and remove from this list (adds to library)',
      removedForget: 'Forget',
      removedForgetTitle: 'Remove from this list: the next sync adds it back if the cloud still has it liked',
      genre_pop: 'Pop',
      genre_rock: 'Rock',
      genre_hiphop: 'Hip-hop',
      genre_punk: 'Punk',
      genre_country: 'Country',
      welcomePathLabel: 'Music folder (optional)',
      welcomePathPlaceholder: '~/Music/My Music',
      welcomePathHint: 'Leave empty to use the library already scanned; a folder is mounted and rescanned.',

      tabLibrary: 'Library',
      tabReco: 'For You',
      tabNow: 'Now Playing',
      searchPlaceholder: 'Search songs, artists or albums',
      rescan: 'Rescan',
      rescanning: 'Scanning…',
      tracksUnit: 'tracks',
      artistsUnit: 'artists',
      previewBusy: 'Another preview is preparing, please wait…',
      playAll: 'Play all',
      shufflePlay: 'Shuffle',
      loading: 'Scanning your library…',
      loadError: 'Library failed to load',
      retry: 'Retry',
      emptyLibraryTitle: 'Your library is empty',
      emptyLibraryBody: 'Search an artist or song to preview it right away — liked songs are added automatically. Your own music can also go into the scanned folders.',
      emptyLikedTitle: 'Your liked songs are here — not in the library yet',
      emptyLikedBody: 'Importing from NetEase / QQ Music only marks ♥; nothing is downloaded. “Add all” verifies each song online and downloads the verified ones; progress is live in the bottom-right panel. Once done they play right here.',
      emptySearchCta: 'Search to preview',
      emptyAddDirHint: 'Default scanned folders (mp3 / flac / m4a / wav…):',
      emptyRescanCta: 'Rescan library',
      emptyDirNote: 'You can also set custom folders with `directories` in the plugin config.',
      exploreChip: 'Exploration batch',
      recoColdTitle: 'No listening history yet',
      recoColdBody: 'Search and preview some songs first — liked songs are added automatically, and recommendations will follow your taste.',
      unknownAlbum: 'Unknown album',
      unknownArtist: 'Unknown artist',
      nowPlaying: 'Now playing',
      queue: 'Queue',
      queueEmpty: 'The queue is empty — pick a song from the library.',
      noTrackTitle: 'Nothing is playing',
      noTrackBody: 'Pick a song from the library and press play; this becomes your personal deck.',
      goLibrary: 'Open library',
      play: 'Play',
      pause: 'Pause',
      paused: 'Paused',
      resume: 'Resume',
      resumePlay: 'Resume playback',
      resumeAt: 'Last played {time}',
      resumeAtTitle: 'Queue and position were saved before the last restart - press play to continue from where you left off',
      locate: 'Locate',
      locateTitle: 'Jump to the song playing now',
      prev: 'Previous',
      next: 'Next',
      shuffle: 'Shuffle',
      shuffleOn: 'Shuffle: on',
      repeat: 'Repeat mode',
      repeatOff: 'Repeat: off',
      repeatAll: 'Repeat: queue',
      repeatOne: 'Repeat: one',
      volume: 'Volume',
      mute: 'Mute',
      unmute: 'Unmute',
      stop: 'Stop and close',
      miniLabel: 'Mini player',
      openNow: 'Open Now Playing',
      playError: 'Playback error',
      recoTitle: 'For You',
      recoBody: 'Built from your listening history, ~10 tracks per batch: 7 close to your taste + 3 forced explorations (genre / language / era rotation plus a wildcard slot) to break the filter bubble.',
      recoNote: 'Every candidate is verified online first and ships with a reason; previews cost no space, and only liked songs land in ~/Music/dsh-music.',
      recoTaste: 'Close to taste',
      recoSimilar: 'Similar',
      recoExplore: 'Forced exploration',
      recoVerify: 'Verified online',
      searchEmpty: 'No matching tracks — try another keyword.',
      untitled: 'Untitled',
      sourceSpotify: 'Spotify liked',
      sourceDsh: 'Recommended',
      sourceApple: 'Apple Music',
      seekLabel: 'Seek',
      playTrack: 'Play this track',
      scanFailedHint: 'Make sure the Host half is installed and enabled (/dsh-music/api/library).',
      networkError: 'Cannot reach the music service. Is the plugin Host half enabled?',
      audioFailMissing: 'The file is no longer in the library folder (it may have been moved or deleted).',
      audioFailPlatform: '{platform} did not provide audio for this song — try another track.',
      audioFailNetwork: 'Something went wrong on the network or the platform side — try again later.',
      audioFailUnsupported: 'This file format cannot be played — try another track.',
      audioFailBlocked: 'The browser blocked autoplay — press play to continue.',
      audioFailGone: 'Rescan finished: this file really is gone from the library folder.',
      audioFailPlatformAny: 'The platform',
      streamWhyRegion: '{platform} has no licence for this song (it may have been taken down or is unavailable in your region).',
      streamWhyVip: 'This is a {platform} members-only track — this account cannot play the full song.',
      streamWhyLogin: 'This is a {platform} members-only track — sign in to {platform} and try again.',
      lyricsTitle: 'Lyrics',
      lyricsNone: 'No lyrics — just play',
      lyricsLoading: 'Loading lyrics…',
      lyricsError: 'Lyrics failed to load',
      lyricsRetry: 'Retry',
      lyricsSourceEmbedded: 'Embedded tags',
      lyricsSourceLrclib: 'LRCLIB',
      lyricsSourceSidecar: 'Local .lrc',
      lyricsSourceNetease: 'NetEase Music',
      lyricsSourceQq: 'QQ Music',
      lyricsSourceAmll: 'AMLL lyrics',
      lyricsSourceWeb: 'Web lookup',
      lyricsSourceManual: 'Manual edit',
      lyricsSource: 'Lyrics source',
      lyricsFixOpen: 'Wrong lyrics?',
      lyricsFixOpenAria: 'Report or fix these lyrics',
      lyricsFixManualEntry: 'Paste lyrics',
      lyricsFixTitle: 'Wrong lyrics?',
      lyricsFixSub: 'Pick another version, paste the right one, or just tell us what is off. Fixes stay on this device.',
      lyricsFixReason: 'What is wrong',
      lyricsFixReasonWrong: 'Different song',
      lyricsFixReasonTiming: 'Timing is off',
      lyricsFixReasonText: 'Typos / missing lines',
      lyricsFixReasonMissing: 'Incomplete',
      lyricsFixReasonInstrumental: 'Not instrumental',
      lyricsFixReasonTranslation: 'Translation issue',
      lyricsFixReasonOther: 'Other',
      lyricsFixNote: 'Add a note (optional)',
      lyricsFixNotePlaceholder: 'e.g. same title, another artist',
      lyricsFixCandidates: 'Another version',
      lyricsFixUseHint: 'Click a version to use it',
      lyricsFixCandidatesLoading: 'Looking for other versions…',
      lyricsFixCandidatesEmpty: 'No other versions found — try pasting the lyrics',
      lyricsFixCandidatesError: 'Could not load candidates',
      lyricsFixCurrent: 'Current',
      lyricsFixArtistMatch: 'Artist match',
      lyricsFixSynced: 'Timed',
      lyricsFixWeak: 'Duration off',
      lyricsFixScriptMiss: 'Looks like a different song',
      lyricsFixPickedByYou: 'Yours',
      lyricsFixPasting: 'Or paste the correct lyrics',
      lyricsFixPastePlaceholder: '[00:12.34] First line\n[00:15.00] Second line\n…plain text works too',
      lyricsFixSave: 'Save',
      lyricsFixInstrumental: 'This is instrumental',
      lyricsFixReset: 'Restore auto match',
      lyricsFixSend: 'Send feedback only',
      lyricsFixSendHint: 'Pick a reason or write a note first',
      lyricsFixClose: 'Close',
      lyricsFixBusy: 'Working…',
      lyricsFixPicked: 'Fixed',
      lyricsFixPickedHint: 'You fixed these lyrics; auto matching will not overwrite them',
      lyricsFixUndo: 'Undo',
      lyricsFixNotInstrumental: 'Not instrumental?',
      artistOpen: 'View artist',
      artistIntro: 'Intro',
      artistNews: 'Recent news',
      artistTrivia: 'Trivia',
      artistSimilarArtists: 'Similar artists',
      artistSimilarSongs: 'Similar songs',
      kindFact: 'Fact',
      kindRumor: 'Rumor',
      citeLink: 'Source link',
      citeSource: 'Source',
      noSection: 'Nothing here yet',
      statPlays: 'Plays',
      statSeconds: 'Listening time',
      statSongs: 'Songs',
      statArtists: 'Artists',
      statSkipped: 'Skipped',
      statCompletion: 'Avg completion',
      trendTitle: 'Last 7 days',
      topSongs: 'Most played songs',
      topUnplayable: 'This song is not in your library right now',
      topArtists: 'Most played artists',
      playsUnit: 'plays',
      modeOne: 'Repeat one',
      modeOrder: 'In order',
      modeShuffle: 'Shuffle',
      hideMini: 'Hide mini player',
      showMini: 'Show mini player',
      recoToday: 'Today',
      recoArtist: 'By artist',
      recoNew: 'New',
      recoSectionEmpty: 'Nothing in this section yet. Generate a new batch.',
      deleteTrack: 'Delete',
      revealTrack: 'Show in Finder',
      deleteConfirm: 'Remove "{title}" from the library? The local file will be moved to the trash; restore it from Settings → Trash.',
      deleteLikedConfirm: 'This is a Spotify liked track. Deleting removes only the local file (moved to the trash, restorable from Settings), not your cloud like.',
      deleteFailed: 'Delete failed',
      deleteLocalBtn: 'Delete file',
      deleteLocalTitle: 'Move this song\'s audio file to the trash (restore it from Settings → Trash); like / dislike marks are unaffected',
      trashEntry: 'Trash',
      trashHint: 'Deleted local files land here first; restore them or delete them for good. Nothing is cleaned up automatically',
      trashTitle: 'Trash',
      trashEmpty: 'Trash is empty: deleted local files will show up here first',
      trashRestore: 'Restore',
      trashRestoreTitle: 'Put it back where it was and rescan the library; if that spot is taken it is saved as "name (restored)"',
      trashPurge: 'Delete for good',
      trashPurgeTitle: 'Permanently delete this file from disk; cannot be undone',
      trashPurgeConfirm: 'Permanently delete "{title}"? This cannot be undone.',
      trashOriginal: 'Original location',
      trashUnknownPath: 'Original location not recorded',
      trashRestored: 'Restored "{title}"; the library was rescanned',
      dislikeFailed: 'Action failed',
      searchTypeSong: 'Songs',
      searchTypeArtist: 'Artists',
      searchWebTitle: 'Web matches (MusicBrainz)',
      searchNoLocal: 'Nothing local matched — try a web match below.',
      styleBtn: 'Search style',
      stylePlaceholder: 'Describe a vibe, e.g. late-night jazz / cantonese classics',
      styleLoading: 'Searching by style and verifying each track (~tens of seconds)…',
      styleError: 'Style search failed',
      styleEmpty: 'No verified songs match that style — try another description.',
      interpretedAs: 'Understood as',
      styleChip: 'Style',
      backToReco: 'Back to recommendations',
      colToday: 'Today for You',
      colArtist: 'Artists',
      colNew: 'New Finds',
      playColumn: 'Play column',
      likeBtn: 'Like',
      likedBtn: 'Liked',
      unlikeBtn: 'Unlike',
      previewLoading: 'Preparing preview…',
      previewFail: 'Preview failed',
      previewNoVerify: 'This track has no verification record yet — preview unavailable.',
      previewLabel: 'Preview (not added to library)',
      previewFloatTitle: 'Preview cache',
      previewFloatReady: 'Ready',
      previewQueued: 'Queued',
      previewRowLoading: 'Preparing…',
      previewFloatHint: 'Preview cache never enters your library; tap ♥ to download',
      preview30s: 'Preview',
      preview30sTitle: 'The platform only streams a 30-second preview — it moves on automatically',
      modeHintOne: 'Repeat one: loop the current song',
      modeHintOrder: 'Play in order through the queue',
      modeCycleHint: 'Click to switch play mode',
      /* §3.3 sleep timer */
      sleepTitle: 'Sleep timer',
      sleepMinutes: 'Stop after {m} min',
      sleepAfterTrack: 'Stop after this track',
      sleepAfterShort: 'After this track',
      sleepLeft: '{time} left',
      sleepCancel: 'Cancel timer',
      addedNext: 'Playing up next: {title}',
      queuePlayNext: 'Play next',
      queueMoveEnd: 'Move to end',
      queueRemove: 'Remove from queue',
      sleepHint: 'Pauses when the time is up. It keeps counting with the panel folded or switched away, and the remaining time survives a reload',
      sleepCycleHint: 'Click to step through: 15 → 30 → 60 min → after this track → off',
      modeHintShuffle: 'Shuffle: random each pass, no repeats',
      artistPageBack: 'Back',
      artistSongs: 'Songs',
      artistLoading: 'Opening artist page…',
      artistError: 'Artist page failed to load',
      artistNoSongs: 'No verified songs for this artist yet.',
      miniNeedsTrack: 'Play any song and the mini player appears here',
      miniCollapse: 'Collapse',
      miniExpand: 'Expand',
      miniDrag: 'Click for Now Playing · drag to move',
      miniLyrics: 'Lyrics',
      playList: 'Play this list',
      recoGenerate: 'Generate',
      recoRegenerate: 'Another batch',
      recoGenerating: 'Generating recommendations (every candidate is verified online first, ~30s)…',
      recoRefresh: 'Refresh this column',
      recoRefreshHint: 'Recomputes only this column; the other two keep today\'s fixed snapshot',
      recoRefreshing: 'Refreshing this column…',
      colEndToday: '{n} songs · end of list',
      colEndArtist: '{n} artists · end of list',
      colEndNew: '{n} verified recent releases',
      colEndTodayBody: 'Today’s picks are all shown; a fresh batch arrives tomorrow',
      colEndArtistBody: 'Inferred from your library — open one to see the artist page',
      colEndNewBody: 'New releases by artists in your library, fresh picks from your genres and Chinese new-release charts (last 180 days, widened to a year when scarce), max 2 per album, verified before showing',
      colEndNewCta: 'Try another batch',
      heroPlay: 'Play this first',
      heroPlayAll: 'Play all {n} tracks',
      heroTocTitle: 'Today’s {n} picks',
      heroTocFoot: 'Below: {n} new releases, {m} artists',
      groupBecause: 'Because you listen to {seed}',
      groupExplore: 'Try something different',
      groupSurprise: 'Surprise pick',
      groupMore: 'More picks',
      groupPlay: 'Play this group',
      favsLatest: 'Recently liked',
      listModeWall: 'Cover wall view',
      listModeList: 'Track list view',
      listModeToggle: 'Switch cover wall / track list',
      libSongs: 'Songs',
      libAlbums: 'Albums',
      albumBack: 'Back to albums',
      albumOpen: 'Open album',
      playAlbum: 'Play album',
      albumNone: 'No album',
      albumVarious: '{n} artists',
      albumTracks: '{n} tracks',
      recoRefreshBusy: 'This column is being generated — try again in a moment',
      recoEmptyTitle: 'No recommendations yet',
      recoEmptyBody: 'We build a batch of 10 from your listening history: 7 close to your taste + 3 forced explorations (genre / language / era rotation), each verified online before it shows up. Play a few more songs and it gets smarter.',
      recoError: 'Recommendations failed',
      downloadTitle: 'Add-to-library queue',
      downloadBtn: 'Add',
      downloading: 'Adding…',
      downloadDone: 'In library',
      downloadFail: 'Failed',
      downloadPlay: 'Added — the library was refreshed; play it from Library.',
      downloadClose: 'Close download panel',
      downloadCollapse: 'Collapse',
      downloadExpand: 'Expand',
      downloadQueued: 'Queued',
      downloadSkip: 'Already in library',
      downloadFinished: 'Finished',
      downloadPillRunning: 'Adding {done}/{total}',
      downloadPillDone: '{ok} added',
      downloadPillDoneFail: '{ok} added, {fail} failed',
      downloadSummary: 'Done: {ok} added, {fail} failed',
      downloadSummaryAll: 'All {ok} added',
      downloadOpenLibrary: 'Open library',
      downloadPlayOne: 'Play this track',
      downloadError: 'Could not add to library',
      downloadIdle: 'Nothing queued',
      syncBtn: 'Sync Spotify',
      syncing: 'Syncing…',
      syncCloud: 'Cloud liked',
      syncAdded: 'New songs',
      syncRemoved: 'Removed from cloud',
      syncOk: 'Already local',
      syncFail: 'Failed',
      syncMissing: 'Missing locally',
      syncError: 'Sync failed',
      /* Liked-list import (NetEase / QQ Music, read-only) */
      importBtn: 'Import liked',
      importBtnHint: 'Read-only import of your NetEase Cloud Music / QQ Music / Qishui Music liked list (no downloads)',
      /* §3.17 online playlists (read-only) */
      onlinePlTitle: 'Online playlists',
      onlinePlOwn: 'Created',
      onlinePlCollect: 'Saved',
      onlinePlLoading: 'Loading playlists…',
      onlinePlFail: 'Could not load {platform} playlists',
      onlinePlNone: 'No playlists on {platform} yet',
      onlinePlBack: 'Back to Liked',
      onlinePlLoadMore: 'Load more',
      onlinePlLoadingMore: 'Loading…',
      onlinePlEmpty: 'This playlist is empty',
      onlinePlFailTracks: 'Could not load playlist tracks',
      onlinePlCount: '{n} songs',
      importTabNetease: 'NetEase Cloud Music',
      importTabQq: 'QQ Music',
      importTabQishui: 'Qishui Music',
      importQishuiQrStep1: 'Scan with the Qishui Music app',
      importQishuiQrHint: 'Open the Qishui Music app, tap the search button (magnifier) at the top right of the home page, then the scan icon (viewfinder) at the top right of the search page, point it at the QR code and tap “Confirm login” on your phone. Use the Qishui app, not Douyin: Douyin opens a retired web page.',
      importQishuiQrNote: 'Imports your “Liked Music” playlist in Qishui Music (every track you favourited with ♥ lives there). Qishui exposes no favourite timestamps, so list order follows the platform.',
      importQishuiUnsignedNote: 'Chrome was not found, so this QR uses the unsigned channel: it still renders, but after scanning the server may rate-limit you and the status stays on “waiting for scan”. Install Chrome, then press “Regenerate”.',
      prvQishuiHow: 'Connect via Qishui app QR',
      importQrLoading: 'Generating QR code…',
      importQrWaiting: 'Waiting for scan…',
      importQrConfirmed: 'Scanned — confirm the login on your phone',
      importQrDone: 'Signed in',
      importQrExpired: 'QR code expired — generate a new one',
      importQrRegenerate: 'Regenerate',
      importQrHint: 'Open the NetEase Cloud Music app → “Mine” → the “+” / scan entry, point it at the QR code; the connection completes right after login.',
      importQqConnect: 'Connect',
      importConnecting: 'Connecting…',
      importSyncNow: 'Import into “Liked”',
      importSyncing: 'Importing…',
      importReQr: 'Sign in again (QR)',
      importDisconnect: 'Disconnect',
      importResDisliked: 'Skipped (local 👎)',
      importResUnavailable: 'Unavailable in cloud',
      importResRemoved: 'Removed in cloud',
      importResRemovedHint: 'Informational only: local ♥ marks and files are kept',
      importResUnlinked: 'Unlinked, not re-added',
      importResUnlinkedHint: 'Still liked in the cloud but unlinked locally - skipped per the unliked list. Click to view, restore or forget',
      importDoneLine: 'Imported {total} songs into “Liked”: {added} new, {existed} already there',
      importNextHint: 'Importing only marks ♥ — nothing is downloaded yet. Next step: open “Liked” and hit “Download”; each song is verified online first, then lands in your library.',
      importViewLikes: 'Add to library in Liked',
      importQrStep1: 'Scan the QR code with your phone',
      importQrStep2: 'Imports into “Liked” right after sign-in',
      importAutoNote: 'Once you confirm on your phone the first import starts right away. Your login stays on this machine and is never uploaded; the plugin only reads “My Favorite Music” and changes nothing in the cloud.',
      importQqPrivacy: 'Your login stays on this machine (~/.dsh/dsh-music/accounts.json, mode 0600) and is never uploaded; disconnect any time.',
      importQqQrStep1: 'Scan with the QQ app on your phone',
      importQqQrHint: 'Open the QQ app → “+” at the top right → “Scan”, point it at the QR code and confirm on your phone.',
      importQqBusyHint: 'Phone says “logging in too frequently”? Too many scans today — wait 30 minutes to 2 hours and don’t retry repeatedly.',
      importQqQrNote: 'Once you confirm, the first import starts right away. Accounts that sign in to QQ Music with WeChat cannot scan here — use the cookie instead.',
      importQqUseCookie: 'Connect with a cookie (WeChat accounts)',
      importQqUseQr: 'Scan with the QQ app instead',
      importQrReportHint: 'Regenerate and scan again; if it still fails, send us the text in brackets.',
      prvQqHowCookie: 'Scan or paste cookie',
      importQqStep1: 'Sign in to QQ Music on the web',
      importQqOpen: 'Open y.qq.com',
      importQqLoginHint: 'QQ or WeChat sign-in both work; leave that tab open afterwards.',
      importQqStep2: 'Copy the sign-in cookie to the clipboard',
      importQqCopy: 'Copy command',
      importQqCopied: 'Copied',
      importQqStep2Hint: 'On the y.qq.com tab open DevTools ({keys}) → Console, paste the command and press Enter',
      importQqFallback: 'Command didn’t work? On y.qq.com open DevTools ({keys}) → Network → reload → pick any request → copy the whole Cookie line under Request Headers.',
      importQqStep3: 'Paste it here — it connects and imports automatically',
      importQqPlaceholder: 'Paste the cookie, e.g. qm_keyst=…; uin=…',
      importQqNeedKey: 'No sign-in cookie (qm_keyst) yet. Sign in at y.qq.com first, then copy again.',
      importKnownLine: '{n} songs imported',
      importLastSyncLine: 'last {time}',
      prvNeteaseHow: 'Scan to connect',
      prvQqHow: 'Scan to connect',
      spStep1: 'Install the spotify-sync CLI (optional)',
      spStep1Ok: 'spotify-sync detected — nothing to do here.',
      spStep1Hint: 'spotify-sync was not found. It’s optional: everything else works without it. After installing, click Re-check, or set syncCommand / syncScriptPath in the plugin config.',
      spInstallGuide: 'How to install: link the spotify-sync skill script onto your PATH, e.g. `ln -s <skill>/scripts/sync.py ~/.local/bin/spotify-sync`, then click Re-check. Or set syncScriptPath in the plugin config to the sync.py file (no execute bit needed; the plugin runs it with python3 -I).',
      spSearched: 'Searched: {dirs}',
      spFoundCli: 'Found: {path} (run directly)',
      spFoundScript: 'Found script: {script} (run via {python} -I)',
      spRecheck: 'Re-check',
      spStep2: 'Authorize Spotify',
      spStep2Ok: 'Credentials found.',
      spStep2Hint: 'No credentials yet. spotify-sync keeps its own login (~/.config/spotify-sync/refresh_token); this plugin only checks that the file exists and never reads it. Authorize once as spotify-sync describes, then click Re-check.',
      spStep3: 'Sync Liked Songs into your library',
      spBody: 'New likes are downloaded to ~/Music/spotify-liked and added to the library; existing files are skipped.',
      spStateNoCli: 'Not installed',
      spBundledScript: 'Using the bundled spotify-sync script (run by {python}; nothing else to install — yt-dlp, ffmpeg and ffprobe only need to be on PATH or in a common directory).',
      spToolMissing: 'Missing: {tools}. Install them and click Re-check (macOS: brew install yt-dlp ffmpeg; Debian/Ubuntu: sudo apt install yt-dlp ffmpeg; yt-dlp also needs deno for YouTube\'s JS challenge).',
      spAuthBtn: 'Authorize Spotify',
      spAuthHint: 'Not authorized yet. Click the button below: the plugin opens the Spotify login page with PKCE (scope: read your library only); after you accept, the token is saved to ~/.config/spotify-sync/refresh_token on this machine (the plugin never reads it). First time, create an app in your Spotify developer dashboard with redirect URI http://127.0.0.1:8888/callback and put its Client ID into ~/.config/spotify-sync/config.json or SPOTIFY_CLIENT_ID — see bundle/spotify-sync/README.md.',
      spAuthWaiting: 'Waiting for you to finish in the browser… (if the page did not open, click Open authorization page)',
      spAuthOpen: 'Open authorization page',
      spAuthCancel: 'Cancel',
      spStateNoAuth: 'Authorize',
      spStateReady: 'Ready',
      spStateChecking: 'Checking…',
      setLikedSub: 'Bring in the songs you liked in other music apps: read-only, nothing changes in the cloud; imported songs land in Liked first, and you add them to the library when you want to listen.',
      addMissing: 'Add to library (verified download)',
      addMissingQueued: 'Queued — it appears in the library when done',
      addMissingQueuedFront: '“{title}” moved to the top of the queue — it appears in the library when done',
      nowLikesLabel: 'Like / dislike',
      addMissingSearching: 'Not in your library yet — looking for a verified source, it gets queued automatically…',
      addMissingBatch: 'Add all {n}',
      addMissingBatchHint: 'Verifies each song online, then downloads verified ones in serial batches (never in parallel); progress is in the bottom-right panel and you can stop any time',
      addMissingNoneBatch: 'No reliable source found for these songs yet',
      ingestStarted: 'Adding all: verifying each song, verified ones download automatically — see the bottom-right panel',
      ingestTitle: 'Add all to library',
      ingestProgress: 'Verifying sources {done}/{total} · {found} found · {none} missing',
      ingestPill: 'Verifying {done}/{total}',
      ingestPillNone: '{none} without a reliable source',
      ingestStop: 'Stop',
      ingestStopped: 'Stopped',
      ingestStopAll: 'Stop adding',
      ingestStopProgress: 'Stop adding · {done}/{total}',
      ingestStopHint: 'Stop verifying / downloading and cancel the songs not downloaded yet (the one downloading is interrupted; finished ones are kept)',
      ingestStopDownloading: 'Stop adding · downloading {done}/{total}',
      downloadStop: 'Stop downloads',
      downloadStopHint: 'Cancel everything not downloaded yet (the one downloading is interrupted; finished ones are kept)',
      downloadCancelled: 'Stopped',
      downloadCancelledCount: '{n} stopped',
      downloadStuck: '{n} item(s) were left unprocessed (the download pipeline was interrupted) — Retry, or they resume after the plugin reloads',
      downloadRetry: 'Retry',
      ingestFinished: 'Done: {found} queued for download, {none} not found',
      ingestFailedSuffix: ', {failed} failed',
      ingestChecking: 'Verifying…',
      ingestQueued: 'Queued for download',
      ingestNone: 'No reliable source',
      ingestNoneCands: 'No reliable source · {n} candidate(s) to pick from',
      ingestSkip: 'Already in library',
      ingestError: 'Failed',
      matchCandidates: 'No exact match — pick a candidate',
      addMissingNone: 'No reliable source found — try searching “{title}” in the library',
      matchPickTitle: 'Pick a source for “{title}”',
      matchPickSub: 'No original recording by {artist} was matched automatically. These are the closest recordings on MusicBrainz — check the artist and version before adding:',
      matchPickList: 'Candidate recordings',
      matchPickOtherArtist: 'Different artist (possibly a cover)',
      matchPickLive: 'Live',
      matchPickBootleg: 'Unofficial release',
      matchPickFirst: 'First released {date}',
      matchPickReleases: '{n} releases',
      matchPickNote: 'The pick is verified online and archived before download. Not sure? Cancel and search the library first.',
      matchPickNone: 'None of these, cancel',
      matchPickConfirm: 'Add selected',
      matchPickQueueing: 'Verifying…',
      addReady: 'Verified source found — click to add',
      addNone: 'No verified source yet — click to search again',
      addChecking: 'Verifying source…',
      addQueued: 'Queued · position {n}',
      addSearching: 'Searching for a source…',
      addDownloading: 'Downloading {pct}%',
      addMuxing: 'Downloaded, packaging…',
      addDone: 'Added to library',
      addFailed: 'Last attempt failed: {note} — click to retry',
      addMismatch: 'Added, but duration differs from the original — give it a listen',
      addCandidates: 'No exact match, {n} candidates — click to choose',
      downloadQueuedPos: 'Queued · position {n}',
      downloadMismatch: 'Duration mismatch',
      scanProgress: 'Finding sources {done}/{total} · {found} found',
      scanHint: 'Imported tracks are matched against verified sources (MusicBrainz / NetEase · QQ song pages) in the background; rows light up with a solid add icon and clicking them adds them directly',
      addMissingHint: 'These songs are only marked ♥ and not downloaded yet. The add-to-library button verifies online first, then downloads.',
      importEnabledOff: 'Liked-list import is disabled on this host (config likedSync = false)',
      importCookieEmpty: 'Paste the cookie first',
      srcNetease: 'NetEase',
      srcQq: 'QQ Music',
      srcQishui: 'Qishui',
      tabHistory: 'History',
      historyTitle: 'Listening history',
      historyEmpty: 'No plays yet — go play something from the library.',
      historyLoading: 'Loading history…',
      historyError: 'History failed to load',
      historySkipped: 'Skipped',
      historyComplete: 'Completion',
      verified: 'Verified',
      statDaily: 'Plays in the last 7 days',
      playsUnitN: '{n} plays',
      miniToggle: 'Mini bar',
      miniMore: 'More actions',
      miniDislikeHint: 'This song only: recommendations skip it, other songs by the artist are unaffected',
      dislikeToast: 'Disliked "{title}" · recommendations skip it',
      dislikeToastCleared: 'Disliked "{title}" · ♥ cleared',
      undislikeToast: 'No longer disliked: "{title}"',
      miniFabPlaying: 'Playing: {title} — {artist} (click to expand)',
      miniFabPaused: 'Paused: {title} — {artist} (click to expand)',
      barLabel: 'Play bar',
      barIntro: 'Intro',
      barIntroAria: 'Intro, {time} until the first line: "{line}". Click to open Now Playing',
      barInstrumental: 'Instrumental',
      barNoSynced: 'No synced lyrics',
      barNoSyncedAria: 'Text-only lyrics without timings. Click to open Now Playing',
      barNoSyncedHint: 'Text-only lyrics — open Now Playing to read them',
      barNoLyrics: 'No lyrics',
      barNoLyricsHint: 'Click anywhere for Now Playing to search again or paste lyrics',
      barNoLyricsAria: 'No lyrics found. Click to open Now Playing and search again',
      barInstrumentalHint: 'Instrumental — no lyrics; if this is wrong, fix it in Now Playing',
      barInstrumentalAria: 'Instrumental — no lyrics',
      barLyricsError: 'Lyrics failed to load',
      barLyricsErrorHint: 'Click anywhere for Now Playing to retry',
      barLyricsErrorAria: 'Lyrics failed to load. Click to open Now Playing and retry',
      lyricsInstrumental: 'This track is instrumental — no lyrics',
      lyricsNotFound: 'No lyrics found',
      lyricsNotFoundBody: 'Checked local .lrc files, embedded tags, LRCLIB, NetEase and QQ Music.',
      lyricsSearchAgain: 'Search again',
      miniToggleHint: 'Floating mini bar is on: it appears once you leave the music panel; inside, the bottom play bar has the controls. Click to turn off',
      miniToggleOn: 'Mini bar: on',
      miniToggleOff: 'Mini bar: off',
      miniToggleHintOff: 'Floating mini bar is off: nothing floats once you leave the music panel. Click to turn on',
      miniShownToast: 'Floating mini bar on · it appears once you leave the music panel',
      miniHiddenToast: 'Floating mini bar off · it no longer appears outside the music panel',
      backTo: 'Back to {target}',
      artistPageTitle: 'Artist',
      confirmDeleteTitle: 'Delete local file',
      confirmDeleteBtn: 'Move to Trash',
      cancelBtn: 'Cancel',
      durationHours: '{h}h {m}m',
      durationMins: '{m}m',
      dayToday: 'Today',
      dayYesterday: 'Yesterday',
      lyricsClickHint: 'Click a line to seek',
      tabNowQueue: 'Up next',
      searchMatchedCount: '{shown} / {total} matched',
      histSummaryFoot: '{songs} songs · {artists} artists · {pct}% avg completion',
      histSummarySkip: '{n} skipped',
      histSummaryDislike: '{n} disliked',
      panelCrashedTitle: 'The music panel hit an error',
      panelCrashedBody: 'This view failed to render. It was caught here, so the other pages and the mini player keep working.',
      panelCrashedReset: 'Back to library',
      importTabApple: 'Apple Music',
      appleStateNever: 'Not synced',
      appleStateReady: 'Synced · {n} favorites',
      appleStatePartial: 'Partial snapshot · {n}',
      appleStateBusy: 'Syncing…',
      appleIntro: 'Reads only your own Favorite Songs and playlists — never your Apple ID password or sign-in tokens. The web-script path works the same on macOS, Windows and Linux; macOS can also sync automatically through Music.app.',
      appleEnabledOff: 'Apple Music sync is disabled on this host (config appleMusic = false)',
      appleMethodWeb: 'Web script',
      appleMethodNative: 'Music.app',
      appleMethodFile: 'Import file',
      appleWebStep1Title: 'Drag “{label}” to the bookmarks bar',
      appleWebStep1Hint: 'Or copy the script and paste it into the music.apple.com console (⌥⌘J / F12; Chrome asks you to type “allow pasting” first). The bookmark keeps working across DSH restarts; each click syncs once.',
      appleWebStep2Title: 'Sign in at music.apple.com, then click it in the bookmarks bar',
      appleWebStep2Hint: 'The script reads Favorite Songs and your playlists inside the page and downloads apple-music-<date>.dsh-music.json to {dir}; Apple’s page policy forbids the script from connecting to this computer directly, so pick that file in “Import file”.',
      appleWebStep2HintAuto: 'That is all: the script reads Favorite Songs and your playlists inside the page, downloads to {dir}, and dsh-music imports it automatically (only files its own bookmark exported). The result shows up here.',
      appleAutoImported: 'Imported the Apple Music file you just downloaded.',
      appleWebBookmarkLabel: 'Apple Music → dsh-music',
      appleWebDragTitle: 'Drag onto the browser bookmarks bar (Favorites bar in Safari)',
      appleGenScript: 'Generate script',
      appleCopyScript: 'Copy script',
      appleCopyFailed: 'Copy failed: the browser blocked clipboard access — select and copy manually',
      appleOpenSite: 'Open music.apple.com',
      appleProgress: 'Receiving {n} / {total} tracks',
      appleProgressIdle: 'Waiting for the page…',
      appleNativeHint: 'Reads tracks marked “loved” in Music.app (independent of UI language) plus your playlists. Sync opens Music.app if needed.',
      appleNativeHintAuto: 'Reads tracks marked “loved” in Music.app (independent of UI language) plus your playlists — no clicks needed: syncs once after DSH starts, then every {h} hours (retries every 10 minutes while Music.app is closed).',
      appleNativeStatus: 'Music.app {state}',
      appleNativeRunning: 'running',
      appleNativeNotRunning: 'not running',
      appleNativeNoAutomation: 'Automation not granted yet: macOS will ask on first sync — allow it',
      appleNativeSync: 'Sync now',
      appleNativeUnsupported: 'Native Music.app reading is macOS only; on Windows / Linux use the web script.',
      appleFileHint: 'Accepts “Apple Music Likes and Dislikes.csv” and “Apple Music Library Activity.json” from privacy.apple.com, plus JSON exported by this plugin. Files are parsed locally and never uploaded.',
      appleFilePick: 'Choose file',
      appleFileParsing: 'Parsing…',
      applePlaylists: 'Playlists',
      applePlaylistsEmpty: 'No playlist snapshot yet — run the web script or Music.app sync once',
      applePlaylistFavorite: 'Favorites',
      applePlaylistTracks: '{n} tracks',
      applePlaylistIncomplete: 'partial',
      appleClearCache: 'Clear cache',
      appleDisconnect: 'Disconnect',
      appleLastSync: 'Last sync {time}',
      appleSourceWeb: 'Source: web script',
      appleSourceNative: 'Source: Music.app',
      appleSourceFile: 'Source: file import',
      appleNoticeCleared: 'Apple Music local snapshot cleared (your ♥ list is untouched)',
      appleNoticeDisconnected: 'Disconnected: Apple Music source links and snapshot removed; imported ♥ stay in your likes list, remove them there if you want',
      appleError: 'Failed: {msg}',
      closeBtn: 'Close',
    };

    /* ================================================================
     * 2. Small helpers
     * ================================================================ */
    const cx = (...parts) => parts.filter(Boolean).join(' ');
    /* 「这个列表里有正在播的那首吗」——页头 / 工具栏 / 首页的「播放」键据此三态：有 → 「暂停」(在播) / 「继续」(暂停着)，
     * 都只 toggle、绝不从头重播打断当前这首；没有 → 「播放」(playAll 从头来)。
     * 按成员资格而不按「队列 == 列表」逐项相等：队列会因随机重排、追加播放、喜欢列表刷新（扫描中每 5 秒）而和列表对不上，
     * 结果就是「明明在播这个列表里的歌，按钮却还是『播放』、一点就从头来」——那正是要修掉的不合理。
     * 与行高亮同一个判据（isCurrent = currentId === tr.id）：列表里有哪行高亮，页头按钮就一定反映播放状态。 */
    const listHasCurrent = (list, currentId) => currentId != null && Array.isArray(list) && list.some((tr) => tr && tr.id === currentId);
    /* 把某一行滚到列表滚动容器的中间。只动列表自己的 scrollTop（不碰外层页面），
     * 只在浏览器里调用（smoke 沙箱没有这些 DOM API），行已完整可见就不动；返回是否滚了。
     * 目标行离可视区超过 1.5 屏时不做平滑滚动（长距离平滑只会让用户晕），直接跳。 */
    const scrollRowIntoView = (listEl, rowEl, smooth) => {
      if (!listEl || !rowEl || typeof rowEl.getBoundingClientRect !== 'function' || typeof listEl.getBoundingClientRect !== 'function') return false;
      const box = listEl.getBoundingClientRect();
      const r = rowEl.getBoundingClientRect();
      /* 顶部留出分组吸顶头（约 30px）的高度，别让行被盖住 */
      if (r.top >= box.top + 30 && r.bottom <= box.bottom) return false;
      const far = r.top < box.top - box.height * 1.5 || r.bottom > box.bottom + box.height * 1.5;
      const top = Math.max(0, listEl.scrollTop + (r.top - box.top) - (box.height - r.height) / 2);
      if (smooth && !far && !reducedMotion() && typeof listEl.scrollTo === 'function') listEl.scrollTo({ top, behavior: 'smooth' });
      else listEl.scrollTop = top;
      return true;
    };
    const reducedMotion = () => {
      try { return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
      catch (_) { return false; }
    };
    /* 点歌反馈（二十八期）：被点的那一行闪一下——品牌色底 + 轻微按压回弹，动画结束即摘掉类名。
     * 同一行连点要先摘再加并强制回流，否则同名动画不会重播；animationend 只认行自己的（子元素的转圈 / 其它动画会冒泡上来）；
     * 兜底定时器保证高亮不会留在行上；系统「减少动态效果」时不闪。返回是否闪了。 */
    const flashRow = (e, className = 'dshm-srow-flash') => {
      let el = null;
      try { el = e && e.currentTarget && typeof e.currentTarget.closest === 'function' ? e.currentTarget.closest('.dshm-srow, .dshm-row, .dshm-song') : null; } catch { el = null; }
      if (!el || !el.classList || reducedMotion()) return false;
      el.classList.remove(className);
      void el.offsetWidth;
      el.classList.add(className);
      let done = false;
      const onEnd = (ev) => { if (!ev || ev.target === el || ev.target == null) finish(); };
      const finish = () => {
        if (done) return;
        done = true;
        el.classList.remove(className);
        if (typeof el.removeEventListener === 'function') el.removeEventListener('animationend', onEnd);
      };
      if (typeof el.addEventListener === 'function') el.addEventListener('animationend', onEnd);
      if (typeof setTimeout === 'function') setTimeout(finish, 1600);
      return true;
    };
    /* 0.8.11：主机返回的试听错误自带「试听失败：」前缀（host/preview.js），再拼 t('previewFail') 会显示成
     * 「试听失败：试听失败：ENOENT …」；这里只在主机文案没有该前缀时才补。 */
    const previewNotice = (t, error) => {
      const s = String(error ?? '').trim();
      const p = t('previewFail');
      return !s ? p : (s.startsWith(p) || s.startsWith('试听失败') ? s : p + '：' + s);
    };

    /* §3.16 第 4 步：在线歌拿不到整首的原因 → 一句人话（和 §3.1 是同一张表）。case 来自主机 stream-info / stream
     *  404 回包的 case：region-restricted（地区没有）/ need-vip（要 VIP）/ need-login（要登录）各有各的话；
     *  upstream = 主机没应答或网络断了 → 用主机给的那句话，主机只回了裸的「HTTP 503」就改说网络那句；
     *  no-audio 和不认识的 → ''（调用方用回默认文案，不乱说）。 */
    const STREAM_CASE_KEYS = Object.freeze({ 'region-restricted': 'streamWhyRegion', 'need-vip': 'streamWhyVip', 'need-login': 'streamWhyLogin' });
    function platformName(t, provider) {
      return provider === 'netease' ? t('srcNetease') : provider === 'qq' ? t('srcQq') : provider === 'qishui' ? t('srcQishui') : (provider || t('audioFailPlatformAny'));
    }
    function streamWhyText(t, failure) {
      const kase = failure && failure.case;
      if (kase && Object.hasOwn(STREAM_CASE_KEYS, kase)) return fmt(t(STREAM_CASE_KEYS[kase]), { platform: platformName(t, failure.platform) });
      if (kase !== 'upstream') return '';
      const msg = String((failure && failure.message) || '').trim();
      return !msg || /^HTTP \d+$/.test(msg) ? t('audioFailNetwork') : msg;
    }
    /* 两句说明接在一起（平台原因 + 预热没成的原因）：前一句以句号收尾就直接接（英文补个空格），否则用「；」隔开 */
    function joinNotes(a, b) {
      const x = String(a || '').trim();
      const y = String(b || '').trim();
      if (!x || !y) return x || y;
      return /[。！？…]$/.test(x) ? x + y : (/[.!?]$/.test(x) ? x + ' ' + y : x + '；' + y);
    }
    function formatTime(sec) {
      if (sec == null || !isFinite(sec) || sec < 0) return '--:--';
      const s = Math.floor(sec % 60);
      const m = Math.floor(sec / 60) % 60;
      const hh = Math.floor(sec / 3600);
      const mm = hh > 0 ? String(m).padStart(2, '0') : String(m);
      return (hh > 0 ? hh + ':' : '') + mm + ':' + String(s).padStart(2, '0');
    }

    const baseUrl = typeof document !== 'undefined' ? document.baseURI : '/';
    const resolveUrl = (path) => {
      try {
        // Host convention (agreed with 磐石): JSON carries root-absolute paths,
        // resolved here against the document base with the leading '/' stripped
        // (same rule as the boot graph) so a non-root mount keeps working.
        const rel = String(path).replace(/^\/+/, '');
        return new URL(rel, baseUrl).href;
      } catch { return path; }
    };

    /* Audio must load over the Host's real HTTP origin, not the document base.
     * In the desktop app the document is served from the dsh-app:// shell
     * protocol, whose request proxy re-streams the body and drops Content-Length
     * — a response shape the Chromium media pipeline cannot byte-range seek, so
     * lyric/progress jumps snap back to the old position. The desktop boot
     * exposes the loopback HTTP origin as __DSH_TRANSPORT__.streamBaseUrl; the
     * audio route needs no auth and <audio> loads cross-origin without CORS, so
     * pointing it straight at that origin restores seeking. In the web app
     * streamBaseUrl is absent and the document base is already HTTP. Read lazily
     * (per load) because the transport global is installed during boot.
     *
     * Loudness equalisation (7a) additionally taps the element into Web Audio, and
     * a cross-origin element may only be tapped when it was loaded with
     * crossorigin="anonymous" — see loudCrossOriginFor in createPlayer. */
    const resolveMediaUrl = (path) => {
      try {
        const transport = typeof globalThis !== 'undefined' ? globalThis.__DSH_TRANSPORT__ : null;
        const base = transport && typeof transport.streamBaseUrl === 'string' && transport.streamBaseUrl
          ? transport.streamBaseUrl : baseUrl;
        const rel = String(path).replace(/^\/+/, '');
        return new URL(rel, base).href;
      } catch { return resolveUrl(path); }
    };

    /* 响度均衡用：媒体地址与页面是不是跨源（桌面版：页面在 dsh-app://app，音频在 127.0.0.1）。 */
    const isCrossOriginUrl = (url) => {
      try { return new URL(url).origin !== new URL(baseUrl).origin; } catch { return false; }
    };
    /* 一条媒体路由的「前缀」= 源 + 路径最后一段之前的部分，例如 http://127.0.0.1:3080/dsh-music/audio：
     * 跨源读数（能不能带 crossorigin）按路由记经验，同一首歌的曲 id 不同也共用。 */
    const mediaRoutePrefix = (url) => {
      try {
        const u = new URL(url);
        return u.origin + u.pathname.slice(0, u.pathname.lastIndexOf('/'));
      } catch { return null; }
    };
    /* 去掉响度均衡加上的 cors=1 查询参数（退回不带 crossorigin 时要用回原地址）。 */
    const stripCorsParam = (url) => {
      try {
        const u = new URL(url);
        if (!u.searchParams.has('cors')) return url;
        u.searchParams.delete('cors');
        return u.href;
      } catch { return url; }
    };

    /* Traditional→simplified map (S1-002): covers the characters occurring in
     * this library's song titles so a simplified query matches traditional
     * tags. Search-only normalization, never rewrites displayed text. */
    const T2S = {
      輝:'辉',歲:'岁',軌:'轨',跡:'迹',猶:'犹',闊:'阔',夢:'梦',淚:'泪',橋:'桥',
      牽:'牵',掛:'挂',鴿:'鸽',與:'与',妳:'你',湯:'汤',蹈:'蹈',彎:'弯',呂:'吕',孫:'孙',
      張:'张',學:'学',陳:'陈',葉:'叶',蕭:'萧',許:'许',譚:'谭',鄭:'郑',黃:'黄',盧:'卢',
      愛:'爱',戀:'恋',風:'风',雲:'云',車:'车',馬:'马',鳥:'鸟',語:'语',難:'难',場:'场',
      遊:'游',戲:'戏',傑:'杰',會:'会',執:'执',曖:'暧',無:'无',曉:'晓',濕:'湿',內:'内',
      傷:'伤',癡:'痴',聲:'声',絕:'绝',對:'对',終:'终',雙:'双',發:'发',過:'过',後:'后',
      開:'开',關:'关',門:'门',見:'见',聽:'听',書:'书',畫:'画',樂:'乐',團:'团',隊:'队',
      員:'员',飛:'飞',機:'机',雞:'鸡',鴨:'鸭',魚:'鱼',飯:'饭',麵:'面',藝:'艺',鐘:'钟',
      響:'响',歸:'归',訊:'讯',號:'号',個:'个',們:'们',這:'这',裡:'里',麼:'么',義:'义',
      於:'于',戰:'战',術:'术',補:'补',萬:'万',專:'专',業:'业',歷:'历',動:'动',靜:'静',
      讓:'让',誰:'谁',變:'变',東:'东',兩:'两',嚴:'严',臨:'临',為:'为',蘋:'苹',帶:'带',
      離:'离',雜:'杂',館:'馆',頭:'头',點:'点',廳:'厅',錯:'错',錄:'录',錢:'钱',長:'长',
      時:'时',鏈:'链',閃:'闪',閒:'闲',問:'问',間:'间',誤:'误',悶:'闷',壽:'寿',覺:'觉',覽:'览',觀:'观',
      歡:'欢',殘:'残',湊:'凑',滅:'灭',滿:'满',漸:'渐',燒:'烧',燈:'灯',獨:'独',獲:'获',
      環:'环',種:'种',積:'积',窮:'穷',競:'竞',筆:'笔',築:'筑',簡:'简',類:'类',級:'级',
      練:'练',縣:'县',織:'织',續:'续',經:'经',緣:'缘',編:'编',緩:'缓',縮:'缩',劇:'剧',
      勸:'劝',勝:'胜',務:'务',區:'区',醫:'医',廠:'厂',廢:'废',強:'强',彈:'弹',徹:'彻',
      憶:'忆',懷:'怀',擁:'拥',擊:'击',據:'据',擬:'拟',攝:'摄',敵:'敌',斷:'断',舊:'旧',
      顯:'显',頂:'顶',頓:'顿',頻:'频',顆:'颗',題:'题',顏:'颜',願:'愿',養:'养',餘:'余',
      餵:'喂',馳:'驰',驅:'驱',驚:'惊',癢:'痒',畢:'毕',
    };
    function normalizeZh(s) {
      const lower = String(s || '').toLowerCase();
      let out = '';
      for (const ch of lower) out += T2S[ch] || ch;
      return out;
    }

    function readPrefs() {
      try {
        const raw = localStorage.getItem('dsh-music.prefs');
        return raw ? JSON.parse(raw) : {};
      } catch { return {}; }
    }
    function writePrefs(patch) {
      try {
        localStorage.setItem('dsh-music.prefs', JSON.stringify({ ...readPrefs(), ...patch }));
      } catch { /* private mode etc. — prefs are best-effort */ }
    }

    /** Minimal observable store: getSnapshot + subscribe, immutable updates. */
    function createStore(initial) {
      let state = initial;
      const listeners = new Set();
      return {
        getSnapshot: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
        set: (patch) => {
          state = { ...state, ...patch };
          for (const fn of [...listeners]) fn();
        },
      };
    }

    /* ================================================================
     * 2b. Minimal QR encoder (Model 2, byte mode, v1–10, EC level M) — renders the
     *     NetEase login URL as SVG modules. Zero deps; verified with zxing-cpp + OpenCV.
     *     ================================================================ */
    /* QR-BEGIN：极简 QR Code 编码器（Model 2，byte 模式，版本 1–10，纠错级 M，自动选版 + 8 掩码择优）。
       只用于把网易云登录 URL 渲染成二维码；零依赖、纯函数，返回扁平模块矩阵供 SVG 渲染。 */;
    const QR_EC_LEVEL = 'M';
    const QR_EC_BITS = { L: 1, M: 0, Q: 3, H: 2 }
    // [每块纠错码字, 组1块数, 组1数据码字, 组2块数, 组2数据码字]（版本 1–10 × L/M/Q/H，ISO/IEC 18004 表 9）
    const QR_EC_TABLE = [
      [[7, 1, 19, 0, 0], [10, 1, 16, 0, 0], [13, 1, 13, 0, 0], [17, 1, 9, 0, 0]],
      [[10, 1, 34, 0, 0], [16, 1, 28, 0, 0], [22, 1, 22, 0, 0], [28, 1, 16, 0, 0]],
      [[15, 1, 55, 0, 0], [26, 1, 44, 0, 0], [18, 2, 17, 0, 0], [22, 2, 13, 0, 0]],
      [[20, 1, 80, 0, 0], [18, 2, 32, 0, 0], [26, 2, 24, 0, 0], [16, 4, 9, 0, 0]],
      [[26, 1, 108, 0, 0], [24, 2, 43, 0, 0], [18, 2, 15, 2, 16], [22, 2, 11, 2, 12]],
      [[18, 2, 68, 0, 0], [16, 4, 27, 0, 0], [24, 4, 19, 0, 0], [28, 4, 15, 0, 0]],
      [[20, 2, 78, 0, 0], [18, 4, 31, 0, 0], [18, 2, 14, 4, 15], [26, 4, 13, 1, 14]],
      [[24, 2, 97, 0, 0], [22, 2, 38, 2, 39], [22, 4, 18, 2, 19], [26, 4, 14, 2, 15]],
      [[30, 2, 116, 0, 0], [22, 3, 36, 2, 37], [20, 4, 16, 4, 17], [24, 4, 12, 4, 13]],
      [[18, 2, 68, 2, 69], [26, 4, 43, 1, 44], [24, 6, 19, 2, 20], [28, 6, 15, 2, 16]],
    ];
    // 校正图形中心坐标（版本 1–10）
    // 总码字数（版本 1–10）
    const QR_TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
    const QR_ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
    const QR_GF_EXP = new Uint8Array(512);
    const QR_GF_LOG = new Uint8Array(256);
    for (let i = 0, x = 1; i < 255; i++) { QR_GF_EXP[i] = x; QR_GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d }
    for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
    const qrGfMul = (a, b) => (a && b ? QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]] : 0);
    // RS 生成多项式 ∏(x - α^i)，降幂系数，首项为 1
    function qrRsGenerator(degree) {
      let poly = [1];
      for (let i = 0; i < degree; i++) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j++) { next[j] ^= poly[j]; next[j + 1] ^= qrGfMul(poly[j], QR_GF_EXP[i]) }
        poly = next;
      }
      return poly;
    }
    function qrRsRemainder(data, degree) {
      const gen = qrRsGenerator(degree);
      const rem = new Uint8Array(degree);
      for (const d of data) {
        const factor = d ^ rem[0];
        rem.copyWithin(0, 1);
        rem[degree - 1] = 0;
        if (factor) for (let i = 0; i < degree; i++) rem[i] ^= qrGfMul(gen[i + 1], factor);
      }
      return rem;
    }
    /** 把字节编成数据码字：模式指示 0100 + 8/16 位长度 + 数据 + 终止符 + 0xEC/0x11 填充 */
    function qrCodewords(bytes, version, dataCodewords) {
      const capacityBits = dataCodewords * 8;
      const bits = [];
      const push = (value, n) => { for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
      push(4, 4);
      push(bytes.length, version <= 9 ? 8 : 16);
      for (const b of bytes) push(b, 8);
      push(0, Math.min(4, capacityBits - bits.length));
      if (bits.length % 8) push(0, 8 - (bits.length % 8));
      for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) push(pad, 8);
      const out = new Uint8Array(dataCodewords);
      for (let i = 0; i < dataCodewords; i++) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j]; out[i] = v }
      return out;
    }
    /** 分块 + RS 纠错 + 交织 */
    function qrInterleave(data, spec) {
      const [ecPerBlock, g1Count, g1Data, g2Count, g2Data] = spec;
      const blocks = [];
      let offset = 0;
      for (let i = 0; i < g1Count; i++) { blocks.push(Array.from(data.slice(offset, offset + g1Data))); offset += g1Data }
      for (let i = 0; i < g2Count; i++) { blocks.push(Array.from(data.slice(offset, offset + g2Data))); offset += g2Data }
      const ecc = blocks.map((b) => Array.from(qrRsRemainder(Uint8Array.from(b), ecPerBlock)));
      const maxData = Math.max(g1Data, g2Data);
      const out = [];
      for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
      for (let i = 0; i < ecPerBlock; i++) for (const e of ecc) out.push(e[i]);
      return Uint8Array.from(out);
    }
    function qrBuildBase(version) {
      const size = version * 4 + 17;
      const modules = new Uint8Array(size * size);
      const isFunction = new Uint8Array(size * size);
      const set = (r, c, v) => { modules[r * size + c] = v; isFunction[r * size + c] = 1 }
      const finder = (r0, c0) => {
        for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
          const rr = r0 + r, cc = c0 + c;
          if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
          const dark = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          set(rr, cc, dark ? 1 : 0);
        }
      }
      finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
      for (let i = 8; i < size - 8; i++) { const v = i % 2 === 0 ? 1 : 0; set(6, i, v); set(i, 6, v) }
      const centers = QR_ALIGN[version - 1];
      const last = centers.length - 1;
      for (const ci of centers.keys()) for (const cj of centers.keys()) {
        if ((ci === 0 && cj === 0) || (ci === 0 && cj === last) || (ci === last && cj === 0)) continue;
        const cr = centers[ci], cc = centers[cj];
        for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(cr + r, cc + c, Math.max(Math.abs(r), Math.abs(c)) !== 1 ? 1 : 0);
      }
      set(size - 8, 8, 1);
      for (let i = 0; i <= 8; i++) if (i !== 6) { isFunction[8 * size + i] = 1; isFunction[i * size + 8] = 1 }
      for (let i = 0; i < 8; i++) isFunction[8 * size + size - 1 - i] = 1;
      for (let i = 0; i < 7; i++) isFunction[(size - 1 - i) * size + 8] = 1;
      if (version >= 7) {
        let rem = version << 12;
        for (let i = 17; i >= 12; i--) if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
        const bits = (version << 12) | (rem & 0xfff);
        for (let i = 0; i < 18; i++) {
          const bit = (bits >>> i) & 1;
          const a = size - 11 + (i % 3), b = Math.floor(i / 3);
          set(b, a, bit);
          set(a, b, bit);
        }
      }
      return { size, modules, isFunction }
    }
    const QR_MASKS = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x, y) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    function qrWriteFormat(base, mask) {
      const { size, modules } = base;
      const data = QR_EC_BITS[QR_EC_LEVEL] << 3 | mask;
      let rem = data << 10;
      for (let i = 14; i >= 10; i--) if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
      const bits = ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
      const put = (r, c, i) => { modules[r * size + c] = (bits >>> i) & 1 }
      for (let i = 0; i <= 5; i++) put(i, 8, i);
      put(7, 8, 6); put(8, 8, 7); put(8, 7, 8);
      for (let i = 9; i < 15; i++) put(8, 14 - i, i);
      for (let i = 0; i < 8; i++) put(8, size - 1 - i, i);
      for (let i = 8; i < 15; i++) put(size - 15 + i, 8, i);
      modules[(size - 8) * size + 8] = 1;
    }
    function qrPenalty(base) {
      const { size, modules } = base;
      let score = 0;
      const at = (r, c) => modules[r * size + c];
      // N1：行/列连续同色 ≥5
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
        let runH = 1;
        while (c + runH < size && at(r, c + runH) === at(r, c)) runH++
        let runV = 1;
        while (r + runV < size && at(r + runV, c) === at(r, c)) runV++
        if (runH >= 5) score += 3 + runH - 5;
        if (runV >= 5) score += 3 + runV - 5;
      }
      // N2：2×2 同色块
      for (let r = 0; r < size - 1; r++) for (let c = 0; c < size - 1; c++) {
        const v = at(r, c);
        if (at(r, c + 1) === v && at(r + 1, c) === v && at(r + 1, c + 1) === v) score += 3;
      }
      // N3：1011101 且一侧有 0000（行与列）
      const P1 = 0b00001011101, P2 = 0b10111010000;
      const scan = (get) => {
        let acc = 0;
        for (let i = 0; i < size; i++) {
          acc = ((acc << 1) | get(i)) & 0x7ff;
          if (i >= 10 && (acc === P1 || acc === P2)) score += 40;
        }
      }
      for (let r = 0; r < size; r++) { scan((c) => at(r, c)); scan((c) => at(c, r)) }
      // N4：暗模块比例偏离 50%
      let dark = 0;
      for (let i = 0; i < modules.length; i++) dark += modules[i];
      score += 10 * Math.floor(Math.abs((dark * 100) / modules.length - 50) / 5);
      return score;
    }
    /** 入口：文本 → { version, size, mask, modules: Uint8Array(size*size) }；超出容量返回 null */
    function qrEncode(text, encoder = new TextEncoder()) {
      const bytes = encoder.encode(String(text ?? ''));
      let version = 0;
      let spec = null;
      let dataCodewords = 0;
      for (let v = 1; v <= 10; v++) {
        const s = QR_EC_TABLE[v - 1][['L', 'M', 'Q', 'H'].indexOf(QR_EC_LEVEL)];
        const dc = QR_TOTAL[v - 1] - s[0] * (s[1] + s[3]);
        const countBits = v <= 9 ? 8 : 16;
        if (4 + countBits + bytes.length * 8 <= dc * 8) { version = v; spec = s; dataCodewords = dc; break }
      }
      if (!version) return null;
      const base = qrBuildBase(version);
      const codewords = qrInterleave(qrCodewords(bytes, version, dataCodewords), spec);
      const { size, modules, isFunction } = base;
      let bit = 0;
      const totalBits = codewords.length * 8;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (isFunction[y * size + x] || bit >= totalBits) continue;
          modules[y * size + x] = (codewords[bit >>> 3] >>> (7 - (bit & 7))) & 1;
          bit++
        }
      }
      // 8 个掩码择优：在未掩码副本上逐个试
      const clean = Uint8Array.from(modules);
      let best = null;
      for (let m = 0; m < 8; m++) {
        modules.set(clean);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!isFunction[y * size + x] && QR_MASKS[m](x, y)) modules[y * size + x] ^= 1;
        qrWriteFormat(base, m);
        const score = qrPenalty(base);
        if (!best || score < best.score) best = { mask: m, score, modules: Uint8Array.from(modules) }
      }
      return { version, size, mask: best.mask, modules: best.modules }
    }
    /* QR-END */

    /* ================================================================
     * 3. Original icon set (hand-drawn paths, currentColor, 24 viewBox)
     * ================================================================ */
    function makeIcon(nodes, defaults) {
      return function Icon({ size = 18, style, className } = {}) {
        return h('svg', {
          viewBox: '0 0 24 24', width: size, height: size,
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': true, focusable: false, style, className,
          ...defaults,
        }, nodes.map((n, i) => h(n[0], { key: i, ...n[1] })));
      };
    }
    const FILLED = { fill: 'currentColor', stroke: 'none' };

    const IconNote = makeIcon([
      ['path', { d: 'M9 18V5l10-2v13' }],
      ['circle', { cx: 6.5, cy: 18, r: 2.5 }],
      ['circle', { cx: 16.5, cy: 16, r: 2.5 }],
    ]);
    const IconPlay = makeIcon([['path', { d: 'M8 5.4v13.2L19 12z', ...FILLED }]]);
    const IconPause = makeIcon([
      ['rect', { x: 7, y: 5, width: 3.4, height: 14, rx: 1.1, ...FILLED }],
      ['rect', { x: 13.6, y: 5, width: 3.4, height: 14, rx: 1.1, ...FILLED }],
    ]);
    const IconSquare = makeIcon([['rect', { x: 6, y: 6, width: 12, height: 12, rx: 2, ...FILLED }]]);
    const IconPrev = makeIcon([
      ['path', { d: 'M18.5 6v12L10 12z', ...FILLED }],
      ['path', { d: 'M6.5 5.5v13', strokeWidth: 2.2 }],
    ]);
    const IconNext = makeIcon([
      ['path', { d: 'M5.5 6v12L14 12z', ...FILLED }],
      ['path', { d: 'M17.5 5.5v13', strokeWidth: 2.2 }],
    ]);
    const IconShuffle = makeIcon([
      ['path', { d: 'M3 7h3.4c1.5 0 2.9.7 3.8 1.9l4.2 6.2c.9 1.2 2.3 1.9 3.8 1.9H21' }],
      ['path', { d: 'M3 17h3.4c1.5 0 2.9-.7 3.8-1.9l.8-1.2' }],
      ['path', { d: 'M14.1 8.8l.8-1.1C15.8 6.5 17.2 5.8 18.7 5.8H21' }],
      ['path', { d: 'M18.5 3.3 21.5 5.8 18.5 8.3' }],
      ['path', { d: 'M18.5 14.5 21.5 17 18.5 19.5' }],
    ]);
    const IconRepeat = makeIcon([
      ['path', { d: 'M17 2.8 20.4 6.2 17 9.6' }],
      ['path', { d: 'M3.6 11.2V9.6a3.4 3.4 0 0 1 3.4-3.4h13.4' }],
      ['path', { d: 'M7 21.2 3.6 17.8 7 14.4' }],
      ['path', { d: 'M20.4 12.8v1.6a3.4 3.4 0 0 1-3.4 3.4H3.6' }],
    ]);
    const IconRepeatOne = makeIcon([
      ['path', { d: 'M17 2.8 20.4 6.2 17 9.6' }],
      ['path', { d: 'M3.6 11.2V9.6a3.4 3.4 0 0 1 3.4-3.4h13.4' }],
      ['path', { d: 'M7 21.2 3.6 17.8 7 14.4' }],
      ['path', { d: 'M20.4 12.8v1.6a3.4 3.4 0 0 1-3.4 3.4H3.6' }],
      ['path', { d: 'M11.2 10.4l1.4-.9V15', strokeWidth: 1.6 }],
    ]);
    const IconVolume = makeIcon([
      ['path', { d: 'M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5z', ...FILLED }],
      ['path', { d: 'M15.5 9.2a4.1 4.1 0 0 1 0 5.6' }],
      ['path', { d: 'M18.2 6.6a7.9 7.9 0 0 1 0 10.8' }],
    ]);
    const IconMute = makeIcon([
      ['path', { d: 'M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5z', ...FILLED }],
      ['path', { d: 'M16 9.5l5 5M21 9.5l-5 5' }],
    ]);
    const IconSearch = makeIcon([
      ['circle', { cx: 11, cy: 11, r: 6.5 }],
      ['path', { d: 'M15.8 15.8 20.5 20.5' }],
    ]);
    const IconRefresh = makeIcon([
      ['path', { d: 'M20 12a8 8 0 1 1-2.34-5.66' }],
      ['path', { d: 'M20.4 2.8v4h-4' }],
    ]);
    const IconClose = makeIcon([['path', { d: 'M6 6l12 12M18 6 6 18' }]]);
    const IconPlus = makeIcon([['path', { d: 'M12 5v14M5 12h14' }]]);
    const IconChevronDown = makeIcon([['path', { d: 'M6 9.5l6 6 6-6' }]]);
    const IconChevronUp = makeIcon([['path', { d: 'M6 14.5l6-6 6 6' }]]);
    const IconChevronLeft = makeIcon([['path', { d: 'M14.5 6l-6 6 6 6' }]]);
    const IconGrip = makeIcon([
      ['path', { d: 'M9 7.2h.1M15 7.2h.1M9 12h.1M15 12h.1M9 16.8h.1M15 16.8h.1', strokeWidth: 2.6 }],
    ]);
    const IconSparkles = makeIcon([
      ['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z' }],
      ['path', { d: 'M18.6 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z' }],
    ]);
    const IconCheck = makeIcon([['path', { d: 'M5 12.5l4.4 4.4L19 7' }]]);
    const IconFolder = makeIcon([
      ['path', { d: 'M4 6.8A1.8 1.8 0 0 1 5.8 5h3.1l1.8 2.1h7.5A1.8 1.8 0 0 1 20 8.9v8.3a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 17.2z' }],
    ]);
    const IconDisc = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 8.6 }],
      ['circle', { cx: 12, cy: 12, r: 2.4 }],
    ]);
    const IconAlert = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 8.6 }],
      ['path', { d: 'M12 7.6v5.2M12 16.4v.1' }],
    ]);
    const IconQueue = makeIcon([['path', { d: 'M4 6.5h16M4 12h16M4 17.5h10' }]]);
    /* §3.4 队列三件套：列表 + 播放三角 = 下一首播放；落到末线的箭头 = 移到末尾 */
    const IconPlayNext = makeIcon([
      ['path', { d: 'M4 6.5h12M4 12h7M4 17.5h7' }],
      ['path', { d: 'M14.5 9v9l7.5-4.5z', ...FILLED }],
    ]);
    const IconMoveEnd = makeIcon([
      ['path', { d: 'M12 4.5v11M7.5 11.5l4.5 4.5 4.5-4.5' }],
      ['path', { d: 'M5 19.5h14' }],
    ]);
    /* 三十二期：曲库列表「封面墙 / 曲目单」切换 */
    const IconGrid = makeIcon([['path', { d: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' }]]);
    const IconList = makeIcon([['path', { d: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01' }]]);
    const IconDownload = makeIcon([
      ['path', { d: 'M12 4v10' }],
      ['path', { d: 'M8 10.5 12 14.5 16 10.5' }],
      ['path', { d: 'M5 18.5h14' }],
    ]);
    /* 喜欢列表导入：箭头进入一个盒（区别于下载的“落入托盘”）。 */
    const IconExternal = makeIcon([['path', { d: 'M14 4h6v6' }], ['path', { d: 'M20 4l-9 9' }], ['path', { d: 'M19 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5H10' }]]);
    const IconImport = makeIcon([
      ['path', { d: 'M19 13v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5v-11A1.5 1.5 0 0 1 6.5 5H11' }],
      ['path', { d: 'M20 4l-8.5 8.5' }],
      ['path', { d: 'M11.5 7.5v5h5' }],
    ]);
    const IconTrash = makeIcon([
      ['path', { d: 'M4 7h16' }],
      ['path', { d: 'M9.5 7V4.8a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8V7' }],
      ['path', { d: 'M6.5 7l.8 11.4a1.6 1.6 0 0 0 1.6 1.6h6.2a1.6 1.6 0 0 0 1.6-1.6L17.5 7' }],
      ['path', { d: 'M10 11v5M14 11v5' }],
    ]);
    const IconMore = makeIcon([
      ['circle', { cx: 5.5, cy: 12, r: 1.4, ...FILLED }],
      ['circle', { cx: 12, cy: 12, r: 1.4, ...FILLED }],
      ['circle', { cx: 18.5, cy: 12, r: 1.4, ...FILLED }],
    ]);
    /* §3.3 睡眠定时器：一轮月牙（路径自绘） */
    const IconMoon = makeIcon([['path', { d: 'M20.8 13.1A8.5 8.5 0 1 1 10.9 3.2a7.2 7.2 0 0 0 9.9 9.9z' }]]);
    /* 迷你条开关：画中画——一块面板，右下角浮着一条小条（就是悬浮迷你条的样子）。 */
    const IconMini = makeIcon([
      ['rect', { x: 3, y: 4.5, width: 18, height: 15, rx: 2.5 }],
      ['rect', { x: 11.5, y: 11.5, width: 8, height: 6, rx: 1.3, ...FILLED }],
    ]);
    /* 迷你条开关（关）：同一块面板，小条改成虚线空框、再压一道斜杠——「有 / 没有」靠形状分辨，不靠颜色。 */
    const IconMiniOff = makeIcon([
      ['rect', { x: 3, y: 4.5, width: 18, height: 15, rx: 2.5 }],
      ['rect', { x: 11.5, y: 11.5, width: 8, height: 6, rx: 1.3, strokeDasharray: '2.2 1.6' }],
      ['path', { d: 'M10.6 20.4 20.4 9.6' }],
    ]);
    /* 设置：齿轮（喜欢列表同步 / 推荐口味 / 音乐库 都收在这一个入口里）。 */
    const IconGear = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }],
    ]);
    const IconHeart = makeIcon([
      ['path', { d: 'M12 20s-7.4-4.6-9.3-9C1.4 7.6 3.4 4.5 6.6 4.5c2 0 3.4 1.1 4.2 2.4l1.2 2 1.2-2c.8-1.3 2.2-2.4 4.2-2.4 3.2 0 5.2 3.1 3.9 6.5-1.9 4.4-9.3 9-9.3 9z' }],
    ], { 'data-heart': 1 });

    /* Thumbs-down: an outline hand, drawn for the dislike (taste) button. */
    const IconThumbDown = makeIcon([
      ['path', { d: 'M10.5 14.5V4.2c0-.7.6-1.2 1.3-1.2h4.4c.6 0 1.1.4 1.3 1l2.4 6.6c.2.5.1 1.1-.2 1.5-.3.4-.8.7-1.3.7h-4.1l.8 3.9c.2.9-.3 1.8-1.1 2.2-.5.3-1.1.3-1.6 0-.3-.2-.6-.5-.8-.9l-1.1-2.9z' }],
      ['path', { d: 'M6.8 14.5H4.9c-.7 0-1.2-.5-1.2-1.2V4.2c0-.7.5-1.2 1.2-1.2h1.9c.7 0 1.2.5 1.2 1.2v9.1c0 .7-.5 1.2-1.2 1.2z' }],
    ], { 'data-thumbdown': 1 });
    /* 歌词修正：几行词 + 一支笔（与 👎「不喜欢这首歌」区分开） */
    const IconEdit = makeIcon([['path', { d: 'M4 20h4l11-11-4-4L4 16v4z' }], ['path', { d: 'M13 7l4 4' }]]);
    const IconLyricFix = makeIcon([
      ['path', { d: 'M4 5.5h16M4 10.5h9M4 15.5h6' }],
      ['path', { d: 'M12.6 20l.6-2.9 6.6-6.6a1.5 1.5 0 0 1 2.1 2.1l-6.6 6.6-2.7.8z' }],
    ], { 'data-lyricfix': 1 });

    /* ================================================================
     * 4. Styles — every color is a host theme token (--dsw-alias-*)
     * ================================================================ */
    const CSS = `
.dshm-panel{--dshm-axis:1160px;--dshm-pad:clamp(16px,2.4vw,32px);--dshm-love:#e5485b;position:relative;container-type:inline-size;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;}
.dshm-panel :is(button,[role="button"],a,[tabindex]):focus{outline:none;}
.dshm-panel :is(button,[role="button"],a,[tabindex]):focus-visible,.dshm-mini :is(button,[role="button"]):focus-visible,.dshm-mini-fab:focus-visible,.dshm-modal :is(button,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-panel :is(input,select):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-welcome-hero{position:relative;display:block;}
.dshm-welcome-glow{display:none;}
.dshm-set-masthead{display:flex;align-items:center;gap:14px;}
.dshm-welcome-fish{position:relative;display:flex;flex:none;}
.dshm-set-masthead-text{min-width:0;}
.dshm-welcome-title{font-size:23px;font-weight:700;margin:0 0 4px;letter-spacing:-.2px;text-align:left;line-height:1.2;}
.dshm-welcome-sub{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.65;max-width:480px;margin:0;text-align:left;}
.dshm-welcome-actions{display:flex;gap:10px;justify-content:flex-start;margin-top:22px;flex-wrap:wrap;}
.dshm-wbtn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;padding:9px 18px;border-radius:10px;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:background .15s,border-color .15s,transform .15s;}
.dshm-wbtn:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-wbtn:active{transform:translateY(1px);}
.dshm-wbtn:disabled{opacity:.55;cursor:not-allowed;}
.dshm-wbtn-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);border-color:transparent;}
.dshm-wbtn-primary:hover{background:var(--dsw-alias-button-primary-hover);}
.dshm-welcome-points{display:flex;flex-wrap:wrap;gap:4px 14px;margin:14px 0 0;text-align:left;max-width:560px;}
.dshm-wpoint{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.5;}
.dshm-wpoint-dot{width:4px;height:4px;border-radius:50%;background:var(--dsw-alias-label-tertiary);flex:none;}
.dshm-wpoint svg{color:var(--dsw-alias-label-tertiary);flex:none;}
.dshm-welcome-panel{width:100%;}
.dshm-wstep-title{font-size:18px;font-weight:650;margin:0 0 6px;}
.dshm-wstep-sub{color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6;margin:0 auto 18px;max-width:440px;}
.dshm-wgroup{margin:0 0 16px;text-align:left;}
.dshm-wlabel{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-bottom:8px;}
.dshm-wchips{display:flex;flex-wrap:wrap;gap:7px;}
.dshm-wchip{appearance:none;font:inherit;font-size:12px;padding:6px 13px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;transition:background .15s,border-color .15s,color .15s;}
.dshm-wchip:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-wchip-on,.dshm-wchip-on:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,transparent);}
.dshm-wchip-on:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 15%,var(--dsw-alias-bg-layer-1));}
.dshm-wcards{display:flex;flex-direction:column;gap:10px;text-align:left;}
.dshm-wcard{appearance:none;font:inherit;display:flex;gap:12px;align-items:flex-start;padding:14px;border-radius:12px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;transition:background .15s,border-color .15s,box-shadow .15s;}
.dshm-wcard:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-wcard-on{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary) inset;}
.dshm-wcard-icon{flex:none;width:34px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-2);}
.dshm-wcard-text{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1;}
.dshm-wcard-title{font-size:13px;font-weight:600;}
.dshm-wcard-body{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.5;}
.dshm-whint{font-size:12px;color:var(--dsw-alias-label-secondary);margin:12px 0 0;line-height:1.55;}
.dshm-wpath{text-align:left;margin-top:14px;}
.dshm-winput{width:100%;box-sizing:border-box;font:inherit;font-size:12.5px;padding:9px 11px;border-radius:9px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);outline:none;transition:border-color .15s;}
.dshm-winput:focus{border-color:var(--dsw-alias-brand-primary);}
.dshm-winput::placeholder{color:var(--dsw-alias-label-secondary);}
.dshm-whint-err{color:var(--dsw-alias-state-error-primary);}
.dshm-eq{margin:14px 0 0;}
.dshm-eq-curve{display:block;width:100%;height:64px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);}
.dshm-eq-grid{stroke:var(--dsw-alias-border-l2);stroke-width:1;}
.dshm-eq-mid{stroke:var(--dsw-alias-border-l3);stroke-width:1;}
.dshm-eq-line{fill:none;stroke:var(--dsw-alias-brand-primary);stroke-width:1.5;stroke-linejoin:round;}
.dshm-eq-headroom{margin:4px 0 0;font-size:11px;color:var(--dsw-alias-label-secondary);}
.dshm-eq-bands{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:4px;margin-top:10px;}
.dshm-eq-fader{display:flex;flex-direction:column;align-items:center;gap:6px;padding:2px 0;border-radius:8px;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;outline:none;}
.dshm-eq-fader:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary) inset;}
.dshm-eq-fader-track{position:relative;width:8px;height:120px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);}
.dshm-eq-fader-zero{position:absolute;left:-5px;right:-5px;top:50%;height:1px;background:var(--dsw-alias-border-l3);}
.dshm-eq-fader-fill{position:absolute;left:0;right:0;border-radius:999px;background:var(--dsw-alias-brand-primary);opacity:.3;}
.dshm-eq-fader-thumb{position:absolute;left:50%;width:16px;height:10px;border-radius:4px;background:var(--dsw-alias-brand-primary);transform:translate(-50%,50%);box-shadow:0 1px 3px var(--dsw-alias-bg-mask-2);}
.dshm-eq-hz{font-size:10px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}
.dshm-wdots{display:flex;gap:6px;justify-content:center;margin-top:22px;}
.dshm-wdot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-border-l2);transition:all .2s;}
.dshm-wdot-on{background:var(--dsw-alias-brand-primary);width:18px;border-radius:3px;}
.dshm-wprogress{display:flex;align-items:center;gap:10px;margin:4px 0 14px;}
.dshm-wprogress-track{flex:1;height:6px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;}
.dshm-wprogress-fill{height:100%;border-radius:99px;background:var(--dsw-alias-brand-primary);transition:width .3s;}
.dshm-wtracks{text-align:left;display:flex;flex-direction:column;gap:5px;margin-bottom:16px;}
.dshm-wtrack{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-wtrack-lic{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary);flex:none;}
@keyframes dshm-float{0%,100%{transform:translateY(0);}50%{transform:translateY(-7px);}}
@keyframes dshm-fade-in{from{opacity:0;transform:translateY(6px);}to{opacity:1;transform:none;}}
@keyframes dshm-fade{from{opacity:0;}to{opacity:1;}}
@keyframes dshm-pop{from{opacity:0;transform:translateY(8px) scale(.985);}to{opacity:1;transform:none;}}
.dshm-panel *{box-sizing:border-box;}
.dshm-header{flex:none;padding:14px var(--dshm-pad) 0;border-bottom:1px solid var(--dsw-alias-border-l1);}
.dshm-header-inner{max-width:var(--dshm-axis);margin:0 auto;}
.dshm-header-inner .dshm-title-row{padding-bottom:8px;}
.dshm-header-inner .dshm-tabs{margin-top:0;}
.dshm-title-row{display:flex;align-items:center;gap:10px;margin-bottom:10px;}
.dshm-title{font-size:17px;font-weight:650;margin:0;letter-spacing:.2px;}
.dshm-count{color:var(--dsw-alias-label-tertiary);font-size:12px;}
.dshm-header-actions{margin-left:auto;display:flex;gap:4px;align-items:center;}
.dshm-tabs{display:flex;gap:4px;}
.dshm-tab{position:relative;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:8px 12px 10px;cursor:pointer;border-radius:8px 8px 0 0;display:inline-flex;align-items:center;gap:6px;transition:color .15s;}
.dshm-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);}
.dshm-tab[aria-selected="true"]{color:var(--dsw-alias-brand-text);font-weight:600;}
.dshm-tab[aria-selected="true"]::after{content:"";position:absolute;left:10px;right:10px;bottom:-1px;height:2px;border-radius:2px;background:var(--dsw-alias-brand-primary);}
.dshm-tab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;border-radius:8px;}
.dshm-tab-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);animation:dshm-pulse 1.6s ease-in-out infinite;}
.dshm-body{flex:1;min-height:0;display:flex;flex-direction:column;container-type:inline-size;}
.dshm-toolbar{flex:none;display:flex;align-items:center;gap:8px;padding:10px var(--dshm-pad);border-bottom:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap;width:100%;max-width:var(--dshm-axis);margin:0 auto;}
.dshm-libtabs{display:flex;align-items:center;gap:4px;padding:8px var(--dshm-pad) 0;width:100%;max-width:var(--dshm-axis);margin:0 auto;flex:none;}
/* 列表页那一条（ListBar）：曲库工具栏与「我喜欢」页头共用。身份在左（只有喜欢页有），搜索吃掉中间，
 * 主动作簇（播放 · 模式 · 同步中）永远贴右缘。不折行：窄屏搜索收缩到 72px。
 * 搜索默认幽灵（与喜欢页 0.8.13 一致），悬停 / 聚焦才显底色。 */
.dshm-listbar{flex:none;display:flex;align-items:center;gap:8px;padding:10px var(--dshm-pad);border-bottom:1px solid var(--dsw-alias-border-l1);width:100%;max-width:var(--dshm-axis);margin:0 auto;min-width:0;flex-wrap:nowrap;}
.dshm-listbar-id{display:flex;align-items:baseline;gap:6px;flex:none;min-width:0;margin-right:2px;}
.dshm-listbar-title{font-size:15px;font-weight:650;letter-spacing:.2px;color:var(--dsw-alias-label-primary);line-height:1.2;white-space:nowrap;}
.dshm-listbar-total{font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);white-space:nowrap;display:inline-flex;align-items:center;gap:4px;}
.dshm-listbar-total .dshm-count-spin{margin-left:0;}
.dshm-listbar .dshm-search{flex:1 1 120px;min-width:72px;max-width:none;height:32px;padding:0 10px;border-radius:8px;background:transparent;border-color:transparent;}
.dshm-listbar .dshm-search:hover{background:var(--dsw-alias-bg-layer-2);}
.dshm-listbar .dshm-search:focus-within{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-brand-primary);}
.dshm-listbar .dshm-chipbtn{height:32px;border-radius:8px;}
.dshm-listbar-quiet{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);padding:0 8px;font-variant-numeric:tabular-nums;}
.dshm-listbar-quiet:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-libtabs-btn{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;padding:5px 12px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:background .12s,color .12s,border-color .12s;white-space:nowrap;}
.dshm-libtabs-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-libtabs-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshm-libtabs-on{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);font-weight:600;}
.dshm-libtabs-count{font-size:11px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-1);border-radius:999px;padding:0 6px;line-height:16px;}
/* 三十三期④：首页「我喜欢」卡片架（.dshm-favs* / .dshm-favcard*）整体搬成第四个 tab 后删除；只留 tile 压暗这一条（SongTile off 态仍用） */
.dshm-favcard-off{opacity:.55;cursor:pointer;}
.dshm-toast{position:fixed;right:20px;bottom:96px;z-index:1200;display:flex;align-items:center;gap:8px;padding:8px 10px 8px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 6px 20px var(--dsw-alias-bg-mask-2);font-size:12.5px;color:var(--dsw-alias-label-primary);animation:dshm-fade-in .18s ease-out;}
.dshm-toast-icon{display:inline-flex;color:var(--dsw-alias-state-success-primary);}
.dshm-toast-text{color:var(--dsw-alias-label-primary);}
.dshm-toast-error .dshm-toast-icon{color:var(--dsw-alias-state-error-primary);}
.dshm-toast-main{appearance:none;border:0;background:transparent;color:var(--dsw-alias-brand-text);font:inherit;cursor:pointer;padding:2px 4px;border-radius:6px;}
.dshm-toast-main:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-toast-x{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;padding:4px;border-radius:6px;display:inline-flex;}
.dshm-search{display:flex;align-items:center;gap:8px;flex:1;min-width:180px;max-width:340px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:6px 10px;color:var(--dsw-alias-label-tertiary);transition:border-color .15s;}
.dshm-search:focus-within{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-secondary);}
.dshm-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;outline:none;box-shadow:none;}
/* 搜索框内层 input 永不画焦点框：焦点态由外层 .dshm-search:focus-within 的边框变化提示（覆盖上面 .dshm-panel :is(input,select):focus-visible 的通用焦点框） */
.dshm-search input:focus,.dshm-search input:focus-visible,.dshm-panel .dshm-search input:focus-visible{outline:none;outline-offset:0;box-shadow:none;}
.dshm-search input::placeholder{color:var(--dsw-alias-label-tertiary);}
.dshm-chipbtn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;border-radius:9px;padding:6px 12px;cursor:pointer;transition:background .15s,color .15s,border-color .15s,transform .1s;}
.dshm-chipbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-chipbtn:active:not(:disabled){transform:scale(.97);}
.dshm-chipbtn:disabled{opacity:.5;cursor:default;}
/* 行内「试听」：无边框幽灵按钮，hover 才浮出来（让位给歌名） */
.dshm-chipbtn-ghost{border-color:transparent;background:transparent;padding:6px;opacity:0;}
.dshm-row:hover .dshm-chipbtn-ghost,.dshm-row:focus-within .dshm-chipbtn-ghost{opacity:1;}
.dshm-chipbtn-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.dshm-chipbtn-primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-inverted);}
.dshm-chipbtn-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-inverted);}
.dshm-chipbtn-stop{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}
.dshm-chipbtn-stop:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-state-error-primary);}
.dshm-chipbtn-on{background:var(--dsw-alias-interactive-bg-active);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);}
.dshm-chipbtn-icon{width:32px;height:32px;padding:0;justify-content:center;border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);}
.dshm-chipbtn-icon:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-chipbtn-icon[aria-pressed="true"]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-active);border-color:var(--dsw-alias-border-l1);}
.dshm-list{flex:1;min-height:0;overflow-y:auto;padding:6px 16px 24px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;width:100%;max-width:var(--dshm-axis);margin:0 auto;}
.dshm-list::-webkit-scrollbar{width:10px;}
.dshm-list::-webkit-scrollbar-track{background:transparent;}
.dshm-list::-webkit-scrollbar-thumb{background:var(--dsw-alias-scrollbar-bg-l2);border-radius:6px;border:2px solid var(--dsw-alias-bg-base);}
.dshm-list::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2);}
.dshm-group-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:6px;padding:10px 8px 6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;}
.dshm-group-head .dshm-group-count{color:var(--dsw-alias-label-tertiary);font-weight:400;}
.dshm-row{display:flex;align-items:center;gap:12px;padding:7px 8px;border-radius:10px;cursor:pointer;transition:background .12s;outline:none;}
.dshm-row-actions{display:flex;gap:2px;opacity:0;transition:opacity .15s;}
.dshm-row:hover .dshm-row-actions,.dshm-row:focus-within .dshm-row-actions{opacity:1;}
.dshm-row:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-row:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary);}
.dshm-row-current{background:var(--dsw-alias-interactive-bg-active);box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary);}
.dshm-row-current:focus-visible{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary),inset 3px 0 0 var(--dsw-alias-brand-primary);}
.dshm-row-current .dshm-row-title{color:var(--dsw-alias-brand-text);}
/* 进入列表 / 点「定位」胶囊时，当前行闪一下品牌色再回到常态（约 1.4s；JS 在 animationend 后摘掉这个类） */
.dshm-row-flash{animation:dshm-row-flash 1.4s ease-out;}
/* 三十二期④：封面墙里被定位到的 tile 也闪一下（:where 压低优先级，减少动效清单里的 .dshm-row-flash{animation:none} 仍然生效） */
:where(.dshm-song).dshm-row-flash{animation:dshm-row-flash 1.4s ease-out;border-radius:12px;}
@keyframes dshm-row-flash{0%,60%{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent);}100%{background:var(--dsw-alias-interactive-bg-active);}}
/* 二十八期：点歌反馈——被点的推荐行品牌色轻闪 + 轻微按压回弹，结束时回到透明（不像 dshm-row-flash 那样停在当前行底色）。
   transform-origin 默认居中；系统「减少动态效果」时整段动画关掉（见下方 reduced-motion 列表）。 */
.dshm-srow-flash{animation:dshm-srow-flash 1.1s ease-out;}
@keyframes dshm-srow-flash{0%{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);transform:scale(.985);}35%{transform:scale(1);}100%{background:transparent;transform:scale(1);}}
/* 三十期：行还在忙（试听准备中 / 排队中）时，轻闪结束落到「忙」底色而不是透明，免得闪完再突然染一层。
   :where() 把特异度压到 0,1,0，下方 reduced-motion 列表里的 animation:none 仍然压得住。 */
:where(.dshm-srow-busy).dshm-srow-flash{animation-name:dshm-srow-flash-busy;}
@keyframes dshm-srow-flash-busy{0%{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);transform:scale(.985);}35%{transform:scale(1);}100%{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);transform:scale(1);}}
.dshm-row-info{min-width:0;flex:1;}
.dshm-row-title{display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:520;color:var(--dsw-alias-label-primary);}
.dshm-row-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:2px;}
.dshm-row-dur{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;flex:none;}
.dshm-row-tail{display:flex;align-items:center;gap:2px;margin-left:auto;flex:none;}
/* 三十二期：精简曲目单——没点过 ♥ / 👎 的行平时只留歌名与时长，♥ / 👎 悬停、键盘聚焦、正在播放时才浮出；
 * 已喜欢 / 已不喜欢的心常驻（是信息）；「入库」状态键与播放键各自的原有规则不变。 */
.dshm-row:not(:hover):not(:focus-within):not(.dshm-row-current) .dshm-like-btn:not(.dshm-like-btn-on),.dshm-row:not(:hover):not(:focus-within):not(.dshm-row-current) .dshm-dislike-btn:not(.dshm-dislike-btn-on){opacity:0;transition:opacity .15s;}
/* 搜索结果里的歌手行：整行可点，右侧一枚安静 › */
.dshm-row-chev{color:var(--dsw-alias-label-tertiary);opacity:.6;transition:opacity .15s,transform .15s;}
.dshm-row:hover .dshm-row-chev{opacity:1;transform:translateX(2px);}
.dshm-row-play{appearance:none;border:0;background:transparent;padding:0;width:28px;height:28px;border-radius:7px;cursor:pointer;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-secondary);opacity:0;transition:opacity .12s,background .12s;}
.dshm-row:hover .dshm-row-play,.dshm-row:focus-within .dshm-row-play,.dshm-row-play:focus-visible{opacity:1;}
.dshm-row-play:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-row-current .dshm-row-play{opacity:0;}
/* 当前行（父组件传了 onToggle）的行尾按钮常显：在播 ⏸、暂停 ▶，颜色跟歌名一样用品牌色 */
.dshm-row-current .dshm-row-play-cur{opacity:1;color:var(--dsw-alias-brand-text);}
.dshm-row-current .dshm-row-play-cur:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-text);}
/* 「定位」胶囊：当前曲在这一列表里但滚出视野时，贴在列表底部正中（列表的最后一个子元素，sticky bottom） */
.dshm-locate-pill{position:sticky;bottom:12px;z-index:2;display:flex;align-items:center;gap:7px;width:max-content;max-width:min(480px,100%);height:32px;margin:10px auto 0;padding:0 5px 0 12px;border-radius:16px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;cursor:pointer;box-shadow:0 1px 4px var(--dsw-alias-bg-mask-2),0 8px 24px var(--dsw-alias-bg-mask-2);transition:background .12s,transform .12s;}
.dshm-locate-pill:hover{background:var(--dsw-alias-bg-layer-2);}
.dshm-locate-pill:active{transform:scale(.98);}
.dshm-locate-pill:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-locate-title{font-weight:600;}
.dshm-locate-sub{color:var(--dsw-alias-label-tertiary);}
.dshm-locate-go{flex:none;margin-left:4px;padding:3px 9px;border-radius:11px;background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-brand-text);font-size:11.5px;font-weight:600;}
.dshm-ellipsis{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.dshm-cover{flex:none;position:relative;border-radius:8px;overflow:hidden;background:linear-gradient(145deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-3));display:flex;align-items:center;justify-content:center;border:1px solid var(--dsw-alias-border-l1);}
.dshm-cover img{width:100%;height:100%;object-fit:cover;display:block;}
.dshm-cover-fallback{color:var(--dsw-alias-label-tertiary);display:flex;}
.dshm-eq{display:inline-flex;align-items:flex-end;gap:2px;height:12px;flex:none;}
.dshm-eq i{width:3px;border-radius:1.5px;background:var(--dsw-alias-brand-primary);height:30%;}
.dshm-eq-on i{animation:dshm-eq 1s ease-in-out infinite;}
.dshm-eq-on i:nth-child(2){animation-delay:.25s;}
.dshm-eq-on i:nth-child(3){animation-delay:.5s;}
@keyframes dshm-eq{0%,100%{height:25%;}50%{height:100%;}}
@keyframes dshm-pulse{0%,100%{opacity:1;}50%{opacity:.35;}}
.dshm-iconbtn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);width:32px;height:32px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .13s,color .13s,transform .1s;flex:none;padding:0;}
.dshm-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-iconbtn:active:not(:disabled){transform:scale(.92);}
.dshm-iconbtn:disabled{opacity:.4;cursor:default;}
.dshm-iconbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-iconbtn-active{color:var(--dsw-alias-brand-text);}
.dshm-iconbtn-active:hover:not(:disabled){color:var(--dsw-alias-brand-text);}
/* 二十九期：迷你条开关「开着」要看得出来——品牌色底 + 品牌色图标（不只换文字色）；关着时图标本身换成虚线空框 + 斜杠 */
.dshm-minitoggle-on,.dshm-minitoggle-on:hover:not(:disabled){color:var(--dsw-alias-brand-text);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 16%,transparent);}
.dshm-minitoggle-on:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 26%,transparent);}
.dshm-iconbtn-danger:hover:not(:disabled){color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);}
.dshm-spin{animation:dshm-spin 1s linear infinite;}
@keyframes dshm-spin{to{transform:rotate(360deg);}}
.dshm-state{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary);min-height:0;}
.dshm-state-icon{color:var(--dsw-alias-label-tertiary);width:64px;height:64px;border-radius:18px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);display:flex;align-items:center;justify-content:center;margin-bottom:4px;}
.dshm-state-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dshm-empty-ctas{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:12px;}
.dshm-empty-dirs{display:flex;flex-direction:column;gap:4px;align-items:flex-start;text-align:left;max-width:440px;margin:14px auto 0;padding:12px 14px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-empty-dirs-head{line-height:1.5;}
.dshm-empty-dir{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:5px;padding:1px 6px;}
.dshm-chipbtn-off{opacity:.55;}
.dshm-state-body{font-size:12.5px;line-height:1.7;max-width:420px;color:var(--dsw-alias-label-tertiary);}
.dshm-state-error{color:var(--dsw-alias-state-error-primary);}
.dshm-skel{padding:8px 16px;}
.dshm-skel-row{display:flex;gap:12px;align-items:center;padding:8px;}
.dshm-skel-box{border-radius:8px;background:var(--dsw-alias-bg-skeleton);animation:dshm-pulse 1.4s ease-in-out infinite;}
.dshm-now{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;width:100%;max-width:var(--dshm-axis);margin:0 auto;padding:0 var(--dshm-pad);overflow:hidden;}
.dshm-now-glow{position:absolute;inset:-40px;pointer-events:none;z-index:0;opacity:.085;filter:blur(72px) saturate(1.15);transform:scale(1.15);background-position:center;background-size:cover;mask-image:radial-gradient(ellipse 68% 64% at 28% 46%,#000 0%,transparent 74%);}
/* §3.13 封面取色：取到主色 → 正在播放页背景一层低饱和渐变（主色先朝页面底色靠 72%，再压到 22%），迷你条的底纹换成同一份；
   进度 / 音量条的填充 = 主色 60% + 文字色 40%（明暗两种模式下都和轨道拉得开）。对比度的算式在 client-render-smoke §3.13 段：
   染色最浓处主文字 ≥ 7、次文字 ≥ 4.5、辅助文字 ≥ 3。取不到色（黑白封面 / 读不出来）两处都不挂 --dshm-ac，回到主题品牌色。 */
.dshm-now-tint{position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;transition:opacity .6s ease;background:radial-gradient(120% 90% at 22% 18%,color-mix(in srgb,color-mix(in srgb,var(--dshm-ac) 72%,var(--dsw-alias-bg-base)) 22%,transparent) 0%,transparent 68%);}
.dshm-now[data-dshm-ac="on"] .dshm-now-tint{opacity:1;}
.dshm-now[data-dshm-ac="on"] .dshm-slider-fill,.dshm-now[data-dshm-ac="on"] .dshm-slider-thumb{background:color-mix(in srgb,var(--dshm-ac) 60%,var(--dsw-alias-label-primary));}
.dshm-mini[data-dshm-ac="on"]{--dshm-brand:color-mix(in srgb,var(--dshm-ac) 72%,var(--dsw-alias-bg-base));}
.dshm-mini[data-dshm-ac="on"] .dshm-slider-fill,.dshm-mini[data-dshm-ac="on"] .dshm-slider-thumb{background:color-mix(in srgb,var(--dshm-ac) 60%,var(--dsw-alias-label-primary));}
.dshm-now-stage{position:relative;z-index:1;flex:1;min-height:0;display:grid;grid-template-columns:minmax(280px,380px) minmax(0,1fr);gap:clamp(20px,3vw,40px);align-items:stretch;padding:18px 0 8px;}
.dshm-now-side{display:flex;flex-direction:column;gap:14px;min-width:0;align-self:center;position:sticky;top:0;}
.dshm-now-hero{display:flex;flex-direction:column;gap:16px;min-width:0;}
.dshm-now-cover{width:100%;max-width:340px;aspect-ratio:1;height:auto;border-radius:14px;box-shadow:0 14px 38px var(--dsw-alias-bg-mask-2);border:1px solid var(--dsw-alias-border-l1);}
.dshm-now-meta{min-width:0;display:flex;flex-direction:column;gap:10px;}
.dshm-now-title{font-size:22px;font-weight:680;margin:0;line-height:1.28;letter-spacing:-.2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.dshm-now-sub{font-size:13px;color:var(--dsw-alias-label-secondary);margin:0;}
.dshm-source-chip{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;font-size:12px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);padding:3px 9px;border-radius:99px;}
.dshm-seekrow{display:grid;grid-template-columns:40px minmax(40px,1fr) 40px;align-items:center;gap:10px;width:100%;margin-top:2px;}
.dshm-time{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;min-width:0;white-space:nowrap;}
.dshm-time-end{text-align:right;}
.dshm-slider{position:relative;flex:1;height:20px;display:flex;align-items:center;cursor:pointer;touch-action:none;outline:none;min-width:40px;}
.dshm-slider-track{position:relative;width:100%;height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-3);overflow:visible;}
.dshm-slider-fill{position:absolute;left:0;top:0;bottom:0;border-radius:2px;background:var(--dsw-alias-brand-primary);}
.dshm-slider-thumb{position:absolute;top:50%;width:12px;height:12px;border-radius:50%;background:var(--dsw-alias-brand-primary);transform:translate(-50%,-50%) scale(0);transition:transform .12s;box-shadow:0 1px 4px var(--dsw-alias-bg-mask-2);}
.dshm-slider:hover .dshm-slider-thumb,.dshm-slider:focus-visible .dshm-slider-thumb,.dshm-slider-drag .dshm-slider-thumb{transform:translate(-50%,-50%) scale(1);}
.dshm-slider:focus-visible .dshm-slider-track{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary);}
.dshm-slider-disabled{opacity:.4;cursor:default;}
.dshm-transport{display:flex;align-items:center;justify-content:center;gap:6px;margin-top:4px;}
.dshm-transport-gap{width:6px;}
.dshm-playbtn{width:46px;height:46px;border-radius:50%;border:0;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s,transform .12s;box-shadow:0 4px 14px var(--dsw-alias-bg-mask-2);flex:none;padding:0;}
.dshm-playbtn:hover{background:var(--dsw-alias-button-primary-hover);transform:scale(1.05);}
.dshm-playbtn:active{transform:scale(.96);}
.dshm-playbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-volumerow{display:grid;grid-template-columns:40px minmax(40px,1fr) 40px;align-items:center;gap:10px;width:100%;}
.dshm-volume-pct{font-size:12px;color:var(--dsw-alias-label-tertiary);min-width:0;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap;}
.dshm-errorline{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-state-error-primary);font-size:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px 12px;}
/* §3.1 播放出错的一行：文案 + 「文件不在了」时的「重新扫描」小钮（播放栏 / 迷你条 / 唱片抽屉 / 正在播放页共用） */
.dshm-playerror-row{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%;}
.dshm-playerror-row>.dshm-ellipsis{min-width:0;}
/* §3.17 在线歌单：「我喜欢」页里按平台分组的一排歌单 + 点开的歌单详情 */
.dshm-onpl{display:flex;flex-direction:column;gap:6px;min-width:0;margin:6px 0 2px;padding:0 2px;}
.dshm-onpl-head{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);}
.dshm-onpl-row,.dshm-onpl-line{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;}
.dshm-onpl-src{flex:none;color:var(--dsw-alias-label-secondary);}
.dshm-onpl-line.dshm-onpl-bad{color:var(--dsw-alias-state-error-primary);}
.dshm-onpl-chips{display:flex;align-items:center;gap:6px;min-width:0;overflow-x:auto;padding-bottom:2px;scrollbar-width:thin;}
.dshm-onpl-chip{display:inline-flex;align-items:center;gap:6px;flex:none;max-width:240px;min-width:0;padding:3px 10px 3px 3px;border-radius:99px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;cursor:pointer;}
.dshm-onpl-chip:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-onpl-cover{flex:none;width:26px;height:26px;border-radius:50%;object-fit:cover;background:var(--dsw-alias-bg-layer-3);}
.dshm-onpl-count{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dshm-onpl-view{display:flex;flex-direction:column;gap:8px;min-width:0;}
.dshm-onpl-view-head{display:flex;align-items:center;gap:12px;min-width:0;padding:4px 0;}
.dshm-onpl-view-cover{flex:none;width:72px;height:72px;border-radius:12px;object-fit:cover;background:var(--dsw-alias-bg-layer-3);}
.dshm-onpl-view-meta{flex:1;min-width:0;}
.dshm-onpl-view-title{margin:0;font-size:16px;line-height:22px;}
.dshm-onpl-view-sub{margin:2px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-onpl-foot{display:flex;justify-content:center;padding:8px 0 4px;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-errorbtn{flex:none;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;font-size:11px;line-height:16px;border-radius:99px;padding:2px 10px;cursor:pointer;}
.dshm-errorbtn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);}
.dshm-errorbtn:disabled{opacity:.55;cursor:default;}
.dshm-now-main{flex:1;min-height:0;display:flex;flex-direction:column;min-width:0;gap:10px;}
.dshm-now-tabs{display:inline-flex;align-items:center;gap:4px;align-self:flex-start;padding:3px;border-radius:10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);flex:none;}
.dshm-now-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;font-weight:500;padding:5px 12px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:background .15s,color .15s;}
.dshm-now-tab:hover{color:var(--dsw-alias-label-primary);}
.dshm-now-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:0 1px 3px var(--dsw-alias-bg-mask-2);}
.dshm-now-tab .dshm-count{font-size:11px;font-weight:500;}
.dshm-queue{flex:1;min-height:0;display:flex;flex-direction:column;}
.dshm-queue-head{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary);padding:0 8px 8px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:6px;flex:none;}
.dshm-queue-head .dshm-count{font-weight:400;}
.dshm-queue-list{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;}
@container (max-width:760px){
  .dshm-now-stage{grid-template-columns:1fr;gap:14px;}
  .dshm-now-side{position:static;align-self:auto;}
  .dshm-now-cover{max-width:200px;}
  .dshm-now-hero{align-items:center;text-align:center;}
  .dshm-now-meta{align-items:center;width:100%;}
  .dshm-source-chip{align-self:center;}
  .dshm-now-chips{align-self:center;justify-content:center;}
  .dshm-transport{justify-content:center;}
}
.dshm-mini{position:fixed;right:16px;bottom:16px;z-index:1100;width:min(440px,calc(100% - 32px));background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 10px 30px var(--dsw-alias-bg-mask-2);animation:dshm-mini-in .22s ease-out;}
.dshm-mini-fab{position:fixed;right:16px;bottom:16px;z-index:1100;width:48px;height:48px;border-radius:50%;padding:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 10px 30px var(--dsw-alias-bg-mask-2);cursor:grab;touch-action:none;animation:dshm-mini-in .18s ease-out;}
.dshm-mini-fab:hover{box-shadow:0 12px 34px var(--dsw-alias-bg-mask-2);}
.dshm-mini-fab:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-mini-fab-dragging{cursor:grabbing;animation:none;box-shadow:0 16px 40px var(--dsw-alias-bg-mask-2);}
/* 借鉴清单 §3.7：对话输入框里的播放控制——按钮尺寸对齐发送键（清单 :235），中钮直接复用 .dshm-playbar-play */
.dshm-composer{display:flex;align-items:center;gap:6px;flex:none;}
.dshm-composer :is(button,[role="button"]):focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-composer .dshm-iconbtn{width:34px;height:34px;border-radius:50%;}
/* 借鉴清单 §3.7 第 5 步：输入框上方的歌词条（conversation.input.dock）——聊天框正上方的一行：音符 + EQ + 当前句；
   整行是一颗按钮，点进「正在播放」。强调色默认跟主题品牌色，封面取到了颜色（createCoverAccent）就用 --dshm-cl-accent 盖上。 */
.dshm-cl{display:flex;align-items:center;gap:8px;width:100%;min-width:0;margin:0 0 6px;padding:5px 10px;border:0;border-radius:10px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;line-height:18px;text-align:left;cursor:pointer;transition:background .15s ease,color .15s ease;}
.dshm-cl:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-cl:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-cl-note{display:inline-flex;flex:none;color:var(--dshm-cl-accent,var(--dsw-alias-brand-primary));}
.dshm-cl .dshm-eq{height:11px;}
.dshm-cl .dshm-eq i{background:var(--dshm-cl-accent,var(--dsw-alias-brand-primary));opacity:.8;}
.dshm-cl-text{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dshm-cl-line{display:inline-block;animation:dshm-cl-in .32s ease-out both;}
.dshm-cl-line-dim{opacity:.55;}
.dshm-cl-title-sep{opacity:.45;white-space:pre;}
@keyframes dshm-cl-in{from{opacity:0;transform:translateY(5px);}to{opacity:1;transform:none;}}
@media (prefers-reduced-motion:reduce){.dshm-cl{transition:none;}.dshm-cl-line{animation:none;}}
.dshm-mini-fab-badge{position:absolute;right:1px;bottom:1px;width:19px;height:19px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);border:2px solid var(--dsw-alias-bg-layer-1);pointer-events:none;}
.dshm-mini-dragging{box-shadow:0 16px 40px var(--dsw-alias-bg-mask-2);transition:none;animation:none;cursor:grabbing;}
.dshm-mini{touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer;}
@keyframes dshm-mini-in{from{opacity:0;transform:translateY(10px);}to{opacity:1;transform:none;}}
.dshm-mini-inner{display:flex;align-items:center;gap:4px;padding:8px 8px 8px 22px;}
.dshm-mini-main{display:flex;align-items:center;gap:10px;flex:1;min-width:0;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:2px;border-radius:9px;text-align:left;}
.dshm-mini-main:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-mini-main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-mini-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;}
.dshm-mini-title{font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dshm-mini-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-mini-sub-error{color:var(--dsw-alias-state-error-primary);}
.dshm-mini-grip{position:absolute;left:3px;top:10px;width:14px;height:44px;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);cursor:grab;border-radius:6px;touch-action:none;opacity:.6;}
.dshm-mini-grip:hover,.dshm-mini-grip:focus-visible{opacity:1;background:var(--dsw-alias-interactive-bg-hover);outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-mini-grip:active{cursor:grabbing;}
.dshm-mini-artist{display:inline-flex;align-items:center;gap:4px;max-width:100%;border:0;background:transparent;padding:0;margin:0;font:inherit;font-size:12px;line-height:14px;color:var(--dsw-alias-label-tertiary);cursor:pointer;text-align:left;border-radius:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dshm-mini-artist:hover{color:var(--dsw-alias-brand-text);text-decoration:underline;}
.dshm-mini-artist:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-mini-seek{padding:0 12px 0 22px;}
.dshm-mini-seek .dshm-slider{height:20px;}
.dshm-mini-lyrics{display:flex;flex-direction:column;gap:1px;padding:2px 14px 8px 22px;overflow:hidden;}
.dshm-mini-lyrics-empty .dshm-mini-lyric{opacity:.75;}
.dshm-mini-lyric{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.5;transition:opacity .25s ease,color .25s ease;}
.dshm-mini-lyric-on{color:var(--dsw-alias-label-primary);opacity:1;font-weight:600;}
.dshm-mode-cycle{min-width:32px;}
.dshm-chipbtn.dshm-mode-cycle{padding:0 9px;}
.dshm-mini-controls{display:flex;align-items:center;gap:4px;flex:none;}
.dshm-mini-controls .dshm-iconbtn{width:30px;height:30px;}
.dshm-mini-controls .dshm-mini-play{width:32px;height:32px;}
.dshm-mini-like{width:28px;height:28px;margin:0 1px;}
.dshm-mini-like:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-mini-like.dshm-like-btn-on{color:var(--dshm-love);}
.dshm-mini-titlebtn{appearance:none;border:0;background:transparent;padding:0;margin:0;color:inherit;font:inherit;text-align:left;cursor:pointer;max-width:100%;border-radius:4px;}
.dshm-mini-titlebtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
/* ··· 菜单：默认向上展开（贴底停靠不被裁切），拖到视口上半部时自动切为向下 */
.dshm-mini-more{position:relative;display:flex;}
.dshm-mini-menu{position:absolute;right:0;bottom:calc(100% + 8px);top:auto;min-width:208px;padding:5px;border-radius:11px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 12px 32px var(--dsw-alias-bg-mask-2);z-index:1200;display:flex;flex-direction:column;gap:2px;}
.dshm-mini-menu-down{top:calc(100% + 8px);bottom:auto;}
.dshm-mini-menuitem{display:flex;align-items:center;gap:10px;padding:7px 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;text-align:left;cursor:pointer;white-space:nowrap;}
.dshm-mini-menuitem:hover,.dshm-mini-menuitem:focus-visible{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-mini-menuitem .dshm-count{margin-left:auto;padding-left:10px;font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dshm-mini-play{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);border-radius:50%;width:34px;height:34px;}
.dshm-mini-play:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-inverted);}
.dshm-now-actions{display:inline-flex;align-self:center;align-items:center;gap:2px;padding:0;border:0;background:transparent;box-shadow:none;margin:0;}
.dshm-now-like{width:34px;height:34px;border-radius:50%;}
.dshm-now-like:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-now-like.dshm-like-btn-on{background:transparent;}
.dshm-transport>.dshm-now-actions{margin:0 4px 0 12px;}
.dshm-transport>.dshm-now-actions .dshm-now-like{width:30px;height:30px;color:var(--dsw-alias-label-tertiary);}
/* 底部播放栏：曲目封面保持原位，歌词和控件轮流显示。 */
@keyframes dshm-playbar-in{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:none;}}
.dshm-playbar{flex:none;position:relative;z-index:1;height:60px;cursor:pointer;--dshm-playbar-info-width:clamp(114px,18cqi,200px);display:grid;grid-template-columns:var(--dshm-playbar-info-width) auto minmax(0,1fr) auto;grid-template-rows:minmax(0,1fr);align-items:center;gap:0 14px;padding:0 var(--dshm-pad);box-sizing:border-box;border-top:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-bg-base) 84%,transparent);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);animation:dshm-playbar-in .22s ease-out;}
.dshm-playbar-lyric{position:absolute;inset:0 calc(var(--dshm-pad) + var(--dshm-playbar-info-width) + 14px);display:flex;align-items:center;justify-content:center;padding:0;appearance:none;border:0;background:transparent;margin:0;font:inherit;font-size:15px;font-weight:500;letter-spacing:.01em;color:var(--dsw-alias-label-secondary);text-align:center;cursor:pointer;visibility:var(--dshm-playbar-lyric-visibility,visible);}
.dshm-playbar-lyric-on .dshm-playbar-lyric{color:var(--dsw-alias-label-primary);}
.dshm-playbar-lyric:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-3px;border-radius:8px;}
.dshm-playbar-lyric-lines{display:grid;grid-template-columns:minmax(0,1fr) fit-content(48%) minmax(0,1fr);align-items:center;column-gap:10px;width:100%;}
.dshm-playbar-lyric-line{position:relative;display:block;overflow:hidden;min-height:20px;line-height:20px;font-size:12px;font-weight:400;opacity:.6;}
.dshm-playbar-lyric-prev{text-align:end;}
.dshm-playbar-lyric-current{font-size:16px;font-weight:550;opacity:1;}
.dshm-playbar-lyric-next{text-align:start;}
.dshm-playbar-lyric-text{display:block;}
.dshm-playbar-lyric-out{position:absolute;inset:0;opacity:0;}
/* 前奏 / 整首没有同步歌词时的中央位：前奏给倒计时 + 首句预览，没有同步歌词给一枚纯音乐 / 暂无歌词胶囊。
 * 两者都只读本地歌词时间轴与播放位置，不发请求；和前奏无关的空白（还在加载）保持空。 */
.dshm-playbar-intro{display:flex;align-items:center;justify-content:center;gap:10px;min-width:0;max-width:100%;animation:dshm-playbar-intro-in .2s ease-out;}
.dshm-playbar-intro-pill{display:inline-flex;align-items:center;gap:6px;flex:none;height:20px;padding:0 8px;border-radius:999px;
  background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 55%,transparent);font-size:11px;line-height:1;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums;}
.dshm-playbar-intro-eq{display:inline-flex;align-items:flex-end;gap:2px;height:9px;}
.dshm-playbar-intro-eq i{width:2px;height:100%;border-radius:1px;background:var(--dsw-alias-brand-primary);opacity:.55;transform-origin:50% 100%;animation:dshm-playbar-intro-eq 1.1s ease-in-out infinite;}
.dshm-playbar-intro-eq i:nth-child(2){animation-delay:.18s;}
.dshm-playbar-intro-eq i:nth-child(3){animation-delay:.36s;}
.dshm-playbar-intro-pill-paused .dshm-playbar-intro-eq i{animation-play-state:paused;}
.dshm-playbar-intro-line{min-width:0;font-size:15px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-secondary);opacity:.5;}
.dshm-playbar-intro-hint{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;}
@keyframes dshm-playbar-intro-in{from{opacity:0;transform:translateY(2px);}}
@keyframes dshm-playbar-intro-eq{0%,100%{transform:scaleY(.35);}50%{transform:scaleY(1);}}
@keyframes dshm-playbar-lyric-step{0%,25%{transform:translateX(6px);opacity:0;}}
@keyframes dshm-playbar-lyric-exit{from{opacity:1;}70%,to{transform:translateX(-6px);opacity:0;}}
@media (prefers-reduced-motion:no-preference){
  .dshm-playbar-lyric-step .dshm-playbar-lyric-text{animation:dshm-playbar-lyric-step .18s ease-out;}
  .dshm-playbar-lyric-step .dshm-playbar-lyric-out{animation:dshm-playbar-lyric-exit .18s ease-out;}
}
.dshm-playbar-progress{position:absolute;inset:auto 0 0;height:2px;background:var(--dsw-alias-border-l1);pointer-events:none;visibility:var(--dshm-playbar-lyric-visibility,visible);}
.dshm-playbar-progress>span{display:block;height:100%;background:var(--dsw-alias-brand-primary);opacity:.62;}
.dshm-playbar-ui{display:contents;}
.dshm-playbar-ui>*{opacity:var(--dshm-playbar-ui-opacity,0);pointer-events:var(--dshm-playbar-ui-events,none);transition:var(--dshm-playbar-ui-transition,none);}
/* 保留歌词按钮的键盘焦点；控件只在淡入时过渡，退出时立即让出歌词的位置。 */
.dshm-playbar:is(:hover,:has(.dshm-playbar-info :focus-visible,.dshm-playbar-ui :focus-visible,.dshm-slider-drag)):not(:has(.dshm-playbar-lyric:focus-visible)){
  --dshm-playbar-lyric-visibility:hidden;
  --dshm-playbar-ui-opacity:1;
  --dshm-playbar-ui-events:auto;
  --dshm-playbar-ui-transition:opacity .14s ease-out;
}
@media (hover:none){
  .dshm-playbar{--dshm-playbar-lyric-visibility:hidden;--dshm-playbar-ui-opacity:1;--dshm-playbar-ui-events:auto;}
  /* 三十五期：触屏没有 hover——歌曲 tile 封面正中的 ▶ 常显，让人看得出封面是播放键（桌面仍悬停才显，墙面不变） */
  .dshm-song .dshm-song-ico,.dshm-alb-hero-play .dshm-song-ico{opacity:1;transform:scale(1);}
}
@media (prefers-reduced-motion:reduce){.dshm-playbar-ui>*{transition:none;}.dshm-playbar-intro{animation:none;}.dshm-playbar-intro-eq i{animation:none;}}
.dshm-playbar-info{position:relative;grid-area:1/1;display:flex;align-items:center;gap:8px;min-width:0;}
/* 歌名 / 歌手两行常驻（专辑封面旁一直看得见歌手）：整块 32px 在 40px 封面里上下各留 4px，
 * flex 居中的就是这两行；不再靠悬停把歌手淡出来（旧做法是歌手绝对定位、整块上移 8px）。 */
.dshm-playbar-text{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;}
.dshm-playbar-title,.dshm-playbar-artist{appearance:none;border:0;background:transparent;padding:0;margin:0;font:inherit;text-align:left;cursor:pointer;max-width:100%;border-radius:4px;}
.dshm-playbar-title{display:block;font-size:13px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-primary);}
/* §3.16 平台 30s 试听：标题旁的小标，和行尾来源 chip 同一套观感 */
.dshm-playbar-titlerow{display:flex;align-items:center;gap:6px;min-width:0;}
.dshm-playbar-titlerow .dshm-playbar-title{min-width:0;}
.dshm-playbar-badge{flex:none;font-size:10px;line-height:1;border:1px solid var(--dsw-alias-border-l1);border-radius:99px;padding:2px 6px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);}
.dshm-playbar-artist{display:block;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.dshm-playbar-title:hover,.dshm-playbar-artist:hover:not(.dshm-playbar-artist-static){color:var(--dsw-alias-brand-text);text-decoration:underline;}
.dshm-playbar-title:focus-visible,.dshm-playbar-artist:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-playbar-error{color:var(--dsw-alias-state-error-primary);}
.dshm-playbar-controls,.dshm-playbar-side{display:flex;align-items:center;gap:2px;}
.dshm-playbar-controls{grid-area:1/2;}
.dshm-playbar-side{grid-area:1/-2;}
.dshm-playbar-controls .dshm-iconbtn,.dshm-playbar-side .dshm-iconbtn{width:32px;height:32px;}
.dshm-playbar-play{width:34px;height:34px;border-radius:50%;border:0;padding:0;flex:none;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);box-shadow:0 2px 8px var(--dsw-alias-bg-mask-2);transition:background .15s ease,color .15s ease;}
.dshm-playbar-play:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover);color:var(--dsw-alias-label-primary-inverted);}
.dshm-playbar-play:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-playbar-seek{grid-area:1/3;display:flex;align-items:center;gap:10px;min-width:0;}
.dshm-playbar-seek .dshm-slider{height:24px;}
.dshm-playbar-like{width:32px;height:32px;}
.dshm-playbar-mode{min-width:32px;}
@container (max-width:760px){
  .dshm-playbar{column-gap:10px;}
  .dshm-playbar-lyric{inset-inline:calc(var(--dshm-pad) + var(--dshm-playbar-info-width) + 10px);}
  .dshm-playbar .dshm-time{display:none;}
}
@container (max-width:560px){
  .dshm-playbar{height:84px;grid-template-columns:minmax(0,1fr) auto auto;grid-template-rows:minmax(0,1fr) 24px;padding-block:4px;}
  /* 窄条：封面旁照样常驻歌名 / 歌手，歌词挂到第二行（整条宽），悬停时让位给进度条 */
  .dshm-playbar-lyric{inset:auto var(--dshm-pad) 2px;height:22px;}
  .dshm-playbar-lyric-lines{grid-template-columns:minmax(0,1fr) fit-content(62%) minmax(0,1fr);column-gap:8px;}
  .dshm-playbar-seek{grid-area:2/1/3/-1;}
}
@container (max-width:380px){
  .dshm-playbar{column-gap:6px;}
  .dshm-playbar-controls .dshm-iconbtn,.dshm-playbar-side .dshm-iconbtn{width:28px;}
  .dshm-playbar-mode{min-width:28px;}
}
.dshm-transport>.dshm-now-actions .dshm-now-like:hover{color:var(--dsw-alias-label-primary);}
.dshm-transport>.dshm-now-actions .dshm-now-like.dshm-like-btn-on{color:var(--dshm-love);}
.dshm-reco{max-width:560px;margin:0 auto;}
.dshm-reco-tags{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:6px;}
.dshm-reco-tag{font-size:12px;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);border-radius:99px;padding:4px 10px;}
.dshm-reco-page{flex:1;min-height:0;overflow-y:auto;padding:12px var(--dshm-pad) 20px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;width:100%;max-width:var(--dshm-axis);margin:0 auto;}
.dshm-reco-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin-top:14px;}
.dshm-reco-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;transition:border-color .15s,box-shadow .15s;}
.dshm-reco-card:hover{border-color:var(--dsw-alias-border-l3);box-shadow:0 2px 10px var(--dsw-alias-bg-mask-2);}
.dshm-reco-card-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.dshm-cat-chip{font-size:12px;padding:2px 9px;border-radius:99px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}
.dshm-cat-explore{color:var(--dsw-alias-brand-text);border-color:var(--dsw-alias-brand-primary);}
.dshm-axis-chip{font-size:12px;padding:2px 9px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary);}
.dshm-reco-title{font-size:13.5px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dshm-reco-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-reco-reason{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.dshm-reco-foot{margin-top:auto;display:flex;align-items:center;gap:8px;padding-top:4px;}
.dshm-dl{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:6px;}
.dshm-dl-row{display:flex;align-items:center;gap:8px;font-size:12.5px;min-width:0;padding:4px 6px;border-radius:8px;}
.dshm-dl-row-play{width:100%;border:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .14s ease;}
.dshm-dl-row-play:hover{background:var(--dsw-alias-bg-layer-2);}
.dshm-dl-row-play:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-dl-playico{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:999px;color:var(--dsw-alias-brand-primary);flex:none;opacity:.8;transition:opacity .14s ease,background .14s ease;}
.dshm-dl-row-play:hover .dshm-dl-playico{opacity:1;background:var(--dsw-alias-bg-layer-3);}
.dshm-dl-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary);flex:none;}
.dshm-dl-ok{background:var(--dsw-alias-state-success-primary);}
.dshm-dl-fail{background:var(--dsw-alias-state-error-primary);}
.dshm-dl-status{font-size:12px;color:var(--dsw-alias-label-tertiary);flex:none;}
.dshm-dl-bar{height:3px;border-radius:2px;background:var(--dsw-alias-bg-layer-3);overflow:hidden;margin:2px 0 4px;}
.dshm-dl-bar>div{height:100%;background:var(--dsw-alias-brand-primary);transition:width .4s ease;}
.dshm-dl-float{position:fixed;right:16px;bottom:16px;z-index:1100;width:min(340px,calc(100% - 32px));background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 10px 30px var(--dsw-alias-bg-mask-2);padding:10px 12px;display:flex;flex-direction:column;gap:8px;animation:dshm-mini-in .22s ease-out;}
.dshm-dl-head{display:flex;align-items:center;gap:8px;min-width:0;}
.dshm-dl-title{font-size:13px;font-weight:600;}
.dshm-dl-list{display:flex;flex-direction:column;gap:4px;max-height:min(40vh,320px);overflow:auto;padding-right:2px;}
.dshm-dl-wait{background:var(--dsw-alias-brand-primary);opacity:.45;}
.dshm-dl-note{font-size:12px;color:var(--dsw-alias-label-tertiary);max-width:40%;flex:none;}
.dshm-dl-foot{display:flex;align-items:center;gap:8px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;}
.dshm-dl-sum{font-size:12px;flex:1;min-width:0;}
.dshm-dl-sum-ok{color:var(--dsw-alias-state-success-primary);}
.dshm-dl-sum-warn{color:var(--dsw-alias-state-warn-primary);}
.dshm-dl-pill{position:fixed;right:16px;bottom:16px;z-index:1100;display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:999px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 6px 20px var(--dsw-alias-bg-mask-2);font-size:12.5px;color:var(--dsw-alias-label-primary);cursor:pointer;max-width:calc(100% - 32px);}
.dshm-dl-pill:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-dl-pill-bar{width:56px;height:3px;border-radius:2px;background:var(--dsw-alias-bg-layer-3);overflow:hidden;flex:none;}
.dshm-dl-pill-bar>span{display:block;height:100%;background:var(--dsw-alias-brand-primary);transition:width .4s ease;}
.dshm-dl-ingest{display:flex;flex-direction:column;gap:4px;padding:6px 6px 5px;border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-2);}
.dshm-dl-ingest-head{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;}
.dshm-dl-ingest-title{font-size:12.5px;font-weight:600;flex:none;}
.dshm-dl-ingest-sum{font-size:12px;color:var(--dsw-alias-label-tertiary);flex:1;min-width:0;}
.dshm-dl-ingest .dshm-chipbtn{flex:none;padding:2px 8px;font-size:12px;}
.dshm-sync{margin:12px 0 0;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px 16px;display:flex;flex-direction:column;gap:10px;}
.dshm-sync-chips{display:flex;gap:8px;flex-wrap:wrap;}
.dshm-sync-chip{font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:99px;padding:4px 12px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);}
.dshm-sync-detail{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.7;}
.dshm-sync-chip-ok{color:var(--dsw-alias-state-success-primary);border-color:currentColor;}
.dshm-sync-chip-warn{color:var(--dsw-alias-state-warn-primary);border-color:currentColor;}
/* 九期：同步结果里「已取消喜欢未加回」是入口按钮——重置按钮样式，hover 给可点的反馈 */
.dshm-sync-chip-btn{display:inline-flex;align-items:center;gap:4px;cursor:pointer;font:inherit;background:transparent;}
.dshm-sync-chip-btn:hover,.dshm-sync-chip-btn:focus-visible{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-imp-result{display:flex;flex-direction:column;gap:8px;}
.dshm-state-actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;}
.dshm-chipbtn-plain{background:transparent;}
.dshm-src-chips{display:inline-flex;gap:4px;margin-left:6px;vertical-align:middle;}
.dshm-src-chip{font-size:11px;line-height:1;border:1px solid var(--dsw-alias-border-l1);border-radius:99px;padding:2px 6px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);}
.dshm-src-netease{color:var(--dsw-alias-state-error-primary);}
.dshm-src-qq{color:var(--dsw-alias-label-secondary);}
.dshm-imp-account{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 12px;}
.dshm-imp-nick{font-weight:600;}
.dshm-imp-time{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-imp-qr{display:flex;gap:16px;align-items:flex-start;}
.dshm-imp-qr-box{flex:none;width:196px;height:196px;border-radius:10px;overflow:hidden;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);}
.dshm-imp-qr-fallback{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-tertiary);text-align:center;padding:12px;}
.dshm-imp-qr-side{flex:1;display:flex;flex-direction:column;gap:10px;min-width:0;}
.dshm-imp-qr-stacked{flex-direction:column;align-items:center;}
.dshm-imp-qr-stacked .dshm-imp-qr-side{width:100%;}
.dshm-imp-step{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dshm-imp-hint{font-size:12px;line-height:1.7;color:var(--dsw-alias-label-tertiary);}
.dshm-imp-warn{color:var(--dsw-alias-state-warn-primary);}
.dshm-imp-hint-path{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;word-break:break-all;color:var(--dsw-alias-label-secondary);}
.dshm-imp-hint-warn{color:var(--dsw-alias-state-warn-primary);}
.dshm-imp-ok{color:var(--dsw-alias-state-success-primary);}
.dshm-imp-cookie{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:9px 11px;box-sizing:border-box;width:100%;outline:none;}
.dshm-imp-actions{display:flex;gap:8px;flex-wrap:wrap;}
.dshm-qr{display:block;}
/* 主机直接下发 PNG 的二维码（汽水 passport 是 512×512、自带 logo、四周没有静区）：盒子 196px 固定、overflow:hidden，
   img 不限尺寸就只露出中间 38% 的裁片，手机扫不出来。白底包一层 + 16px 静区，img 以 max-width/max-height 收进 164px，小图不放大。 */
.dshm-qr-img-wrap{width:100%;height:100%;background:#fff;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;border-radius:10px;}
.dshm-qr-img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;}
.dshm-sync-bare{margin:0;padding:10px 0 0;border-top:1px dashed var(--dsw-alias-border-l1);border-radius:0;background:transparent;border-left:0;border-right:0;border-bottom:0;}
/* 三十一期：平台从「一行一个的手风琴」改成「一排卡片 + 下方正文」。卡片 = 平台 logo（已点亮用品牌色，没点亮灰色）
 * + 名称 + 状态；点亮的卡右上角有绿勾。展开的正文接在网格下面，卡片位置不会跳。品牌色只在 .dshm-prv-lit 下生效 */
.dshm-prv-wrap{display:flex;flex-direction:column;gap:10px;min-width:0;}
.dshm-prvs{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:10px;}
.dshm-prv{position:relative;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;overflow:hidden;transition:border-color .15s ease,box-shadow .15s ease;}
.dshm-prv:hover{border-color:var(--dsw-alias-border-l2);}
.dshm-prv-open,.dshm-prv-open:hover{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary) inset;}
.dshm-prv-head{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;height:100%;box-sizing:border-box;min-height:112px;padding:18px 8px 12px;background:transparent;border:0;color:var(--dsw-alias-label-primary);text-align:center;cursor:pointer;font:inherit;min-width:0;}
.dshm-prv-head:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-prv-head:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-prv-icon{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;flex:none;color:var(--dsw-alias-label-tertiary);opacity:.78;transition:color .2s ease,opacity .2s ease;}
.dshm-prv-lit .dshm-prv-icon{color:var(--dshm-prv-brand,var(--dsw-alias-label-primary));opacity:1;}
.dshm-prv-netease{--dshm-prv-brand:#d43c33;}
.dshm-prv-qq{--dshm-prv-brand:#fdc600;}
.dshm-prv-qishui{--dshm-prv-brand:#1cc6d6;}
.dshm-prv-spotify{--dshm-prv-brand:#1db954;}
.dshm-prv-apple{--dshm-prv-brand:var(--dsw-alias-label-primary);}
.dshm-apple{display:flex;flex-direction:column;gap:10px;}
.dshm-apple-methods{display:flex;gap:6px;flex-wrap:wrap;}
.dshm-apple-method{font:inherit;font-size:12px;line-height:1;padding:6px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background .15s,color .15s,border-color .15s;}
.dshm-apple-method:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-apple-method-on{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}
.dshm-apple-bookmark{cursor:grab;text-decoration:none;user-select:none;}
.dshm-apple-bookmark:active{cursor:grabbing;}
.dshm-apple-progress{height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);overflow:hidden;margin:6px 0 4px;}
.dshm-apple-progress-bar{height:100%;background:var(--dsw-alias-brand-primary);transition:width .4s ease;}
.dshm-apple-progress-indet{width:30%;animation:dshm-apple-slide 1.2s ease-in-out infinite alternate;}
@keyframes dshm-apple-slide{from{transform:translateX(0)}to{transform:translateX(230%)}}
@media (prefers-reduced-motion: reduce){.dshm-apple-progress-indet{animation:none;width:100%;opacity:.5}}
.dshm-apple-spacer{flex:1;}
.dshm-apple-file{display:none;}
.dshm-apple-pls{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:260px;overflow:auto;}
.dshm-apple-pl{display:flex;align-items:center;gap:8px;font-size:12px;padding:6px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);}
.dshm-apple-pl-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);}
.dshm-apple-pl-count{color:var(--dsw-alias-label-tertiary);white-space:nowrap;}
.dshm-prv-text{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0;max-width:100%;}
.dshm-prv-name{font-size:12.5px;font-weight:600;line-height:17px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dshm-prv-state{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;line-height:15px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;max-width:100%;}
.dshm-prv-state-ok{color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 55%,var(--dsw-alias-label-primary));}
.dshm-prv-state-busy{color:var(--dsw-alias-brand-primary);}
.dshm-prv-badge{position:absolute;top:8px;right:8px;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-label-primary-inverted);pointer-events:none;}
.dshm-prv-badge-busy{background:transparent;color:var(--dsw-alias-brand-primary);}
.dshm-prv-body{min-width:0;padding:14px 16px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);}
.dshm-prv-body p{margin:0;}
.dshm-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;}
.dshm-step{display:grid;grid-template-columns:24px 1fr;gap:10px;padding:10px 0;position:relative;}
.dshm-step:not(:last-child)::before{content:'';position:absolute;left:11px;top:36px;bottom:-2px;width:2px;border-radius:1px;background:var(--dsw-alias-border-l1);}
.dshm-step-n{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);border:1.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);}
.dshm-step-done .dshm-step-n{color:var(--dsw-alias-state-success-primary);border-color:currentColor;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent);}
.dshm-step-active .dshm-step-n{color:var(--dsw-alias-brand-primary);border-color:currentColor;}
.dshm-step-miss .dshm-step-n{color:var(--dsw-alias-state-error-primary);border-color:currentColor;}
.dshm-step-todo{opacity:.55;}
.dshm-step-done .dshm-step-title{color:var(--dsw-alias-label-secondary);}
.dshm-step-body{display:flex;flex-direction:column;gap:8px;min-width:0;padding-top:2px;}
.dshm-step-title{font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary);}
.dshm-step-content{display:flex;flex-direction:column;gap:8px;min-width:0;}
.dshm-step-content>.dshm-chipbtn,.dshm-step-content>.dshm-linkbtn{align-self:flex-start;}
.dshm-step-content>.dshm-imp-cookie{align-self:stretch;}
.dshm-step-content p{margin:0;}
.dshm-imp-summary{display:flex;align-items:flex-start;gap:6px;font-size:13px;font-weight:600;line-height:1.5;color:var(--dsw-alias-state-success-primary);}
.dshm-imp-summary svg{flex:none;margin-top:3px;}
.dshm-imp-ava{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;flex:none;font-size:12.5px;font-weight:700;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);}
.dshm-imp-nick{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dshm-linkbtn{display:inline-flex;align-items:center;gap:4px;padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12.5px;cursor:pointer;align-self:flex-start;}
.dshm-linkbtn:hover{text-decoration:underline;}
.dshm-linkbtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-imp-hint-more{font-size:12px;padding-top:8px;border-top:1px dashed var(--dsw-alias-border-l1);}
.dshm-imp-cookie:focus-visible{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);}
.dshm-row-add-ready{width:32px;height:32px;padding:0;border-radius:999px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);}
.dshm-row-add-ready:hover{filter:brightness(1.08);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);}
.dshm-row-add-slot{width:32px;height:32px;flex:none;}
.dshm-row-add-none{opacity:.6;border:1px dashed var(--dsw-alias-border-l3);}
/* 十九期：行尾「入库」的动态态——进行中（核实转圈 / 排队 / 下载进度环）不禁用成淡灰、保持可见；排队位次角标；有候选待选 = 虚线 + 角点；
   失败 / 时长不符 = 红 / 黄描边，悬停看原因、点了重试 */
.dshm-row-add{position:relative;}
.dshm-iconbtn.dshm-row-add-busy,.dshm-iconbtn.dshm-row-add-busy:disabled{opacity:.92;cursor:progress;color:var(--dsw-alias-label-primary);}
.dshm-row-add-pos{position:absolute;top:-5px;right:-5px;min-width:15px;height:15px;line-height:15px;padding:0 4px;border-radius:8px;font-size:9px;font-weight:600;text-align:center;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);pointer-events:none;}
.dshm-row-add-cands{border:1px dashed var(--dsw-alias-border-l3);}
.dshm-row-add-cands::after{content:'';position:absolute;top:3px;right:3px;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);}
.dshm-iconbtn.dshm-row-add-fail{color:var(--dsw-alias-state-error-primary);border:1px solid var(--dsw-alias-state-error-primary);}
.dshm-iconbtn.dshm-row-add-warn{color:var(--dsw-alias-state-warn-primary);border:1px solid var(--dsw-alias-state-warn-primary);}
.dshm-missing-chip{font-size:12px;color:var(--dsw-alias-state-warn-primary);border:1px solid currentColor;border-radius:99px;padding:2px 9px;white-space:nowrap;}
.dshm-settings{position:relative;height:100%;overflow:auto;background:transparent;color:var(--dsw-alias-label-primary);font-size:13px;animation:dshm-fade-in .28s ease-out;}
.dshm-settings-inner{max-width:760px;margin:0 auto;padding:28px 24px 150px;width:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:20px;}
.dshm-settings-narrow{max-width:540px;}
.dshm-set-hero{margin:4px 0 4px;text-align:left;}
.dshm-logo{display:block;object-fit:contain;user-select:none;margin:0;}
.dshm-panel-icon{display:flex;align-items:center;justify-content:center;border-radius:6px;flex:none;}
.dshm-panel-icon-on{background:var(--dsw-alias-interactive-bg-active);}
.dshm-title-logo{display:flex;align-items:center;flex:none;margin-right:-4px;}
.dshm-mini-fab-logo{width:48px;height:48px;display:flex;align-items:center;justify-content:center;}
/* 背景层：铺满容器但不接事件；内容抬到 z-index:1（panel 是 flex，子项静态也吃 z-index） */
.dshm-bg{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;border-radius:inherit;}
.dshm-panel > .dshm-header,.dshm-panel > .dshm-body,.dshm-panel > .dshm-playbar{z-index:1;}
/* 设置页也在 .dshm-panel 里（和主面板共用 BgLayer）：settings 自身 height:100%+overflow:auto 改走 flex 填满，并抬到背景之上 */
.dshm-panel > .dshm-settings{flex:1 1 0;min-height:0;height:auto;z-index:1;}
.dshm-mini-inner,.dshm-mini-seek,.dshm-mini-lyrics{position:relative;z-index:1;}
/* ··· 菜单向上/向下都能盖住进度条和歌词：菜单的 z-index:1200 被关在 .dshm-mini-inner 的层叠上下文里，
 * 而 .dshm-mini-seek / .dshm-mini-lyrics 是同一层级、DOM 更靠后的兄弟（同为 z-index:1 → 后者画在上面）。
 * 条在屏幕上半部时菜单向下展开，正好压在歌词上，于是歌词透出来、菜单项也点不到。
 * 把 .dshm-mini-inner 抬到兄弟之上即可（子元素 1200 在本上下文内仍高于兄弟层的 1）。 */
.dshm-mini-inner{z-index:3;}
.dshm-mini-fab > :not(.dshm-bg){z-index:1;}
.dshm-panel,.dshm-mini,.dshm-mini-fab,.dshm-bg-tile,.dshm-bg-tilebtn{--dshm-brand:#1a5bf6;}
.dshm-bg[data-dshm-bg="logo"]{background:radial-gradient(120% 95% at 88% 104%,color-mix(in srgb,var(--dshm-brand) 26%,transparent) 0%,color-mix(in srgb,var(--dshm-brand) 12%,transparent) 52%,color-mix(in srgb,var(--dshm-brand) 8%,transparent) 100%);}
.dshm-bg-logo{position:absolute;opacity:.18;user-select:none;}
.dshm-bg[data-dshm-bg-kind="panel"] .dshm-bg-logo{right:-24px;bottom:-28px;width:clamp(200px,40cqw,460px);height:auto;}
.dshm-bg[data-dshm-bg-kind="mini"] .dshm-bg-logo{right:6px;bottom:-9px;height:56px;width:auto;}
.dshm-bg[data-dshm-bg-kind="tile"] .dshm-bg-logo{right:-5px;bottom:-6px;width:36px;height:auto;opacity:.4;}
/* 三套非 logo 预设全部重做：色彩浓度从 6–20% 提到 40–60%，色块位置从「藏在角外」改成铺进画面，
   暗色（宿主 body[data-ds-dark-theme]）单独再提一档，不然深底会把颜色吸掉。 */
/* 晨雾：三团横向雾带（左上青 / 右中薄荷 / 底部晨曦橘），横向拉长互相叠透 */
.dshm-bg[data-dshm-bg="mist"]{background-image:radial-gradient(110% 55% at 8% -8%,color-mix(in srgb,#4fb6b0 44%,transparent),transparent 70%),radial-gradient(120% 60% at 96% 38%,color-mix(in srgb,#8fd0c9 48%,transparent),transparent 68%),radial-gradient(130% 55% at 40% 108%,color-mix(in srgb,#f3b98f 42%,transparent),transparent 70%);}
[data-ds-dark-theme] .dshm-bg[data-dshm-bg="mist"]{background-image:radial-gradient(110% 55% at 8% -8%,color-mix(in srgb,#4fb6b0 56%,transparent),transparent 72%),radial-gradient(120% 60% at 96% 38%,color-mix(in srgb,#8fd0c9 40%,transparent),transparent 70%),radial-gradient(130% 55% at 40% 108%,color-mix(in srgb,#f3b98f 46%,transparent),transparent 72%);}
/* 暖沙：右下亮沙丘 + 左下暗沙丘 + 顶部一线天光 */
.dshm-bg[data-dshm-bg="dune"]{background-image:radial-gradient(95% 80% at 100% 112%,color-mix(in srgb,#e9a962 60%,transparent),transparent 70%),radial-gradient(90% 70% at -8% 110%,color-mix(in srgb,#c6783f 46%,transparent),transparent 68%),radial-gradient(120% 36% at 50% -12%,color-mix(in srgb,#9db3cf 30%,transparent),transparent 72%),linear-gradient(180deg,transparent 42%,color-mix(in srgb,#e9a962 22%,transparent) 100%);}
[data-ds-dark-theme] .dshm-bg[data-dshm-bg="dune"]{background-image:radial-gradient(95% 80% at 100% 112%,color-mix(in srgb,#e9a962 50%,transparent),transparent 72%),radial-gradient(90% 70% at -8% 110%,color-mix(in srgb,#c6783f 42%,transparent),transparent 70%),radial-gradient(120% 30% at 50% -12%,color-mix(in srgb,#9db3cf 32%,transparent),transparent 74%),linear-gradient(180deg,transparent 42%,color-mix(in srgb,#e9a962 18%,transparent) 100%);}
/* 唱片：右下角为轴心的密纹（12px 一道）+ 每 52px 一道分隔纹 + 紫色标签芯 */
.dshm-bg[data-dshm-bg="vinyl"]{background-image:radial-gradient(45% 32% at 94% 112%,color-mix(in srgb,#8b5cf6 46%,transparent) 0%,color-mix(in srgb,#8b5cf6 16%,transparent) 55%,transparent 100%),repeating-radial-gradient(circle at 94% 112%,transparent 0 51px,color-mix(in srgb,var(--dsw-alias-label-primary) 14%,transparent) 51px 52px),repeating-radial-gradient(circle at 94% 112%,color-mix(in srgb,var(--dsw-alias-label-primary) 17%,transparent) 0 1px,transparent 1px 12px);}
[data-ds-dark-theme] .dshm-bg[data-dshm-bg="vinyl"]{background-image:radial-gradient(45% 32% at 94% 112%,color-mix(in srgb,#a78bfa 48%,transparent) 0%,color-mix(in srgb,#a78bfa 16%,transparent) 55%,transparent 100%),repeating-radial-gradient(circle at 94% 112%,transparent 0 51px,color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent) 51px 52px),repeating-radial-gradient(circle at 94% 112%,color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent) 0 1px,transparent 1px 12px);}
.dshm-bg-tiles{display:flex;gap:10px;flex-wrap:wrap;}
.dshm-bg-tilebtn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:8px 8px 7px;display:flex;flex-direction:column;align-items:center;gap:6px;cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px;}
.dshm-bg-tilebtn[aria-checked="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary);}
.dshm-bg-tilecheck{display:none;position:absolute;top:5px;right:5px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-inverted);align-items:center;justify-content:center;pointer-events:none;}
.dshm-bg-tilebtn[aria-checked="true"] .dshm-bg-tilecheck{display:inline-flex;}
.dshm-bg-tile{position:relative;width:76px;height:46px;border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);}
.dshm-set-first-note{margin:4px 0 0;font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-tertiary);text-align:left;}
.dshm-set-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid var(--dsw-alias-border-l1);}
.dshm-set-sections{display:flex;flex-direction:column;gap:28px;}
.dshm-set-section{display:flex;flex-direction:column;gap:12px;scroll-margin-top:12px;}
.dshm-set-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;color:var(--dsw-alias-label-primary);}
.dshm-set-head .dshm-wstep-title{margin:0;font-size:15px;}
.dshm-set-head .dshm-wstep-sub{flex-basis:100%;margin:0;max-width:none;line-height:1.55;}
.dshm-set-label{margin:0;font-size:13px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.dshm-set-body{min-width:0;}
.dshm-settings-first .dshm-set-body{display:contents;}
.dshm-set-back{appearance:none;border:0;margin:0 0 0 -14px;padding:0;width:28px;height:28px;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s,color .15s;}
.dshm-set-back:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-set-back:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
/* ── 老用户设置页：两列扁平清单。左列只放标签，右列放控件；分组靠对齐和发丝线，不再靠 1.07:1 的卡片。 ── */
.dshm-settings-returning .dshm-settings-inner{padding:0 24px 40px;gap:0;}
.dshm-settings-returning .dshm-set-top{position:sticky;top:0;z-index:2;gap:10px;margin:0 -24px;padding:16px 24px 14px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 84%,transparent);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);}
.dshm-settings-returning .dshm-set-title{margin:0;font-size:20px;font-weight:650;letter-spacing:-.2px;line-height:1.25;}
.dshm-settings-returning .dshm-set-saved,.dshm-settings-returning .dshm-set-top .dshm-whint{margin:0 0 0 auto;}
.dshm-settings-returning .dshm-set-sections{gap:0;}
.dshm-settings-returning .dshm-set-section{display:grid;grid-template-columns:132px minmax(0,1fr);column-gap:24px;padding:22px 0;border-bottom:1px solid var(--dsw-alias-border-l1);scroll-margin-top:64px;}
.dshm-settings-returning .dshm-set-section:last-child{border-bottom:0;padding-bottom:8px;}
.dshm-settings-returning .dshm-set-label{grid-column:1;padding-top:2px;}
.dshm-settings-returning .dshm-set-body{grid-column:2;display:flex;flex-direction:column;gap:12px;}
/* §3.14 有新版本了：顶栏之下一行（只在真有更新时出）；「关于」一节给当前版本、自动检查的开关和「现在检查」 */
.dshm-set-update{display:flex;flex-direction:column;gap:6px;margin:12px 0 0;}
.dshm-set-update-new{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;border-radius:10px;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,var(--dsw-alias-bg-layer-1));}
.dshm-set-update-new>svg{flex:none;color:var(--dsw-alias-brand-primary);}
.dshm-set-update-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 260px;}
.dshm-set-update-text strong{font-size:13.5px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-primary);}
.dshm-set-update-text span{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.dshm-set-update-note{font-size:12.5px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.dshm-set-update-copy{flex:none;appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 12px;font-size:12.5px;cursor:pointer;}
.dshm-set-update-copy:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-set-update-copy:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-set-about-version{margin:0;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
/* 九期：名单入口（取消喜欢名单 / 不喜欢名单）——跟随区块正文之后，弱化但可点 */
.dshm-set-listlink{color:var(--dsw-alias-label-secondary);}
.dshm-set-listlink:hover,.dshm-set-listlink:focus-visible{color:var(--dsw-alias-brand-primary);}
.dshm-listmodal{width:min(480px,92vw);}
.dshm-listmodal .dshm-modal-body{margin:0;}
.dshm-listmodal .dshm-picker-list{margin:12px 0 14px;}
.dshm-removed-actions{display:flex;gap:6px;flex:none;}
.dshm-removed-actions .dshm-chipbtn{height:26px;padding:0 10px;font-size:12px;}
.dshm-mini-menuitem-on{color:var(--dsw-alias-brand-primary);}
/* §3.3 睡眠定时器：··· 菜单里的一组（小标题 + 剩余时间）；没设定时「取消」是灰的 */
.dshm-mini-menugroup{display:flex;flex-direction:column;gap:2px;padding-top:5px;margin-top:3px;border-top:1px solid var(--dsw-alias-border-l1);}
.dshm-mini-menulabel{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:3px 10px 4px;font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dshm-mini-menuitem:disabled{opacity:.5;cursor:default;}
.dshm-mini-menuitem:disabled:hover{background:transparent;}
.dshm-settings-returning .dshm-set-body .dshm-wgroup,.dshm-settings-returning .dshm-set-body .dshm-whint{margin:0;}
.dshm-settings-returning .dshm-set-body .dshm-wpath{margin-top:0;}
.dshm-settings-returning .dshm-bg-tiles{gap:12px;}
.dshm-settings-returning .dshm-bg-tile{width:96px;height:58px;}
.dshm-settings-returning .dshm-bg[data-dshm-bg-kind="tile"] .dshm-bg-logo{width:44px;}
@media (max-width:560px){.dshm-settings-returning .dshm-set-section{grid-template-columns:1fr;row-gap:10px;padding:18px 0;}.dshm-settings-returning .dshm-set-label,.dshm-settings-returning .dshm-set-body{grid-column:1;}}
.dshm-imp-logged{display:flex;flex-direction:column;gap:10px;min-width:0;}
.dshm-imp-account{max-width:100%;}
.dshm-set-foot{position:sticky;bottom:0;z-index:2;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:4px -24px -150px;padding:14px 24px 28px;background:var(--dsw-alias-bg-base);border-top:1px solid var(--dsw-alias-border-l1);}
.dshm-set-foot-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-left:auto;}
.dshm-set-saved{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 55%,var(--dsw-alias-label-primary));}
@media (max-width:520px){.dshm-imp-qr{flex-direction:column;align-items:center;}.dshm-prvs{grid-template-columns:repeat(3,minmax(0,1fr));}.dshm-settings-inner{padding:20px 16px 88px;}.dshm-set-foot{margin:4px -16px -88px;padding:10px 16px 18px;}}
.dshm-hrow{display:flex;align-items:center;gap:10px;padding:6px 10px;border-radius:10px;}
.dshm-hrow-play{appearance:none;border:0;background:transparent;padding:0;margin:0;cursor:pointer;flex:none;border-radius:8px;display:inline-flex;}
.dshm-hrow-play:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-hrow-click{cursor:pointer;outline:none;}
.dshm-hrow-click:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-hrow-click:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-row-sub-btn{appearance:none;background:none;border:0;padding:0;margin:0;cursor:pointer;text-align:left;font-family:inherit;font-size:12px;color:var(--dsw-alias-label-tertiary);max-width:100%;overflow:hidden;display:inline-flex;align-items:center;gap:4px;vertical-align:middle;border-radius:3px;}
.dshm-row-sub-btn:hover{color:var(--dsw-alias-brand-text);text-decoration:underline;text-underline-offset:3px;}
.dshm-row-sub-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-hrow:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-hrow-meta{display:grid;grid-template-columns:auto 30px 38px 56px;align-items:center;justify-content:end;column-gap:10px;flex:none;}
.dshm-hbar{display:inline-block;width:30px;height:4px;border-radius:2px;background:var(--dsw-alias-bg-layer-3);overflow:hidden;flex:none;}
.dshm-hbar>div{height:100%;border-radius:2px;background:var(--dsw-alias-label-secondary);}
.dshm-hbar-mid>div{background:var(--dsw-alias-state-warn-primary);}
.dshm-hbar-low>div{background:var(--dsw-alias-label-tertiary);}
.dshm-hskip{font-size:11px;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2);border-radius:99px;padding:1px 7px;line-height:1.4;white-space:nowrap;}
.dshm-hskip-off{visibility:hidden;}
.dshm-htime{font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;}
.dshm-hlist{margin-top:22px;padding:0 0 24px;}
.dshm-hlist .dshm-queue-head{padding:0 10px 10px;margin-bottom:4px;}
.dshm-hlist .dshm-queue-head .dshm-col-play{margin-left:auto;}
.dshm-explore-chip{flex:none;font-size:12px;font-weight:600;padding:1px 6px;border-radius:99px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);}
.dshm-explore-note{display:flex;align-items:flex-start;gap:7px;margin:10px 0 0;padding:8px 11px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;}
/* 三十二期：推荐页从「三栏列表」改为「主打横幅 + 封面墙」——页面整体滚动（.dshm-reco-page），各区纵向排布（.dshm-flow），
 * 每区 = 区头（沿用 .dshm-col-title / -count / -actions 的字号与间距）+ 刷新横幅 + 墙（.dshm-wall）+ 收口说明（.dshm-col-end）。
 * 墙的 tile 见 SongTile：封面即按钮，♥ / 👎 悬停浮在封面右上，正在播放 = 品牌色环 + 均衡器。 */
.dshm-flow{flex:none;display:flex;flex-direction:column;gap:22px;padding-bottom:24px;}
.dshm-sec{display:flex;flex-direction:column;}
.dshm-sec-head{display:flex;align-items:center;gap:8px;padding:0 2px 10px;}
.dshm-sec-head .dshm-col-actions{margin-left:auto;}
.dshm-sec>.dshm-col-loading{padding:0 2px 8px;}
.dshm-sec>.dshm-col-end{flex:none;margin:14px 0 0;}
.dshm-sec-end-full{min-height:160px;}
.dshm-gsec{display:flex;flex-direction:column;}
.dshm-gsec+.dshm-gsec{margin-top:18px;}
.dshm-ghead{display:flex;align-items:center;gap:8px;padding:0 2px 10px;}
.dshm-ghead-name{font-size:12.5px;font-weight:620;color:var(--dsw-alias-label-secondary);}
.dshm-gcount{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-grule{flex:1;height:1px;background:var(--dsw-alias-border-l1);}
.dshm-ghead .dshm-ghead-play{flex:none;}
/* 生成中：形状与真内容一致的骨架（横幅 + 一面墙），出来时不跳 */
.dshm-gen-head{display:flex;align-items:center;gap:8px;padding:2px 2px 0;font-size:13px;color:var(--dsw-alias-label-secondary);}
.dshm-gen-head .dshm-spin{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;box-sizing:border-box;}
.dshm-skel-hero{height:232px;border-radius:16px;}
.dshm-skel-tile{display:flex;flex-direction:column;gap:8px;}
.dshm-skel-tile .dshm-skel-box{border-radius:10px;}
/* 主打横幅：模糊封面做底 + 深色蒙版（固定深色，深浅色主题一致，像一张唱片封套）；右侧一张小目录 */
.dshm-hero{position:relative;isolation:isolate;flex:none;display:flex;align-items:stretch;gap:20px;min-height:232px;padding:26px 28px;border-radius:16px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);color:#fff;}
.dshm-hero-bg{position:absolute;inset:-40px;z-index:-2;background-size:cover;background-position:center;filter:blur(34px) saturate(1.5) brightness(1.15);transform:scale(1.12);}
.dshm-hero::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(100deg,rgba(15,17,21,.74) 0%,rgba(15,17,21,.52) 52%,rgba(15,17,21,.34) 100%);}
.dshm-hero-in{display:flex;align-items:center;gap:22px;flex:1;min-width:0;}
.dshm-hero-cover{position:relative;flex:none;width:148px;height:148px;border-radius:14px;overflow:hidden;box-shadow:0 14px 34px rgba(0,0,0,.32);}
.dshm-hero-cover-current{box-shadow:0 0 0 3px rgba(255,255,255,.92),0 14px 34px rgba(0,0,0,.32);}
.dshm-hero-text{display:flex;flex-direction:column;gap:6px;min-width:0;}
.dshm-hero-kicker{font-size:12px;font-weight:600;color:rgba(255,255,255,.72);}
.dshm-hero-title{margin:0;font-size:28px;line-height:1.2;font-weight:720;color:#fff;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.dshm-hero-sub{font-size:14px;color:rgba(255,255,255,.86);}
.dshm-hero-why{font-size:12.5px;color:rgba(255,255,255,.7);margin-top:2px;}
.dshm-hero-acts{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px;}
.dshm-hero-play,.dshm-hero-ghost{height:34px;padding:0 14px;border-color:transparent;font-size:13px;font-weight:640;}
.dshm-hero-play{background:rgba(255,255,255,.96);color:#0f1115;}
.dshm-hero-play:hover{background:#fff;}
.dshm-hero-ghost{background:rgba(255,255,255,.12);color:#fff;backdrop-filter:blur(6px);}
.dshm-hero-ghost:hover{background:rgba(255,255,255,.2);}
.dshm-hero-refresh{display:inline-flex;margin-left:2px;}
.dshm-hero-refresh .dshm-col-refresh{background:transparent;border-color:transparent;color:rgba(255,255,255,.75);}
.dshm-hero-refresh .dshm-col-refresh:hover{color:#fff;}
.dshm-hero-play .dshm-spin{display:inline-block;width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;box-sizing:border-box;}
.dshm-hero-play.dshm-chipbtn-busy{opacity:.8;}
.dshm-hero-play.dshm-hero-play-fail{background:var(--dsw-alias-state-error-primary);color:#fff;}
.dshm-hero-toc{flex:none;width:208px;align-self:center;padding:12px 12px 10px;border-radius:12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(8px);}
.dshm-hero-toc-title{font-size:12px;font-weight:700;color:rgba(255,255,255,.72);margin-bottom:6px;}
.dshm-hero-toc-list{display:flex;flex-direction:column;gap:2px;}
.dshm-hero-toc-row{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:0;border-radius:7px;background:transparent;color:#fff;font:inherit;font-size:12.5px;text-align:left;cursor:pointer;}
.dshm-hero-toc-row:hover{background:rgba(255,255,255,.12);}
.dshm-hero-toc-name{flex:1;min-width:0;}
.dshm-hero-toc-n{font-size:11.5px;font-variant-numeric:tabular-nums;color:rgba(255,255,255,.6);}
.dshm-hero-toc-foot{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,.12);font-size:11.5px;line-height:1.5;color:rgba(255,255,255,.6);}
/* 封面墙 */
.dshm-wall{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:22px 16px;}
.dshm-song{position:relative;display:flex;flex-direction:column;gap:8px;min-width:0;}
.dshm-song-cover{position:relative;display:block;width:100%;aspect-ratio:1;padding:0;border:0;border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);cursor:pointer;box-shadow:0 1px 2px rgba(0,0,0,.06),0 6px 18px var(--dsw-alias-bg-mask-2);transition:transform .18s,box-shadow .18s;}
.dshm-song-cover:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-song-cover .dshm-tile{width:100%;height:100%;}
.dshm-song-cover::after{content:'';position:absolute;inset:0;background:rgba(15,17,21,0);transition:background .18s;pointer-events:none;}
.dshm-song:hover .dshm-song-cover::after,.dshm-song:focus-within .dshm-song-cover::after,.dshm-song-current .dshm-song-cover::after{background:var(--dsw-alias-bg-mask-1);}
.dshm-song-ico{position:absolute;left:50%;top:50%;display:flex;align-items:center;justify-content:center;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;background:rgba(255,255,255,.94);color:#0f1115;opacity:0;transform:scale(.86);transition:opacity .18s,transform .18s;pointer-events:none;}
.dshm-song:hover .dshm-song-ico,.dshm-song:focus-within .dshm-song-ico,.dshm-song-current .dshm-song-ico,.dshm-song-fail .dshm-song-ico{opacity:1;transform:scale(1);}
.dshm-song-fail .dshm-song-ico{background:var(--dsw-alias-state-error-primary);color:#fff;}
.dshm-song-current .dshm-song-cover{box-shadow:0 0 0 2px var(--dsw-alias-bg-base),0 0 0 4px var(--dsw-alias-brand-primary);}
.dshm-song-cover .dshm-spin{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px 0 0 -11px;color:#fff;border:2.5px solid currentColor;border-top-color:transparent;border-radius:50%;box-sizing:border-box;z-index:1;}
.dshm-song-busy .dshm-song-cover::after{background:var(--dsw-alias-bg-mask-1);}
.dshm-song-eq{position:absolute;left:8px;bottom:8px;display:flex;align-items:flex-end;height:12px;padding:3px 5px;border-radius:6px;background:rgba(15,17,21,.66);}
.dshm-song-eq .dshm-eq{height:10px;}
.dshm-song-eq .dshm-eq i{background:#fff;}
.dshm-song-tag{position:absolute;left:6px;top:6px;max-width:calc(100% - 12px);padding:2px 7px;border-radius:99px;background:rgba(15,17,21,.66);color:#fff;font-size:11px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dshm-song-acts{position:absolute;right:6px;top:6px;z-index:2;display:flex;gap:4px;padding:3px;border-radius:99px;background:rgba(15,17,21,.66);opacity:0;transform:translateY(-4px);transition:opacity .15s,transform .15s;}
.dshm-song:hover .dshm-song-acts,.dshm-song:focus-within .dshm-song-acts,.dshm-song-acts:has(.dshm-like-btn-on),.dshm-song-acts:has(.dshm-dislike-btn-on){opacity:1;transform:translateY(0);}
.dshm-song-acts .dshm-like-btn,.dshm-song-acts .dshm-dislike-btn{width:26px;height:26px;color:#fff;}
.dshm-song-acts .dshm-like-btn:hover,.dshm-song-acts .dshm-dislike-btn:hover{background:rgba(255,255,255,.18);}
.dshm-song-acts .dshm-like-btn-on{color:#ff6b81;}
.dshm-song-text{display:flex;flex-direction:column;gap:2px;min-width:0;cursor:pointer;}
.dshm-song-status{font-size:12px;line-height:1.35;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.dshm-song-busy .dshm-song-status{color:var(--dsw-alias-brand-text);}
.dshm-song-fail .dshm-song-status{color:var(--dsw-alias-state-error-primary);}
.dshm-song-flash{animation:dshm-srow-flash .5s ease-out;}
:where(.dshm-song-busy).dshm-song-flash{animation-name:dshm-srow-flash-busy;}
/* 歌手头像墙 */
.dshm-ava-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:18px 14px;}
.dshm-ava{min-width:0;}
.dshm-ava-btn{display:flex;flex-direction:column;align-items:center;gap:8px;width:100%;padding:6px 4px;border:0;border-radius:12px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:center;transition:background .15s;}
.dshm-ava-btn:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-ava-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshm-ava-name{font-size:13px;font-weight:560;color:var(--dsw-alias-label-primary);width:100%;}
.dshm-ava-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);width:100%;}
/* 二期：曲库首页「我喜欢」紧凑横幅 + 封面墙形态 + 列表形态切换 */
.dshm-hero-compact{min-height:0;padding:16px 20px;gap:16px;}
.dshm-hero-compact .dshm-hero-cover{width:112px;height:112px;border-radius:12px;}
.dshm-hero-compact .dshm-hero-title{font-size:22px;}
.dshm-hero-compact .dshm-hero-acts{margin-top:10px;}
.dshm-hero-compact .dshm-hero-play,.dshm-hero-compact .dshm-hero-ghost{height:30px;padding:0 12px;font-size:12.5px;}
.dshm-song-heart{position:absolute;right:6px;top:6px;z-index:2;display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:rgba(255,255,255,.92);color:var(--dshm-love);box-shadow:0 1px 3px rgba(0,0,0,.18);}
.dshm-list-wall{padding:6px 16px 24px;}
.dshm-list-wall>.dshm-wall{padding:2px 6px 8px;}
.dshm-chipbtn.dshm-listmode{width:32px;height:32px;padding:0;justify-content:center;}
/* 三十二期⑥：曲库「歌曲 / 专辑」子标签（胶囊分段控件）、专辑网格（封面即入口）、专辑页 */
.dshm-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);}
.dshm-seg-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);height:26px;padding:0 12px;border-radius:99px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;transition:background .12s,color .12s;}
.dshm-seg-btn:hover{color:var(--dsw-alias-label-primary);}
.dshm-seg-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-seg-btn-on,.dshm-seg-btn-on:hover{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);}
.dshm-list-albums{padding:6px 16px 24px;}
.dshm-albums{display:grid;grid-template-columns:repeat(auto-fill,minmax(124px,1fr));gap:22px 16px;padding:6px 4px 4px;}
.dshm-albtile{min-width:0;}
.dshm-alb-cover{position:relative;width:100%;aspect-ratio:1;border-radius:10px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);box-shadow:0 1px 2px rgba(0,0,0,.06),0 6px 18px var(--dsw-alias-bg-mask-2);transition:box-shadow .18s,transform .18s;}
.dshm-alb-cover .dshm-tile{width:100%!important;height:100%!important;min-width:0;min-height:0;border-radius:0!important;}
.dshm-alb-cover .dshm-tile img{max-width:100%;max-height:100%;}
/* 三十五期：专辑墙 tile 复用歌曲 / 歌单 tile 的骨架（.dshm-song：封面 = 进专辑页，正中常显键 = 播放 / 暂停 / 继续），只保留网格这一层的专辑名 */
.dshm-alb-name{font-size:13px;font-weight:560;color:var(--dsw-alias-label-primary);line-height:1.3;}
.dshm-alb-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.3;}
.dshm-albpage{display:flex;flex-direction:column;gap:14px;padding:4px 2px 8px;}
.dshm-alb-back{align-self:flex-start;height:30px;}
.dshm-alb-hero{display:flex;align-items:center;gap:18px;padding:4px 2px;}
.dshm-alb-cover.dshm-alb-cover-lg{flex:none;width:120px;height:120px;}
/* 三十五期：专辑页 / 歌单页的大封面 = 播放键（页里唯一的播放入口，所以中心键常显；在播 = 色环 + 压暗 + 均衡器 + 暂停键；触屏同样常显） */
.dshm-alb-hero-play{appearance:none;border:0;padding:0;cursor:pointer;}
.dshm-alb-hero-play::after{content:'';position:absolute;inset:0;background:rgba(15,17,21,0);transition:background .18s;pointer-events:none;}
.dshm-alb-hero-play:hover::after,.dshm-alb-hero-play:focus-visible::after,.dshm-alb-hero-play.dshm-song-current::after{background:var(--dsw-alias-bg-mask-1);}
.dshm-alb-hero-play:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-alb-hero-play .dshm-song-ico{width:44px;height:44px;margin:-22px 0 0 -22px;opacity:1;transform:scale(1);}
.dshm-alb-hero-play:hover .dshm-song-ico{background:#fff;transform:scale(1.06);}
.dshm-alb-hero-play.dshm-song-current{box-shadow:0 0 0 2px var(--dsw-alias-bg-base),0 0 0 4px var(--dsw-alias-brand-primary);}
.dshm-alb-hero-play:disabled{cursor:default;}
.dshm-alb-hero-play:disabled .dshm-song-ico{opacity:.45;}
.dshm-alb-kicker{font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-secondary);}
.dshm-alb-name.dshm-alb-name{margin:2px 0 0;font-size:24px;font-weight:700;line-height:1.2;color:var(--dsw-alias-label-primary);letter-spacing:-.2px;}
.dshm-alb-hero .dshm-alb-sub{margin-top:2px;}
.dshm-alb-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
.dshm-albpage .dshm-wall{padding:2px 0 4px;}
@container (max-width:560px){.dshm-albums{grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:18px 12px;}.dshm-alb-hero{gap:14px;}.dshm-alb-cover.dshm-alb-cover-lg{width:96px;height:96px;}
/* 窄容器里大封面缩到 96px，中心键跟着缩到 tile 同款 38px */
.dshm-alb-hero-play .dshm-song-ico.dshm-song-ico{width:38px;height:38px;margin:-19px 0 0 -19px;}.dshm-alb-name.dshm-alb-name{font-size:20px;}}
.dshm-col-head{flex:none;display:flex;align-items:center;gap:8px;padding:12px 10px 8px;}
.dshm-col-title{font-size:13.5px;font-weight:680;color:var(--dsw-alias-label-primary);display:flex;align-items:center;gap:6px;}
.dshm-col-count{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-col-play{margin-left:0;}
.dshm-col-actions{display:flex;align-items:center;gap:6px;margin-left:auto;}
.dshm-col-refresh{width:26px;height:26px;padding:0;justify-content:center;color:var(--dsw-alias-label-secondary);}
.dshm-col-refresh:hover{color:var(--dsw-alias-label-primary);}
.dshm-col-refresh:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshm-col-loading{display:flex;align-items:center;gap:6px;padding:0 10px 6px;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-refresh-note{color:var(--dsw-alias-label-secondary);}
.dshm-playround-busy{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);opacity:.7;}
/* 三十期：右下角试听浮层的行（.dshm-dl-row > span.dshm-spin）和推荐行封面上的转圈也补进这份「圆环」清单——
   .dshm-spin 本身只带 animation，没有尺寸和边框；不在清单里的 span 转圈是 0×0，看不见（0.8.23 的两个漏网）。 */
.dshm-playround .dshm-spin,.dshm-col-refresh .dshm-spin,.dshm-col-loading .dshm-spin,.dshm-row-play .dshm-spin,.dshm-dl-row>.dshm-spin,.dshm-srow .dshm-playcover .dshm-spin{display:inline-block;width:12px;height:12px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;box-sizing:border-box;}
/* 三栏等高 · 列表收口区：三栏 section 由 grid 拉伸到同一高度、列表各自滚动，这是对的（独立信息流）。
 * 但内容短的栏（新歌栏常只核实到几首）在等高容器里会空出一大截，框满内容空，看着像被截断。
 * 方案：列表改为纵向 flex，末尾放「收口区」.dshm-col-end —— flex:1 0 auto + container-type:size + min-height:36px：
 *   · 列表短 → 收口区吃掉剩余空间，图标徽章 + 说明正文 + 按钮 居中显示（容器查询 ≥160px 才显示）；
 *   · 列表长/刚好满 → 收口区只有 36px（一行「—— 共 N 首 · 已到底 ——」）落在滚动内容末尾。
 * 负 margin-bottom 抵消列表自身 16px 底 padding：收口区净增 20px，刚好满栏的歌手栏（20 位 ≈ 列表高）不会被顶出滚动条。 */
.dshm-col-list{flex:1;min-height:0;overflow-y:auto;padding:2px 6px 16px;display:flex;flex-direction:column;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;}
.dshm-col-end{position:relative;flex:1 0 auto;min-height:36px;container-type:size;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;margin:0 -6px -16px;padding:6px 12px 12px;color:var(--dsw-alias-label-tertiary);}
.dshm-col-end-title{display:flex;align-items:center;gap:10px;max-width:100%;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}
.dshm-col-end-title::before,.dshm-col-end-title::after{content:'';flex:1;min-width:14px;height:1px;background:var(--dsw-alias-border-l1);}
.dshm-col-end-body{display:none;font-size:12px;line-height:18px;max-width:320px;margin-top:4px;}
.dshm-col-end-cta{display:none;margin-top:12px;}
.dshm-col-end-ico{display:none;align-items:center;justify-content:center;width:32px;height:32px;margin-bottom:8px;border-radius:10px;color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);}
@container (min-height:160px){
  .dshm-col-end-title::before,.dshm-col-end-title::after{min-width:44px;}
  .dshm-col-end-ico{display:flex;}
  .dshm-col-end-body{display:block;}
  .dshm-col-end-cta{display:inline-flex;}
}
/* 空栏：同一收口区结构，只多一个最小高度（窄屏单栏堆叠时也有存在感） */
.dshm-col-empty{min-height:120px;}
.dshm-srow{display:grid;grid-template-columns:40px minmax(0,1fr) auto;align-items:center;gap:10px;padding:6px;border-radius:10px;transition:background .12s;}
.dshm-srow:hover{background:var(--dsw-alias-interactive-bg-hover);}
/* 三十期：点歌后的行级状态——不能只靠右下角浮层说「试听准备中」。
   · loading / queued（整栏播放里还没轮到的行）：品牌色浅底 + 封面上白色转圈 + 理由行的位置换成状态文字；
   · error：错误色浅底 + 封面警示标 + 「试听失败：原因」；浮层那一行 12 秒后收走，行也跟着回常态；期间点一下 = 重试。
   hover 时也保持各自的底色（不然一悬停就变回普通行的悬停灰，像状态丢了）。 */
.dshm-srow-busy,.dshm-srow-busy:hover{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);}
.dshm-srow-fail,.dshm-srow-fail:hover{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);}
.dshm-srow-main{min-width:0;display:flex;flex-direction:column;gap:1px;border:0;background:transparent;font:inherit;color:inherit;text-align:left;padding:0;cursor:pointer;outline:none;}
.dshm-srow-main:focus-within .dshm-srow-artist{color:var(--dsw-alias-brand-text);}
.dshm-srow-title{font-size:13px;font-weight:560;color:var(--dsw-alias-label-primary);}
.dshm-srow-sub{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-srow-artist{appearance:none;background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;border-radius:4px;}
.dshm-srow-artist:hover{color:var(--dsw-alias-brand-text);text-decoration:underline;text-underline-offset:3px;}
.dshm-srow-artist:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-srow-reason{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.45;margin-top:3px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
/* 理由与状态文字叠在同一个 grid 格里：换成状态文字时理由只是 visibility:hidden（仍占着两行的高度），
   行高不变 → 列表不跳；没有理由的行（歌手页）状态文字就是单独一行。 */
.dshm-srow-slot{display:grid;min-width:0;}
.dshm-srow-slot>*{grid-area:1/1;min-width:0;}
.dshm-srow-status{font-size:12px;line-height:1.45;margin-top:3px;color:var(--dsw-alias-brand-text);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.dshm-srow-fail .dshm-srow-status{color:var(--dsw-alias-state-error-primary);}
.dshm-srow-tail{display:flex;align-items:center;gap:0;opacity:0;transition:opacity .15s;}
.dshm-srow:hover .dshm-srow-tail,.dshm-srow:focus-within .dshm-srow-tail{opacity:1;}
.dshm-srow-tail .dshm-like-btn-on{opacity:1;}
.dshm-srow:has(.dshm-like-btn-on) .dshm-srow-tail{opacity:1;}
.dshm-srow-tail .dshm-like-btn-on{color:var(--dshm-love);}
.dshm-srow .dshm-playcover{position:relative;flex:none;width:40px;height:40px;border-radius:8px;overflow:hidden;padding:0;border:0;background:transparent;cursor:pointer;}
.dshm-srow .dshm-playcover .dshm-tile{width:40px;height:40px;border-radius:0;border:0;}
.dshm-srow .dshm-playcover::after{content:"";position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);opacity:0;transition:opacity .15s;display:flex;align-items:center;justify-content:center;}
.dshm-srow .dshm-playcover-ico{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;opacity:0;transition:opacity .15s;z-index:1;}
.dshm-srow .dshm-playcover:hover::after,.dshm-srow .dshm-playcover:focus-visible::after{opacity:.35;}
.dshm-srow .dshm-playcover:hover .dshm-playcover-ico,.dshm-srow .dshm-playcover:focus-visible .dshm-playcover-ico,.dshm-srow .dshm-playcover[data-on="true"] .dshm-playcover-ico{opacity:1;}
.dshm-srow .dshm-playcover[data-on="true"]::after{opacity:.45;}
/* 三十期：转圈 / 失败标不用等 hover——行在被缓存或刚失败时封面就压暗，转圈（白，16px）或 ⚠ 浮在上面；颜色与 .dshm-playcover-ico 同一套 #fff */
.dshm-srow .dshm-playcover[data-state="busy"]::after,.dshm-srow .dshm-playcover[data-state="error"]::after{opacity:.45;}
.dshm-srow .dshm-playcover[data-state="error"] .dshm-playcover-ico{opacity:1;}
.dshm-srow .dshm-playcover .dshm-spin{position:absolute;left:50%;top:50%;width:16px;height:16px;margin:-8px 0 0 -8px;color:#fff;z-index:1;}
.dshm-srow .dshm-playcover:focus-visible{outline:2px solid #fff;outline-offset:-2px;border-radius:8px;}
.dshm-like-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);width:30px;height:30px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:none;transition:transform .12s,color .12s;}
.dshm-like-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);}
.dshm-like-btn:active{transform:scale(1.18);}
.dshm-like-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-like-btn-on,.dshm-like-btn-on:hover{color:var(--dshm-love);}
.dshm-row-off{opacity:.55;cursor:not-allowed;}
.dshm-row-off:hover{background:transparent;}
/* 👎 的开态要一眼看得出「已经点上了」：以前只是灰度加一档 + 悬停底色，点了像没反应；现在与 .dshm-chipbtn-on 同一套（实底 + 主文字色），图标同时实心。 */
.dshm-dislike-btn-on,.dshm-dislike-btn-on:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-active);}
.dshm-removed-del{color:var(--dsw-alias-state-error-primary);}
.dshm-removed-del:hover:not(:disabled){color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);}
.dshm-dislikes{margin-top:16px;padding:14px 12px 10px;border-radius:14px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);}
.dshm-dislike-row{display:flex;align-items:center;gap:10px;padding:6px 8px;border-radius:9px;font-size:12.5px;color:var(--dsw-alias-label-secondary);}
.dshm-dislike-row:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-dislike-name{flex:1;min-width:0;color:var(--dsw-alias-label-primary);}
.dshm-dislike-date{flex:none;font-variant-numeric:tabular-nums;}
.dshm-dislike-undo{flex:none;}
.dshm-playround{appearance:none;border:0;width:30px;height:30px;border-radius:50%;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;flex:none;transition:background .13s,transform .1s;}
.dshm-playround:hover{background:var(--dsw-alias-button-primary-hover);transform:scale(1.06);}
.dshm-playround:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
.dshm-playround:disabled{opacity:.45;cursor:default;transform:none;}
.dshm-chipbtn.dshm-col-play{width:26px;height:26px;padding:0;justify-content:center;border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary);}
.dshm-chipbtn.dshm-col-play:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dshm-chipbtn.dshm-col-play:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dshm-tile{border-radius:8px;overflow:hidden;background:linear-gradient(145deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-layer-3));border:1px solid var(--dsw-alias-border-l1);display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);flex:none;}
.dshm-tile img{width:100%;height:100%;object-fit:cover;display:block;}
.dshm-arow{display:grid;grid-template-columns:44px minmax(0,1fr) 18px;align-items:center;gap:10px;width:100%;padding:6px;border:0;background:transparent;font:inherit;color:inherit;text-align:left;border-radius:10px;cursor:pointer;transition:background .12s;outline:none;}
.dshm-arow:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-arow:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-arow-text{display:flex;flex-direction:column;gap:1px;min-width:0;}
.dshm-arow-arrow{color:var(--dsw-alias-label-tertiary);font-size:16px;line-height:1;}
.dshm-apage{flex:1;min-height:0;overflow-y:auto;padding:16px var(--dshm-pad) 28px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;width:100%;max-width:var(--dshm-axis);margin:0 auto;}
.dshm-apage-banner{position:relative;height:180px;border-radius:16px;overflow:hidden;background:linear-gradient(135deg,var(--dsw-alias-bg-layer-2),var(--dsw-alias-bg-module-platform));margin-bottom:-56px;display:flex;align-items:center;justify-content:flex-end;padding:0 14px;color:var(--dsw-alias-label-tertiary);}
.dshm-apage-banner img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.9;}
.dshm-apage-banner-mask{position:absolute;inset:0;background:linear-gradient(180deg,transparent 20%,var(--dsw-alias-bg-base) 96%);}
.dshm-apage-hero{position:relative;display:flex;align-items:flex-end;gap:18px;margin-bottom:18px;padding:0 4px;}
.dshm-apage-ava-wrap{width:112px;height:112px;border-radius:50%;border:2px solid var(--dsw-alias-bg-base);box-shadow:0 6px 18px var(--dsw-alias-bg-mask-2);overflow:hidden;flex:none;background:var(--dsw-alias-bg-module-platform);}
.dshm-apage-ava-wrap .dshm-tile{width:100%!important;height:100%!important;border:0;border-radius:0;}
.dshm-apage-name{font-size:24px;font-weight:700;margin:0;letter-spacing:-.2px;}
.dshm-apage-sub{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin:2px 0 0;}
.dshm-apage-back{margin-bottom:12px;}
.dshm-agrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:10px;padding:4px 6px;}
.dshm-artcard{appearance:none;border:0;background:transparent;font:inherit;color:inherit;display:flex;flex-direction:column;align-items:center;gap:7px;padding:10px 6px;border-radius:12px;cursor:pointer;transition:background .13s;outline:none;}
.dshm-artcard:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-artcard:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-artcard:hover .dshm-artava{box-shadow:0 4px 14px var(--dsw-alias-bg-mask-2);}
.dshm-artava{width:62px;height:62px;border-radius:50%;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700;color:var(--dsw-alias-label-secondary);transition:box-shadow .15s;}
.dshm-artname{font-size:12px;font-weight:600;text-align:center;max-width:100%;}
.dshm-arthint{font-size:12px;color:var(--dsw-alias-label-tertiary);text-align:center;line-height:1.45;}
.dshm-mode-group{display:inline-flex;align-items:center;gap:2px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:99px;padding:2px;}
.dshm-mode-btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);width:30px;height:28px;border-radius:99px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;}
.dshm-mode-btn:hover{color:var(--dsw-alias-label-primary);}
.dshm-mode-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-mode-btn-on{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);}
.dshm-mode-btn-on:hover{color:var(--dsw-alias-label-primary-inverted);}
.dshm-mode-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);margin-top:6px;}
.dshm-apage-ava{width:76px;height:76px;border-radius:50%;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:700;color:var(--dsw-alias-label-secondary);flex:none;}
@media (max-width:980px){
  .dshm-header{padding:12px 12px 0;}
  .dshm-reco-page{padding:10px 12px;}
  .dshm-apage{padding:14px 12px 24px;}
  .dshm-now{padding:0 12px;}
}
/* 三十二期：窄容器下横幅收起目录、缩小封面，墙的格子变密（.dshm-body 是 inline-size 容器） */
@container (max-width:760px){
  .dshm-hero-toc{display:none;}
  .dshm-hero{padding:20px;}
}
@container (max-width:560px){
  .dshm-hero{min-height:0;padding:16px;}
  .dshm-hero-in{gap:14px;}
  .dshm-hero-cover{width:104px;height:104px;}
  .dshm-hero-title{font-size:22px;}
  .dshm-wall{grid-template-columns:repeat(auto-fill,minmax(88px,1fr));}
}
/* 历史页自己就是滚动容器（同 reco/apage）：.dshm-body 不滚动，缺了这条长历史会被裁掉且滚不动；
   日期分组标签的 position:sticky 也依赖这个容器才能吸顶 */
.dshm-history-page{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;width:100%;max-width:var(--dshm-axis);margin:0 auto;padding:0 0 28px;}
/* 顶部留白放在 hero 的 margin 上而不是滚动容器 padding-top：否则吸顶的日期标签会停在
   padding 下缘、上方露出一条滚动中的行 */
.dshm-hist-hero{display:grid;grid-template-columns:minmax(260px,1fr) minmax(300px,420px);gap:20px 32px;align-items:stretch;margin:16px 0 0;padding:22px 26px;border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 66%,transparent);border:1px solid var(--dsw-alias-border-l1);}
.dshm-hist-hero-solo{grid-template-columns:1fr;}
.dshm-hist-overview{display:flex;flex-direction:column;justify-content:space-between;min-width:0;}
.dshm-hist-main{display:flex;align-items:flex-end;gap:36px;flex-wrap:wrap;}
.dshm-hist-big-item{display:flex;flex-direction:column;gap:5px;}
.dshm-hist-big-label{font-size:12px;font-weight:500;letter-spacing:0;color:var(--dsw-alias-label-tertiary);}
.dshm-hist-big{font-size:34px;font-weight:700;letter-spacing:-.6px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums;line-height:1.05;display:inline-flex;align-items:baseline;}
.dshm-hist-big-unit{font-size:13.5px;font-weight:500;letter-spacing:0;color:var(--dsw-alias-label-secondary);margin:0 6px 0 3px;}
.dshm-hist-big-unit:last-child{margin-right:0;}
.dshm-hist-foot{font-size:12.5px;color:var(--dsw-alias-label-secondary);margin:14px 0 0;line-height:1.5;}
.dshm-hist-foot b{font-weight:600;color:var(--dsw-alias-label-primary);}
.dshm-trend-wrap{display:flex;flex-direction:column;min-width:0;}
.dshm-trend-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px;}
.dshm-trend-title{font-size:12px;font-weight:500;color:var(--dsw-alias-label-tertiary);}
.dshm-trend-sum{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;}
.dshm-trend-bars{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;height:84px;align-items:end;border-bottom:1px solid var(--dsw-alias-border-l1);background-image:repeating-linear-gradient(to top,var(--dsw-alias-border-l1) 0 1px,transparent 1px 28px);}
.dshm-bar-col{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;height:100%;min-width:0;}
.dshm-bar-val{font-size:11px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;line-height:1;}
.dshm-bar-col-today .dshm-bar-val{color:var(--dsw-alias-brand-primary);font-weight:600;}
.dshm-bar{width:26px;max-width:100%;border-radius:6px 6px 0 0;background:color-mix(in srgb,var(--dsw-alias-label-primary) 24%,transparent);min-height:4px;transition:background .15s,height .15s;}
.dshm-bar-col:hover .dshm-bar{background:color-mix(in srgb,var(--dsw-alias-label-primary) 46%,transparent);}
.dshm-bar-today,.dshm-bar-col:hover .dshm-bar-today{background:var(--dsw-alias-brand-primary);}
.dshm-bar-zero{background:var(--dsw-alias-border-l2);opacity:1;min-height:2px;height:2px!important;}
.dshm-trend-axis{display:grid;grid-template-columns:repeat(7,1fr);gap:8px;margin-top:6px;}
.dshm-bar-label{font-size:11px;color:var(--dsw-alias-label-tertiary);text-align:center;font-variant-numeric:tabular-nums;}
.dshm-bar-label-today{color:var(--dsw-alias-brand-primary);font-weight:600;}
.dshm-tops{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px;}
.dshm-top-col{display:flex;flex-direction:column;gap:2px;min-width:0;padding:16px 14px 12px;border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 66%,transparent);border:1px solid var(--dsw-alias-border-l1);}
.dshm-top-title{height:28px;font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);padding:0 6px;margin-bottom:6px;display:flex;align-items:center;gap:6px;}
.dshm-top-title .dshm-col-play{margin-left:auto;}
.dshm-top-row{display:flex;align-items:center;gap:10px;height:46px;padding:0 8px;border-radius:10px;font-size:13px;min-width:0;outline:none;}
.dshm-top-row-click{cursor:pointer;}
.dshm-top-row-click:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-top-row-click:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-top-row-artist{appearance:none;border:0;background:transparent;font:inherit;color:inherit;text-align:left;width:100%;cursor:pointer;outline:none;}
.dshm-top-row-artist:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-top-row-artist:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-top-row-off{opacity:.55;cursor:not-allowed;}
.dshm-top-row-off:hover{background:transparent;}
.dshm-top-row:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-top-rank{width:22px;height:22px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:50%;font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);}
.dshm-top-rank-hi{color:var(--dsw-alias-label-secondary);}
.dshm-top-rank-1{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-inverted);font-weight:700;}
.dshm-top-rank-2,.dshm-top-rank-3{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);}
.dshm-top-info{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:1px;}
.dshm-top-name{color:var(--dsw-alias-label-primary);font-weight:500;line-height:1.25;}
.dshm-top-row-artist .dshm-top-name{flex:1;min-width:0;}
.dshm-top-sub{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.25;}
.dshm-top-meter{width:52px;height:5px;border-radius:99px;background:var(--dsw-alias-bg-layer-3);overflow:hidden;flex:none;}
.dshm-top-meter>span{display:block;height:100%;border-radius:99px;background:color-mix(in srgb,var(--dsw-alias-label-primary) 52%,transparent);}
.dshm-top-row .dshm-count{margin-left:auto;min-width:44px;text-align:right;flex:none;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary);}
.dshm-top-meter+.dshm-count{margin-left:0;}
.dshm-hgroup{margin-top:14px;}
/* 三十二期：按日分组头 = 日期 + 数量 + 一条细线（与封面墙的组头同一语言），仍吸顶 */
.dshm-hgroup-label{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--dsw-alias-bg-base);margin-bottom:2px;font-size:12.5px;font-weight:620;color:var(--dsw-alias-label-secondary);}
.dshm-hgroup-label::after{content:'';flex:1;height:1px;background:var(--dsw-alias-border-l1);}
.dshm-hbadge{font-size:12px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
.dshm-hbadge-good{color:var(--dsw-alias-label-secondary);}
.dshm-hbadge-mid{color:var(--dsw-alias-state-warn-primary);font-weight:500;}
.dshm-hbadge-low{color:var(--dsw-alias-label-tertiary);}
.dshm-hrow-info{flex:1;min-width:0;}
@media (max-width:860px){
  .dshm-hist-hero{grid-template-columns:1fr;padding:16px 18px;}
  .dshm-top-meter{display:none;}
}
@media (max-width:680px){
  .dshm-tops{grid-template-columns:1fr;}
  .dshm-hrow .dshm-hskip,.dshm-hrow .dshm-htime{display:none;}
  .dshm-hrow-meta{grid-template-columns:30px 38px;}
}
.dshm-state-spin{animation:dshm-spin 1.4s linear infinite;}
.dshm-toolbar-flat{margin:0;padding:8px 0;border-bottom:0;}
@media (max-width:560px){
  .dshm-hrow .dshm-hbar,.dshm-hrow .dshm-hskip,.dshm-hrow .dshm-htime{display:none;}
  .dshm-hrow-meta{grid-template-columns:38px;}
  .dshm-sync{margin:12px 12px 0;}
  .dshm-reco-page{padding:16px 12px;}
}
.dshm-lyrics{flex:1;min-height:0;display:flex;flex-direction:column;gap:6px;}
.dshm-lyrics-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);padding:0 8px;min-height:22px;}
/* 正在播放的紧凑头：上面已有「歌词」页签，不重复标题；来源只显示名字，一行排完 */
.dshm-lyrics-head-bare{padding:0;font-weight:400;}
.dshm-lyrics-head .dshm-source-chip{align-self:center;padding:1px 8px;font-size:11px;line-height:16px;}
.dshm-lyrics-hint{color:var(--dsw-alias-label-tertiary);font-size:11px;margin-left:auto;font-weight:400;white-space:nowrap;}
.dshm-lyrics-scroll{position:relative;flex:1;min-height:120px;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:2px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;mask-image:linear-gradient(180deg,transparent,#000 28px,#000 calc(100% - 28px),transparent);}
.dshm-lyric-line{appearance:none;border:0;background:transparent;font:inherit;text-align:left;width:100%;padding:6px 10px;border-radius:8px;color:var(--dsw-alias-label-tertiary);font-size:14px;line-height:1.6;transition:color .2s,background .2s,transform .2s;cursor:pointer;opacity:.55;}
.dshm-lyric-line:hover{background:var(--dsw-alias-interactive-bg-hover);opacity:.85;color:var(--dsw-alias-label-secondary);}
.dshm-lyric-line:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-lyric-line-past{color:var(--dsw-alias-label-secondary);}
.dshm-lyric-line-active{color:var(--dsw-alias-label-primary);font-weight:600;font-size:17px;background:transparent;opacity:1;transform:translateX(2px);}
.dshm-plain-lyrics{white-space:pre-wrap;color:var(--dsw-alias-label-secondary);line-height:1.8;padding:6px 10px;font-size:13px;}
.dshm-lyrics-tip{color:var(--dsw-alias-label-tertiary);font-size:12px;padding:6px 10px;}
.dshm-drawer-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);z-index:5;}
.dshm-drawer{position:absolute;top:0;right:0;bottom:0;width:min(430px,92%);background:var(--dsw-alias-bg-layer-1);border-left:1px solid var(--dsw-alias-border-l2);box-shadow:-12px 0 32px var(--dsw-alias-bg-mask-2);z-index:6;display:flex;flex-direction:column;animation:dshm-drawer-in .2s ease-out;}
@keyframes dshm-drawer-in{from{opacity:0;transform:translateX(16px);}to{opacity:1;transform:translateX(0);}}
.dshm-drawer-head{flex:none;display:flex;align-items:center;gap:8px;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l1);}
.dshm-drawer-name{font-size:15px;font-weight:650;margin:0;min-width:0;}
.dshm-drawer-body{flex:1;min-height:0;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:20px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent;}
.dshm-asec{display:flex;flex-direction:column;gap:8px;}
.dshm-asec-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:6px;}
.dshm-asec .dshm-wall{margin-top:10px;}
.dshm-acard{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;}
.dshm-acard-text{font-size:12.5px;line-height:1.7;color:var(--dsw-alias-label-primary);word-break:break-word;}
.dshm-acard-meta{font-size:12px;color:var(--dsw-alias-label-tertiary);display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.dshm-acard-meta a{color:var(--dsw-alias-link);text-decoration:none;}
.dshm-acard-meta a:hover{text-decoration:underline;}
.dshm-kind-chip{font-size:11px;padding:1px 8px;border-radius:99px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}
.dshm-sim{display:flex;flex-direction:column;gap:6px;}
.dshm-sim-chip{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);border-radius:10px;padding:8px 12px;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left;font:inherit;font-size:12.5px;}
.dshm-sim-chip:hover{background:var(--dsw-alias-interactive-bg-hover);}
.dshm-sim-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-sim-chip-reason{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-artist-btn{appearance:none;background:none;border:0;color:inherit;font:inherit;padding:0;cursor:pointer;text-align:left;display:inline-flex;align-items:center;gap:5px;max-width:100%;vertical-align:middle;border-radius:4px;}
.dshm-artist-btn:hover{text-decoration:underline;text-underline-offset:3px;}
.dshm-artist-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-modal-mask{position:fixed;inset:0;z-index:1300;background:var(--dsw-alias-bg-mask-2);display:flex;align-items:center;justify-content:center;animation:dshm-fade .15s ease-out;}
.dshm-modal{width:min(420px,calc(100% - 32px));background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;box-shadow:0 20px 50px var(--dsw-alias-bg-mask-2);padding:22px 22px 18px;display:flex;flex-direction:column;gap:12px;animation:dshm-pop .18s ease-out;}
.dshm-modal-title{margin:0;font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary);}
.dshm-modal-body{margin:0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary);}
.dshm-modal-body b{color:var(--dsw-alias-label-primary);font-weight:600;}
.dshm-picker{width:min(540px,calc(100% - 32px));}
.dshm-picker-list{display:flex;flex-direction:column;gap:6px;max-height:min(52vh,420px);overflow:auto;margin:0 -4px;padding:0 4px;}
.dshm-pick{appearance:none;text-align:left;display:flex;flex-direction:column;gap:3px;padding:9px 11px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:inherit;font:inherit;cursor:pointer;}
.dshm-pick:hover{border-color:var(--dsw-alias-border-l3);}
.dshm-pick:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dshm-pick-on{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-active);}
.dshm-pick-main{display:flex;align-items:baseline;gap:8px;min-width:0;}
.dshm-pick-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dshm-pick-artist{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dshm-pick-meta{display:flex;flex-wrap:wrap;gap:3px 10px;font-size:11px;color:var(--dsw-alias-label-tertiary);}
.dshm-pick-flag{color:var(--dsw-alias-state-warn-primary);}
.dshm-pick-album{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;}
.dshm-pick-note{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary);}
.dshm-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px;}
/* 0.8.28 三十三期：歌单——生成弹窗 / 歌单卡 / 详情 / 工具条；全部走主题 tokens（暗色自动跟随） */
.dshm-plgen-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;}
.dshm-plgen-head .dshm-modal-title{display:inline-flex;align-items:center;gap:6px;}
.dshm-plgen .dshm-modal-body{display:flex;flex-direction:column;gap:12px;}
.dshm-plgen-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);}
.dshm-plgen .dshm-lyricsfix-input{width:100%;box-sizing:border-box;margin-top:6px;}
.dshm-plgen .dshm-whint{margin:0;}
.dshm-plgen-hint{margin-top:-6px;}
.dshm-plgen-field{display:flex;flex-direction:column;gap:6px;}
.dshm-plgen-chips{display:flex;flex-wrap:wrap;gap:6px;}
.dshm-plgen .dshm-errorline{margin-top:2px;padding:8px 10px;}
.dshm-pltoolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px var(--dshm-pad) 10px;width:100%;max-width:var(--dshm-axis);margin:0 auto;box-sizing:border-box;flex:none;}
.dshm-pltoolbar-hint{font-size:12px;color:var(--dsw-alias-label-tertiary);line-height:1.5;min-width:0;}
.dshm-pltoolbar-hint-on{display:inline-flex;align-items:center;gap:7px;color:var(--dsw-alias-label-secondary);}
/* 三十三期⑤：工具条右端「正在播放」入口——封面缩略键，在播时封面底部一条半透明均衡器 */
.dshm-nowkey{position:relative;padding:4px;border-radius:9px;}
.dshm-nowkey .dshm-tile{border-radius:6px;}
.dshm-nowkey-eq{position:absolute;left:7px;right:7px;bottom:7px;display:flex;align-items:flex-end;justify-content:center;height:10px;border-radius:3px;background:var(--dsw-alias-bg-mask-1);}
.dshm-nowkey-eq .dshm-eq{height:9px;gap:2px;}
.dshm-nowkey-eq .dshm-eq i{background:var(--dsw-alias-label-primary-inverted);height:100%;}
.dshm-pltoolbar-eq{flex:none;}
/* 三十四期：手动歌单——工具条右端「＋ 新建歌单」；「添加歌曲」弹窗（搜索 + 多选曲库曲目） */
.dshm-pltoolbar-acts{display:flex;align-items:center;gap:8px;flex:none;margin-left:auto;}
.dshm-pladd{width:min(540px,calc(100% - 32px));}
.dshm-pladd .dshm-modal-body{display:flex;flex-direction:column;gap:10px;min-height:0;}
.dshm-pladd .dshm-search{max-width:none;min-width:0;width:100%;}
.dshm-pladd-list{display:flex;flex-direction:column;gap:2px;max-height:min(46vh,400px);min-height:120px;overflow-y:auto;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);}
.dshm-pladd-row{appearance:none;display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background .12s;}
.dshm-pladd-row:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.dshm-pladd-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}
.dshm-pladd-row[aria-checked="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary);}
.dshm-pladd-row:disabled{opacity:.45;cursor:default;}
.dshm-pladd-info{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px;}
.dshm-pladd-title{font-size:13px;font-weight:560;color:var(--dsw-alias-label-primary);}
.dshm-pladd-sub{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-pladd-dur{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;}
.dshm-pladd-in{flex:none;font-size:11.5px;color:var(--dsw-alias-label-tertiary);}
.dshm-pladd-check{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;border:1.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary-inverted);transition:background .12s,border-color .12s;}
.dshm-pladd-row[aria-checked="true"] .dshm-pladd-check{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);}
.dshm-pladd-check>svg{opacity:0;}
.dshm-pladd-row[aria-checked="true"] .dshm-pladd-check>svg{opacity:1;}
.dshm-pladd-none{padding:22px 10px;text-align:center;font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-pladd-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;}
.dshm-pladd-count{font-size:12px;color:var(--dsw-alias-label-secondary);min-width:0;}
.dshm-now-chips{display:flex;flex-wrap:wrap;gap:6px;align-self:flex-start;min-width:0;}
button.dshm-source-chip-from{cursor:pointer;max-width:100%;color:var(--dsw-alias-label-secondary);border-color:var(--dsw-alias-border-l2);transition:border-color .15s,color .15s;}
button.dshm-source-chip-from:hover{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-text);}
button.dshm-source-chip-from:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}
button.dshm-source-chip-from>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.dshm-list.dshm-plgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px;align-content:start;align-items:start;padding:4px var(--dshm-pad) 12px;box-sizing:border-box;}
.dshm-plcard{display:flex;align-items:center;gap:8px;padding:10px 10px 10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);min-width:0;transition:border-color .15s,background .15s;}
.dshm-plcard:hover{border-color:var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);}
.dshm-plcard-main{appearance:none;border:0;background:none;padding:0;margin:0;flex:1;min-width:0;display:flex;align-items:center;gap:12px;text-align:left;color:inherit;font:inherit;cursor:pointer;}
.dshm-plcard-main:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px;border-radius:8px;}
.dshm-plcard-cover{position:relative;overflow:hidden;flex:none;width:44px;height:44px;border-radius:10px;display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-primary-inverted);background:linear-gradient(135deg,var(--dsw-alias-brand-primary),var(--dsw-alias-button-primary-fill));}
/* 三十三期②：在播歌单卡——封面品牌色环 + 底部均衡器，meta 前缀「正在播放 / 已暂停」 */
.dshm-plcard-on{border-color:var(--dsw-alias-brand-primary);}
.dshm-plcard-on .dshm-plcard-cover{box-shadow:0 0 0 2px var(--dsw-alias-bg-base),0 0 0 4px var(--dsw-alias-brand-primary);}
.dshm-plcard-eq{position:absolute;inset:auto 0 0;display:flex;align-items:flex-end;justify-content:center;height:18px;background:linear-gradient(transparent,rgba(0,0,0,.45));border-radius:0 0 8px 8px;color:var(--dsw-alias-label-primary-inverted);}
.dshm-plcard-now{color:var(--dsw-alias-brand-text);font-weight:600;}
/* 曲目单形态：一行一张卡；封面墙形态复用 .dshm-wall + .dshm-song tile 外形，无封面时用歌单纹样 */
.dshm-list.dshm-plgrid-list{grid-template-columns:1fr;}
.dshm-pltile-cover{display:flex;align-items:center;justify-content:center;width:100%;height:100%;background:linear-gradient(135deg,var(--dsw-alias-brand-primary),var(--dsw-alias-button-primary-fill));color:var(--dsw-alias-label-primary-inverted);}
/* 容器 tile（歌单 / 专辑）：封面 / 文字点开详情，封面正中的键常显且可点（.dshm-song-ico 默认 pointer-events:none，只做装饰） */
.dshm-pltile .dshm-song-cover{cursor:pointer;}
.dshm-pltile-play.dshm-song-ico{opacity:1;transform:scale(1);border:0;padding:0;cursor:pointer;appearance:none;pointer-events:auto;}
.dshm-pltile-play.dshm-song-ico:hover{background:#fff;transform:scale(1.06);}
/* 三十五期：歌曲 tile 的封面本身就是那枚键（一个控件、一个焦点位，中心图标只做装饰）；指针压在封面上时图标提亮，和容器 tile 的键同一手感。
 * :where() 把 hover 的权重归零，失败 tile 的红色 ⚠（.dshm-song-fail .dshm-song-ico）仍然压过它 */
:where(.dshm-song-cover:hover) .dshm-song-ico{background:#fff;}

.dshm-plcard-cover-lg{width:56px;height:56px;border-radius:14px;}
.dshm-plcard-text{display:flex;flex-direction:column;gap:3px;min-width:0;}
.dshm-plcard-title{font-size:13.5px;font-weight:650;color:var(--dsw-alias-label-primary);}
.dshm-plcard-meta{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-plcard-desc{font-size:12px;color:var(--dsw-alias-label-secondary);}
.dshm-plcard-acts{display:flex;gap:2px;flex:none;}
.dshm-pldetail{padding:12px var(--dshm-pad) 4px;width:100%;max-width:var(--dshm-axis);margin:0 auto;box-sizing:border-box;flex:none;}
.dshm-pldetail-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;}
.dshm-pldetail-text{flex:1;min-width:200px;display:flex;flex-direction:column;gap:3px;}
.dshm-pldetail-kicker{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.dshm-pldetail-title{margin:0;font-size:18px;font-weight:700;color:var(--dsw-alias-label-primary);line-height:1.3;}
.dshm-pldetail-desc{margin:2px 0 0;font-size:12.5px;line-height:1.55;color:var(--dsw-alias-label-secondary);}
.dshm-pldetail-edit{display:flex;align-items:center;gap:6px;margin:2px 0;}
.dshm-pldetail-edit .dshm-lyricsfix-input{flex:1;min-width:0;margin:0;}
.dshm-pldetail-acts{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.dshm-pldetail-hint{margin:0;}
/* 三十三期④：歌单详情复用专辑页骨架（.dshm-albpage）；只补歌单自己的两处：无封面时的歌单纹样底、简介的行距 */
.dshm-plpage-cover{display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-primary-inverted);background:linear-gradient(135deg,var(--dsw-alias-brand-primary),var(--dsw-alias-button-primary-fill));}
.dshm-plpage-desc{margin-top:4px;white-space:normal;}
.dshm-list.dshm-plpage>.dshm-wall{padding:2px 0 4px;}
/* 三十三期④：「我喜欢」tab 里横幅上下的留白（横幅在滚动容器里，和列表一起滚） */
.dshm-tabhero{margin:8px 0 14px;}
/* 三十三期⑥：曲库横幅的四宫格封面（骨架复用 .dshm-hero-compact）
 * 三十六期：封面本身就是播放键（外壳 <button>，复用专辑页 / 歌单页大封面的 .dshm-alb-hero-play：中心键常显、在播 = 色环 + 压暗 + 均衡器 + 暂停键），
 * 文字区不再挂按钮行；外壳不自带按钮底色/边框，四宫格铺满 */
.dshm-libhero-cover.dshm-alb-hero-play{display:block;background:var(--dsw-alias-bg-layer-2);}
.dshm-libhero-grid{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:3px;width:100%;height:100%;}
.dshm-libhero-cell{display:flex;align-items:center;justify-content:center;min-width:0;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);}
.dshm-libhero-cell .dshm-tile{border-radius:0;border:0;}
.dshm-row-why{color:var(--dsw-alias-label-tertiary);}
.dshm-row-current .dshm-row-why{color:var(--dsw-alias-brand-text);}
.dshm-seg-btn-pl{display:inline-flex;align-items:center;gap:4px;}
.dshm-record-link{appearance:none;border:0;background:none;padding:0;margin:0;font:inherit;color:var(--record-accent);cursor:pointer;text-decoration:underline;text-underline-offset:3px;}
.dshm-record-link:hover{opacity:.85;}
.dshm-record-link:focus-visible{outline:2px solid var(--record-accent);outline-offset:2px;border-radius:3px;}
/* 0.8.23 歌词修正弹窗 + 面板入口 */
.dshm-lyricsfix{width:min(560px,calc(100% - 32px));max-height:calc(100vh - 48px);overflow:auto;}
.dshm-lyricsfix-head{display:flex;align-items:center;justify-content:space-between;gap:8px;}
.dshm-lyricsfix-head .dshm-iconbtn{margin:-6px -8px -6px 0;}
.dshm-lyricsfix-label{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-top:2px;}
.dshm-lyricsfix-reasons{display:flex;flex-wrap:wrap;gap:6px;}
.dshm-lyricsfix-reasons .dshm-chipbtn{font-size:12px;padding:5px 10px;border-radius:99px;}
.dshm-lyricsfix-input,.dshm-textarea{width:100%;box-sizing:border-box;font:inherit;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:8px 10px;outline:none;}
.dshm-lyricsfix-input::placeholder,.dshm-textarea::placeholder{color:var(--dsw-alias-label-tertiary);}
.dshm-lyricsfix-input:focus-visible,.dshm-textarea:focus-visible{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent);}
.dshm-textarea{min-height:78px;resize:vertical;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;}
.dshm-lyricsfix-paste{display:flex;gap:8px;align-items:flex-start;}
.dshm-lyricsfix-paste .dshm-textarea{flex:1;min-width:0;}
.dshm-lyricsfix-paste .dshm-wbtn{flex:none;margin-top:1px;}
.dshm-lyricsfix-cands{max-height:min(32vh,250px);}
.dshm-lyricsfix-empty{font-size:12px;color:var(--dsw-alias-label-tertiary);padding:6px 2px;}
.dshm-lyricsfix-ok{color:var(--dsw-alias-state-success-primary);}
.dshm-lyricsfix-cur{color:var(--dsw-alias-brand-text);font-weight:600;}
.dshm-lyricsfix-actions{justify-content:flex-end;flex-wrap:wrap;}
/* 「歌词不对？」/「撤销」：透明小字按钮，紧跟来源 chip（不再靠 margin:auto 甩到行尾），hover 才浮出底色 */
.dshm-lyricsfix-open{display:inline-flex;align-items:center;gap:4px;font:inherit;font-size:11px;line-height:16px;padding:1px 8px;border-radius:99px;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;white-space:nowrap;transition:background .15s,color .15s,border-color .15s;}
.dshm-lyricsfix-open:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);}
.dshm-lyricsfix-open:disabled{opacity:.5;cursor:default;}
.dshm-source-chip-picked{color:var(--dsw-alias-brand-text);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent);}
.dshm-lyricsfix-row{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:8px;}
.dshm-lyrics-emptybar{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;flex:none;margin:0 0 8px;padding:7px 10px;font-size:12px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;}
.dshm-lyrics-emptybar .dshm-lyricsfix-row{margin:0 0 0 auto;justify-content:flex-end;}
.dshm-lyrics-emptybar .dshm-chipbtn{font-size:11px;padding:3px 9px;border-radius:99px;}
.dshm-wbtn-danger{background:var(--dsw-alias-state-error-primary);border-color:transparent;color:var(--dsw-alias-label-primary-inverted);}
.dshm-wbtn-danger:hover{background:var(--dsw-alias-state-error-primary);filter:brightness(1.08);color:var(--dsw-alias-label-primary-inverted);}
/* Background continuity: large content surfaces go translucent so the panel wash
   reads as one continuous field instead of being chopped by opaque white cards;
   sticky heads frost instead of going solid. Floating UI (toast/menu/modal/drawer)
   stays opaque on purpose. */
.dshm-reco-card,.dshm-acard,.dshm-prv,.dshm-prv-body,.dshm-sync,.dshm-dl,.dshm-wcard{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 66%,transparent);}
/* 历史页：统计卡 / 常听卡 / 不喜欢卡全部只留描边不铺底，背景整片透出来；
   sticky 日期头不能全透明（滚动时行会透进文字），改成 46% 底色 + 12px 磨砂。 */
.dshm-dislikes{background:transparent;}
.dshm-hgroup-label{background:color-mix(in srgb,var(--dsw-alias-bg-base) 46%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);}
.dshm-group-head,.dshm-set-foot{background:color-mix(in srgb,var(--dsw-alias-bg-base) 82%,transparent);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);}
@media (prefers-reduced-motion:reduce){
  .dshm-eq-on i,.dshm-tab-dot,.dshm-skel-box,.dshm-spin,.dshm-state-spin,.dshm-mini,.dshm-mini-fab,.dshm-playbar,.dshm-drawer,.dshm-welcome-fish,.dshm-settings,.dshm-logo,.dshm-toast,.dshm-dl-float,.dshm-dl-pill,.dshm-modal,.dshm-modal-mask,.dshm-row-flash,.dshm-srow-flash{animation:none;}
  .dshm-row,.dshm-iconbtn,.dshm-chipbtn,.dshm-playbtn,.dshm-playbar-play,.dshm-slider-thumb,.dshm-mini-progress>div,.dshm-reco-card,.dshm-dl-bar>div,.dshm-dl-pill-bar>span,.dshm-like-btn,.dshm-playround,.dshm-artcard,.dshm-mode-btn,.dshm-prv,.dshm-prv-icon,.dshm-lyric-line,.dshm-row-actions,.dshm-srow-tail,.dshm-playcover::after,.dshm-playcover-ico,.dshm-locate-pill,.dshm-now-tint{transition:none;}
  .dshm-song-cover,.dshm-song-ico,.dshm-song-acts,.dshm-ava-btn,.dshm-alb-hero-play,.dshm-alb-hero-play::after{transition:none;}
  .dshm-song-flash{animation:none;}
  .dshm-lyric-line{transform:none;}
}
/* 面板级错误卡（PanelErrorBoundary 兜底页）。只用主题 token。 */
.dshm-crash{position:relative;z-index:1;flex:1;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:100%;max-width:var(--dshm-axis);margin:0 auto;padding:32px var(--dshm-pad);text-align:center;color:var(--dsw-alias-label-secondary);}
.dshm-crash h2{margin:0;font-size:16px;font-weight:650;color:var(--dsw-alias-label-primary);}
.dshm-crash p{margin:0;font-size:13px;line-height:1.5;}
.dshm-crash pre{margin:0;max-width:100%;max-height:36vh;overflow:auto;text-align:left;font-size:11px;line-height:1.5;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;user-select:text;}
.dshm-crash-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;}
/* Appearance tiles */
.dshm-theme-choices { display:flex; flex-wrap:wrap; gap:10px; }
.dshm-theme-swatch { width:64px; height:64px; display:grid; align-content:center; gap:5px; padding:10px; box-sizing:border-box; }
.dshm-theme-swatch > i { display:block; height:4px; border-radius:4px; background:var(--dsw-alias-border-l2); }
.dshm-theme-swatch > i:first-child { width:64%; background:var(--dsw-alias-label-secondary); }
.dshm-theme-swatch > i:last-of-type { width:82%; }
[data-theme-choice="record"] .dshm-theme-swatch { place-items:center; background:linear-gradient(145deg,#d0d4df,#f2d8c4); }
.dshm-theme-swatch > i.dshm-theme-record {
  width:38px; height:38px; border-radius:50%; border:1px solid #eed1b5;
  background:repeating-radial-gradient(circle,#22232a 0 2px,#2e3037 3px 4px);
  box-shadow:0 3px 8px #22232a44;
}

/* Misty Vinyl */
.dshm-record-panel { isolation:isolate; }
.dshm-record-stage {
  --record-text:#282931;
  --record-muted:#5a575e;
  --record-accent:#89593f;
  --record-highlight:#f3d6b6;
  --dsw-alias-label-primary:var(--record-text);
  --dsw-alias-label-secondary:var(--record-muted);
  --dsw-alias-label-tertiary:#6b6368;
  --dsw-alias-brand-primary:var(--record-accent);
  --dsw-alias-brand-text:var(--record-accent);
  --dsw-alias-bg-layer-1:#fffaf48f;
  --dsw-alias-bg-layer-2:#ede4df;
  --dsw-alias-border-l1:#4d485423;
  --dsw-alias-border-l2:#4d48543d;
  --dsw-alias-interactive-bg-hover:#fffdf575;
  --dsw-alias-interactive-bg-active:#f8e7da;
  flex:1; min-height:0; min-width:0; position:relative; isolation:isolate; overflow:auto;
  color-scheme:light; color:var(--record-text);
  background:radial-gradient(ellipse at 95% 79%,#f8d9b6 0,transparent 37%),linear-gradient(157deg,#cbd0dc,#e4dee0 52%,#f0ddcf 82%,#c8c9d1);
}
.dshm-record-stage[data-record-bg="mist"] { background:radial-gradient(ellipse at 85% 79%,#f5e6dd 0,transparent 40%),linear-gradient(155deg,#c8d4e3,#dce4ec 53%,#d5d8e2); }
.dshm-record-stage[data-record-bg="dune"] { background:radial-gradient(ellipse at 89% 80%,#ffe6ba 0,transparent 39%),linear-gradient(140deg,#d8cec7,#f2ded0 55%,#ded1be); }
.dshm-record-stage[data-record-bg="vinyl"] { background:radial-gradient(ellipse at 85% 78%,#e4cbbd 0,transparent 45%),linear-gradient(145deg,#bdc1ce,#d7d3dc 65%,#c1c1ce); }
.dshm-record-landscape { position:absolute; inset:auto 0 0; height:33%; z-index:-1; pointer-events:none; overflow:hidden; }
.dshm-record-landscape::before,.dshm-record-landscape::after {
  content:""; position:absolute; inset:0; background:linear-gradient(180deg,#8994a6,#aaa9b5 85%);
}
.dshm-record-landscape::before {
  opacity:.37;
  clip-path:polygon(0 27%,4% 25%,7% 32%,11% 29%,17% 43%,21% 37%,27% 55%,32% 63%,38% 60%,49% 78%,58% 75%,68% 63%,76% 57%,80% 46%,84% 48%,91% 34%,96% 29%,100% 20%,100% 100%,0 100%);
}
.dshm-record-landscape::after {
  opacity:.29;
  clip-path:polygon(0 49%,5% 46%,9% 53%,12% 50%,16% 58%,20% 56%,26% 68%,32% 69%,39% 79%,47% 81%,57% 79%,68% 75%,73% 67%,81% 62%,85% 53%,90% 55%,95% 43%,100% 40%,100% 100%,0 100%);
}
.dshm-record-header { display:flex; align-items:center; justify-content:space-between; padding:16px clamp(18px,3cqw,44px) 2px; }
.dshm-record-header h1 { margin:0; display:flex; align-items:center; gap:9px; font-size:16px; letter-spacing:-.04em; font-weight:650; }
.dshm-record-header .dshm-iconbtn { width:36px; height:36px; border-radius:50%; }
.dshm-record-room {
  --record-disc-size:clamp(360px,min(44cqw,calc(100dvh - 250px)),560px);
  display:grid; align-items:center; max-width:1580px; margin:0 auto;
  padding:0 clamp(18px,2.8cqw,42px) 24px;
  grid-template-columns:minmax(0,1fr) var(--record-disc-size) minmax(0,1fr);
  grid-template-areas:". recent ." "library disc reco" "playground playground playground";
  gap:12px 14px;
}
.dshm-record-recent { grid-area:recent; display:grid; justify-items:center; min-width:0; gap:7px; }
.dshm-record-history,.dshm-record-label button {
  appearance:none; border:0; background:none; color:inherit; font:inherit; cursor:pointer; padding:3px 8px; border-radius:6px;
}
.dshm-record-history:hover,.dshm-record-label button:hover { background:#ffffff38; }
.dshm-record-history { font-weight:650; font-size:15px; }
.dshm-record-albums { display:flex; gap:clamp(5px,1cqw,13px); justify-content:center; padding-bottom:14px; }
.dshm-record-albums button {
  display:block; border:0; padding:0; background:transparent; border-radius:8px; cursor:pointer;
  box-shadow:0 4px 9px #34334227;
  transform:translateY(var(--record-album-y)) rotate(var(--record-album-angle));
  transition:translate .18s;
}
.dshm-record-albums button:hover,.dshm-record-albums button:focus-visible { translate:0 -4px; }
.dshm-record-muted { color:var(--record-muted); font-size:12px; }

.dshm-record-center { grid-area:disc; min-width:0; }
.dshm-record-disc {
  aspect-ratio:1; position:relative; isolation:isolate; overflow:hidden; box-sizing:border-box;
  color:#f7eee6; border:2px solid #f5dfc4; border-radius:50%;
  background:repeating-radial-gradient(circle,#ffffff08 0 1px,transparent 1px 4px),radial-gradient(circle,#2e3038,#202127 75%);
  box-shadow:0 0 0 1px #24252b,0 9px 28px #29262f42,inset 0 0 0 4px #15161a;
  --dsw-alias-label-primary:#f8ece3;
  --dsw-alias-label-secondary:#d9c9c1;
  --dsw-alias-label-tertiary:#bfb3b6;
  --dsw-alias-brand-primary:#f1c59d;
  --dsw-alias-brand-text:#f1c59d;
  --dsw-alias-bg-layer-1:#35343d;
  --dsw-alias-bg-layer-2:#504650;
  --dsw-alias-bg-layer-3:#6a5e60;
  --dsw-alias-border-l1:#efe0d52c;
  --dsw-alias-border-l2:#efe0d545;
  --dsw-alias-interactive-bg-hover:#fff4e817;
  --dsw-alias-scrollbar-bg-l2:#d4bfa557;
  --dshm-love:#f1bd9b;
}
.dshm-record-sheen { position:absolute; inset:2px; z-index:-1; border-radius:50%; pointer-events:none; background:conic-gradient(from 47deg,transparent,#e4e6ff14 37deg,transparent 71deg 182deg,#fff3df1a 240deg,transparent 289deg); }
.dshm-record-disc[data-playing="true"] .dshm-record-sheen { animation:dshm-record-spin 38s linear infinite; }
@keyframes dshm-record-spin { to { transform:rotate(1turn); } }
.dshm-record-progress { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:1; }
.dshm-record-progress path { fill:none; stroke-linecap:round; }
.dshm-record-progress-track { stroke:#c7bdb36b; stroke-width:1.6; }
.dshm-record-progress-fill { stroke:var(--record-highlight); stroke-width:2.6; }
.dshm-record-progress-knob { fill:var(--record-highlight); stroke:#9a7052; stroke-width:1; }
.dshm-record-progress-input { stroke:transparent; stroke-width:15; pointer-events:stroke; cursor:pointer; touch-action:none; }
.dshm-record-progress-input:focus-visible { outline:none; stroke:#f3d6b644; }
.dshm-record-time { position:absolute; top:10%; width:100%; text-align:center; color:#e0d2c8; font-size:12px; font-variant-numeric:tabular-nums; }
.dshm-record-label { position:absolute; top:15%; inset-inline:16%; text-align:center; min-width:0; }
.dshm-record-label h2 { margin:0; font-size:clamp(16px,2cqw,26px); font-weight:620; letter-spacing:-.025em; }
.dshm-record-label button { max-width:100%; color:#d6c6bd; font-size:12px; }
.dshm-record-lyrics { position:absolute; inset:28% 13% 33%; min-height:0; display:flex; align-items:stretch; justify-content:center; }
.dshm-record-lyrics .dshm-lyrics { width:100%; min-height:0; margin:0; padding:0; border:0; color:inherit; background:none; box-shadow:none; text-align:center; }
.dshm-record-lyrics .dshm-lyrics-head { justify-content:center; flex-wrap:wrap; padding:0; font-size:10px; opacity:.8; }
.dshm-record-lyrics .dshm-lyrics-head > .dshm-lyrics-hint { display:none; }
.dshm-record-lyrics .dshm-lyrics-scroll { min-height:0; padding:10px 5px; }
.dshm-record-lyrics .dshm-lyric-line { font-size:clamp(12px,1.35cqw,17px); line-height:1.4; text-align:center; border-left:0; padding:6px 4px; }
.dshm-record-lyrics .dshm-lyric-line-active { color:#ffe0bb; background:transparent; font-weight:650; font-size:clamp(14px,1.7cqw,22px); }
.dshm-record-lyrics .dshm-plain-lyrics { min-height:0; overflow:auto; }
.dshm-record-lyrics .dshm-lyrics-hint { margin:auto; color:#d4c5bf; }
.dshm-record-lyrics .dshm-lyricsfix-open { font-size:10px; padding:2px 8px; border-color:rgba(255,255,255,.25); background:rgba(0,0,0,.18); color:#ead9cf; margin-left:0; }
.dshm-record-lyrics .dshm-lyricsfix-open:hover:not(:disabled) { background:rgba(0,0,0,.32); color:#fff; }
.dshm-record-lyrics .dshm-source-chip { font-size:10px; color:#d4c5bf; background:rgba(0,0,0,.18); border-color:rgba(255,255,255,.2); }
.dshm-record-lyrics .dshm-source-chip-picked { color:#ffe0bb; border-color:rgba(255,224,187,.5); }
.dshm-record-lyrics .dshm-lyrics-empty .dshm-chipbtn { font-size:11px; border-color:rgba(255,255,255,.25); background:rgba(0,0,0,.18); color:#ead9cf; }
.dshm-record-idle,.dshm-record-error { align-self:center; display:grid; place-items:center; gap:9px; text-align:center; }
.dshm-record-idle { color:#e2c8b3; }
.dshm-record-error { color:#ffd0bd; overflow-wrap:anywhere; }
.dshm-record-transport,.dshm-record-utilities { position:absolute; inset-inline:0; display:flex; align-items:center; justify-content:center; gap:clamp(4px,1cqw,15px); }
.dshm-record-transport { bottom:18%; }
.dshm-record-transport :is(button:first-child,button:last-child) { translate:0 -10px; }
.dshm-record-transport :is(button:nth-child(2),button:nth-last-child(2)) { translate:0 -3px; }
.dshm-record-transport .dshm-record-play {
  width:clamp(38px,4.3cqw,56px); height:clamp(38px,4.3cqw,56px);
  border:1px solid #f1cfab; border-radius:50%; color:#ffe6cb; background:#17171e;
}
.dshm-record-transport .dshm-record-play:hover { background:#3c3439; }
.dshm-record-utilities { bottom:7%; gap:3px; }
.dshm-record-utilities .dshm-slider { flex:0 0 clamp(44px,8cqw,100px); }

.dshm-record-wing { display:grid; align-self:stretch; min-width:0; grid-template-rows:minmax(64px,1fr) auto minmax(64px,1fr); }
.dshm-record-wing[data-side="left"] { grid-area:library; }
.dshm-record-wing[data-side="right"] { grid-area:reco; }
.dshm-record-wing-head,.dshm-record-wing-foot { min-width:0; text-align:center; }
.dshm-record-wing-head { align-self:end; padding-bottom:10px; }
.dshm-record-wing-head h2 { margin:0 0 9px; font-size:18px; letter-spacing:.035em; font-weight:650; }
.dshm-record-wing-foot { align-self:start; padding-top:10px; display:flex; justify-content:center; align-items:center; flex-wrap:wrap; gap:5px; }
.dshm-record-wing-foot .dshm-record-notice { flex-basis:100%; }
.dshm-record-switch {
  display:inline-flex; max-width:100%; align-items:center; border:1px solid #5d525c21;
  border-radius:999px; background:#fff9f143; padding:2px; box-sizing:border-box;
}
.dshm-record-switch button {
  min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  appearance:none; border:0; border-radius:999px; padding:5px clamp(6px,.85cqw,14px);
  color:var(--record-muted); font:inherit; font-size:12px; background:transparent; cursor:pointer;
}
.dshm-record-switch button[aria-pressed="true"] { background:#e9cbb7; color:#4b3022; font-weight:650; }
.dshm-record-switch button:hover { background:#f2dbcd; }
.dshm-record-arc { box-sizing:border-box; min-height:156px; display:grid; align-content:center; grid-auto-rows:var(--record-row-height); min-width:0; }
.dshm-record-arc[data-side="left"] { padding-inline:0 calc(var(--record-orbit-gutter) - 14px); }
.dshm-record-arc[data-side="right"] { padding-inline:calc(var(--record-orbit-gutter) - 14px) 0; }
.dshm-record-arc-row { display:flex; align-items:center; min-width:0; transform:translateX(var(--record-row-x)); }
.dshm-record-arc-row > :is(.dshm-row,.dshm-srow,.dshm-arow) {
  box-sizing:border-box; width:100%; min-width:0; padding:5px 7px; border-radius:9px;
  border:0; background:transparent; gap:7px;
}
.dshm-record-arc-row > :is(.dshm-row,.dshm-srow,.dshm-arow):hover { background:#fffaf79c; }
.dshm-record-arc-row > .dshm-row-current { background:#b5866645; }
.dshm-record-arc-row :is(.dshm-row-title,.dshm-srow-title) { font-size:13px; }
.dshm-record-arc-row :is(.dshm-row-sub,.dshm-srow-sub) { font-size:11px; }
.dshm-record-arc-row :is(.dshm-row-dur,.dshm-src-chips,.dshm-row-add-slot) { display:none; }
.dshm-record-arc-row :is(.dshm-row-tail,.dshm-srow-tail) { gap:0; opacity:1; }
.dshm-record-arc-row :is(.dshm-row-tail,.dshm-srow-tail) button { width:24px; }
.dshm-record-wing > .dshm-record-muted { display:grid; place-items:center; min-height:156px; margin:0; text-align:center; }
.dshm-record-playground { grid-area:playground; justify-self:center; min-width:0; text-align:center; margin-top:8px; }
.dshm-record-playground div,.dshm-record-playground ul { display:flex; flex-wrap:wrap; align-items:center; justify-content:center; gap:8px; }
.dshm-record-playground strong { font-size:14px; font-weight:650; }
.dshm-record-playground div span { color:var(--record-accent); background:#f4e1d2ad; border-radius:20px; padding:3px 8px; font-size:11px; }
.dshm-record-playground ul { margin:7px 0 0; padding:0; list-style:none; color:var(--record-muted); font-size:12px; gap:4px 0; }
.dshm-record-playground li + li::before { content:"·"; padding-inline:9px; color:#695b5a; }

.dshm-record-scrim {
  position:absolute; z-index:3; inset:0; display:grid; place-items:center; padding:16px;
  background:#25253043; backdrop-filter:blur(4px);
}
.dshm-record-sheet {
  box-sizing:border-box; width:min(1020px,100%); height:min(720px,100%); min-height:0;
  display:flex; flex-direction:column; border-radius:19px;
  background:var(--dsw-alias-bg-base); border:1px solid var(--dsw-alias-border-l1);
  box-shadow:0 20px 70px #25263055; overflow:hidden; container-type:inline-size;
}
.dshm-record-sheet > header { flex:none; display:flex; align-items:center; justify-content:space-between; padding:10px 17px; border-bottom:1px solid var(--dsw-alias-border-l1); }
.dshm-record-sheet > header h2 { margin:0; font-size:16px; }
.dshm-record-sheet-content { display:flex; flex-direction:column; flex:1; min-height:0; overflow:auto; }
.dshm-record-sheet-content > .dshm-settings { flex:1; min-height:0; height:auto; }
.dshm-record-sheet-content:focus { outline:none!important; }

@container (max-width:1020px) {
  .dshm-record-room {
    --record-disc-size:clamp(300px,62cqw,510px);
    grid-template-columns:repeat(2,minmax(0,1fr));
    grid-template-areas:"recent recent" "disc disc" "library reco" "playground playground";
    row-gap:18px;
  }
  .dshm-record-center { width:var(--record-disc-size); max-width:100%; justify-self:center; }
  .dshm-record-wing { grid-template-rows:auto 1fr auto; align-self:start; }
  .dshm-record-arc[data-side] { padding:0; }
  .dshm-record-arc-row { transform:none; }
}
@container (max-width:590px) {
  .dshm-record-room {
    grid-template-columns:minmax(0,1fr);
    grid-template-areas:"recent" "disc" "library" "reco" "playground";
    --record-disc-size:min(100%,420px);
  }
  .dshm-record-albums .dshm-tile { width:clamp(30px,10cqw,40px)!important; height:clamp(30px,10cqw,40px)!important; }
  .dshm-record-utilities :is(.dshm-iconbtn,.dshm-like-btn) { width:25px; }
  .dshm-record-scrim { padding:6px; }
}
@media (prefers-reduced-motion:reduce) {
  .dshm-record-disc[data-playing="true"] .dshm-record-sheen { animation:none; }
  .dshm-record-albums button { transition:none; }
}

`;

    /* ================================================================
     * 5. Host API (same-origin HTTP, agreed contract with the Host half)
     * ================================================================ */
    function createHostApi(t) {
      /* Taste is a soft bias; unknown values are ignored by the host. */
      function tasteQuery(taste) {
        if (!taste || typeof taste !== 'object') return '';
        const genres = (taste.genres || []).filter(Boolean);
        const languages = (taste.languages || []).filter(Boolean);
        const parts = [];
        if (genres.length) parts.push('genres=' + encodeURIComponent(genres.join(',')));
        if (languages.length) parts.push('languages=' + encodeURIComponent(languages.join(',')));
        return parts.length ? '?' + parts.join('&') : '';
      }
      /* Same taste payload for POST bodies (per-column refresh). */
      function tasteBody(taste) {
        if (!taste || typeof taste !== 'object') return {};
        const genres = (taste.genres || []).filter(Boolean);
        const languages = (taste.languages || []).filter(Boolean);
        const body = {};
        if (genres.length) body.genres = genres;
        if (languages.length) body.languages = languages;
        return body;
      }

      async function request(path, options) {
        let res;
        try {
          res = await fetch(resolveUrl(path), options);
        } catch {
          throw new Error(t('networkError'));
        }
        if (!res.ok) {
          let message = 'HTTP ' + res.status;
          let body = null;
          try {
            body = await res.json();
            /* 修正歌词类接口的错误带中文说明（message），比错误码（error）更适合作提示 */
            if (body && typeof body.message === 'string' && body.message) message = body.message;
            else if (body && typeof body.error === 'string') message = body.error;
          } catch { /* non-JSON error body */ }
          const err = new Error(message);
          /* §3.16 第 4 步：把状态码和错误体捎上（stream-info 的 404 里带「为什么拿不到整首」的 case） */
          err.status = res.status;
          err.body = body && typeof body === 'object' ? body : null;
          throw err;
        }
        return res.json();
      }
      return {
        library: () => request('/dsh-music/api/library'),
        rescan: () => request('/dsh-music/api/rescan', { method: 'POST' }),
        /* §3.11 自动重扫：曲库版本（事件流不通时定时问）+ 主机那边的开关（<数据目录>/settings.json） */
        libraryVersion: () => request('/dsh-music/api/library/version'),
        settings: () => request('/dsh-music/api/settings'),
        /* §3.14 有新版本了：上次的检查结果（不发请求）/ 现在查一次 */
        updateCheck: () => request('/dsh-music/api/update-check'),
        updateCheckRun: () => request('/dsh-music/api/update-check/check', { method: 'POST' }),
        setSettings: (patch) => request('/dsh-music/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch || {}) }),
        lyrics: (trackId, refresh) => request('/dsh-music/api/lyrics?track=' + encodeURIComponent(trackId) + (refresh ? '&refresh=1' : '')),
        /* 0.8.23 歌词反馈与修正：候选清单 / 选一版 / 手动粘贴 / 恢复自动 / 只反馈 */
        lyricsCandidates: (trackId) => request('/dsh-music/api/lyrics/candidates?track=' + encodeURIComponent(trackId)),
        lyricsPick: (trackId, candidate, feedback) => request('/dsh-music/api/lyrics/pick', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, candidate, reason: feedback?.reason, note: feedback?.note }) }),
        lyricsEdit: (trackId, body) => request('/dsh-music/api/lyrics/edit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, text: body?.text, instrumental: body?.instrumental, reason: body?.reason, note: body?.note }) }),
        lyricsReset: (trackId, feedback) => request('/dsh-music/api/lyrics/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, reason: feedback?.reason, note: feedback?.note }) }),
        lyricsFeedback: (trackId, feedback) => request('/dsh-music/api/lyrics/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: trackId, reason: feedback?.reason, note: feedback?.note }) }),
        artist: (name) => request('/dsh-music/api/artist?name=' + encodeURIComponent(name)),
        artistImage: (name) => request('/dsh-music/api/reco/artist-image?name=' + encodeURIComponent(name)),
        recoSections: (taste) => request('/dsh-music/api/reco/sections' + tasteQuery(taste)),
        recoSectionsRefresh: (axis, taste) => request('/dsh-music/api/reco/sections/refresh', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({ axis }, tasteBody(taste))),
        }),
        deleteTrack: (trackId, confirm) => request('/dsh-music/api/library/delete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackId, confirm: !!confirm }),
        }),
        revealTrack: (trackId) => request('/dsh-music/api/library/reveal', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackId }),
        }),
        /* 回收站：列表 / 还原（主机还原后重扫）/ 彻底删除（confirm 由弹窗二次确认后才带） */
        trashList: () => request('/dsh-music/api/library/trash'),
        trashRestore: (id) => request('/dsh-music/api/library/trash/restore', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id }),
        }),
        trashPurge: (id) => request('/dsh-music/api/library/trash/purge', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, confirm: true }),
        }),
        reco: (taste) => request('/dsh-music/api/reco' + tasteQuery(taste)),
        recoStatus: () => request('/dsh-music/api/reco/status'),
        /* opts.front：运行中也接收，并置顶到待下载列表顶部（用户点了想先听的歌） */
        download: (items, opts) => request('/dsh-music/api/download', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts && opts.front ? { items, front: true } : { items }),
        }),
        downloadStatus: () => request('/dsh-music/api/download/status'),
        /* 十八期：喜欢列表「一键入库」任务（主机逐首核实音源 → 成批交给下载管线）；body: { keys, all, front, limit } */
        ingestStart: (body) => request('/dsh-music/api/liked/ingest', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        ingestStatus: () => request('/dsh-music/api/liked/ingest/status'),
        ingestCancel: () => request('/dsh-music/api/liked/ingest/cancel', { method: 'POST' }),
        /* 十九期·停止：取消下载队列里还没下载完的（keys = 指定喜欢条目；all = 全部） */
        downloadCancel: (body) => request('/dsh-music/api/download/cancel', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        sync: () => request('/dsh-music/api/sync', { method: 'POST' }),
        syncStatus: () => request('/dsh-music/api/sync/status'),
        syncAvailability: (refresh) => request('/dsh-music/api/sync/availability' + (refresh ? '?refresh=1' : '')),
        syncAuthorize: () => request('/dsh-music/api/sync/authorize', { method: 'POST' }),
        syncAuthorizeCancel: () => request('/dsh-music/api/sync/authorize/cancel', { method: 'POST' }),
        history: (limit) => request('/dsh-music/api/history?limit=' + (limit || 50)),
        historyStats: () => request('/dsh-music/api/history/stats'),
        /* 三十三期：歌单（曲库内智能歌单 + 手动歌单）。generate 的 body = { query, durationMin, language, maxPerArtist, exploreRatio, excludeArtists } */
        playlists: () => request('/dsh-music/api/playlists'),
        playlist: (id) => request('/dsh-music/api/playlists/' + encodeURIComponent(id)),
        playlistGenerate: (body) => request('/dsh-music/api/playlists/generate', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        playlistCreate: (body) => request('/dsh-music/api/playlists', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        playlistRename: (id, title) => request('/dsh-music/api/playlists/' + encodeURIComponent(id), {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }),
        }),
        playlistRemove: (id) => request('/dsh-music/api/playlists/' + encodeURIComponent(id), { method: 'DELETE' }),
        /* 三十四期：手动歌单成员——加曲库曲目（trackIds 数组或单个）/ 移除一首；都返回更新后的完整歌单 */
        playlistAdd: (id, trackIds) => request('/dsh-music/api/playlists/' + encodeURIComponent(id) + '/items', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trackIds }),
        }),
        playlistRemoveTrack: (id, trackId) => request('/dsh-music/api/playlists/' + encodeURIComponent(id) + '/items/' + encodeURIComponent(trackId), { method: 'DELETE' }),
        onboardingState: () => request('/dsh-music/api/onboarding/state'),
        onboardingComplete: (payload) => request('/dsh-music/api/onboarding/complete', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}),
        }),
        librarySearch: (q, type) => request('/dsh-music/api/library/search?q=' + encodeURIComponent(q) + '&type=' + (type || 'song')),
        /* 十七期：导入曲目音源匹配（主机端结构化 MB 查询链 + 偏好原版评分 + 核实留档）；pick = 用户在候选里选定 */
        matchTrack: (body) => request('/dsh-music/api/library/match', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
        }),
        recoStyle: (q) => request('/dsh-music/api/reco/style?q=' + encodeURIComponent(q)),
        recoArtist: (name) => request('/dsh-music/api/reco/artist?name=' + encodeURIComponent(name)),
        /* §3.2 重启续播：读回上次的播放状态（窗口一开就恢复）；opts.keepalive = 关页前的最后一报 */
        playbackState: () => request('/dsh-music/api/playback'),
        playback: (patch, opts) => request('/dsh-music/api/playback', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch), keepalive: !!(opts && opts.keepalive),
        }),
        playbackNext: (trackId) => request('/dsh-music/api/playback/next?trackId=' + encodeURIComponent(trackId || '')),
        like: (body) => request('/dsh-music/api/library/like', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        likes: () => request('/dsh-music/api/library/likes'),
        dislike: (body) => request('/dsh-music/api/library/dislike', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        dislikes: () => request('/dsh-music/api/library/dislikes'),
        /* 九期：取消喜欢名单（平台同步按它跳过）——列表 + 移出（忘记） */
        removed: () => request('/dsh-music/api/library/removed'),
        forgetRemoved: (body) => request('/dsh-music/api/library/removed/forget', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        taste: (trackId, artist, title) => request('/dsh-music/api/library/taste' + (trackId
          ? '?trackId=' + encodeURIComponent(trackId)
          : '?artist=' + encodeURIComponent(artist || '') + '&title=' + encodeURIComponent(title || ''))),
        preview: (body) => request('/dsh-music/api/library/preview', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        }),
        previewStatus: () => request('/dsh-music/api/library/preview/status'),
        /* 喜欢列表导入（网易云 / QQ 音乐，只读） */
        likedSyncStatus: () => request('/dsh-music/api/liked-sync/status'),
      /* §3.17 在线歌单（只读）：某个平台的歌单列表 / 某张歌单的曲目（每页 100 首） */
      onlinePlaylists: (provider) => request('/dsh-music/api/liked-sync/playlists?provider=' + encodeURIComponent(provider)),
      onlinePlaylistTracks: (provider, id, offset, limit) => request('/dsh-music/api/liked-sync/playlist-tracks?provider=' + encodeURIComponent(provider)
        + '&id=' + encodeURIComponent(id) + '&offset=' + (offset | 0) + '&limit=' + (limit | 0)),
      /* §3.5 模型点歌：长轮询取动作（wait 毫秒内没动作就挂着）、回执。cid 是这一扇窗口的固定标识（广播类动作同一扇只给一次） */
      controlPending: (wait, cid) => request('/dsh-music/api/control/pending?wait=' + (wait | 0) + '&cid=' + encodeURIComponent(cid || '')),
      controlResult: (id, result) => request('/dsh-music/api/control/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...result }),
      }),
      /* §3.6 说话 / 朗读时压低音量：主机登记簿现在的状态（窗口刚起来时对齐一次） */
      audioFocusStatus: () => request('/dsh-music/api/audio-focus/status'),
        likedSyncNeteaseQr: () => request('/dsh-music/api/liked-sync/netease/qr', { method: 'POST' }),
        likedSyncNeteaseQrPoll: (key) => request('/dsh-music/api/liked-sync/netease/qr/poll?key=' + encodeURIComponent(key || '')),
        likedSyncQqQr: () => request('/dsh-music/api/liked-sync/qq/qr', { method: 'POST' }),
        likedSyncQqQrPoll: (key) => request('/dsh-music/api/liked-sync/qq/qr/poll?key=' + encodeURIComponent(key || '')),
        likedSyncQqConnect: (cookie) => request('/dsh-music/api/liked-sync/qq/connect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie }),
        }),
        /* 0.8.25 汽水音乐：二维码内容由主机拼（官方 PC 扫码路由 url → 本地画；服务端 PNG 只兜底），轮询语义与网易云同码 */
        likedSyncQishuiQr: () => request('/dsh-music/api/liked-sync/qishui/qr', { method: 'POST' }),
        likedSyncQishuiQrPoll: (key) => request('/dsh-music/api/liked-sync/qishui/qr/poll?key=' + encodeURIComponent(key || '')),
        /* 已有登录态（如从别处拿到的 cookie）直接接入：主机校验 /luna/pc/me 后保存 */
        likedSyncQishuiConnect: (cookie) => request('/dsh-music/api/liked-sync/qishui/connect', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cookie }),
        }),
        likedSyncAction: (provider, action) => request('/dsh-music/api/liked-sync/' + encodeURIComponent(provider) + '/' + encodeURIComponent(action), { method: 'POST' }),
        /* 十九期：Apple Music 收藏 / 歌单（网页书签脚本 · macOS Music.app · 文件导入） */
        appleStatus: () => request('/dsh-music/api/apple-music/status'),
        applePlaylists: () => request('/dsh-music/api/apple-music/playlists'),
        appleSession: (kind, extra) => request('/dsh-music/api/apple-music/session', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ kind: kind || 'all' }, extra || {})),
        }),
        appleSync: (source, extra) => request('/dsh-music/api/apple-music/sync', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ source }, extra || {})),
        }),
        appleAction: (action) => request('/dsh-music/api/apple-music/' + encodeURIComponent(action), { method: 'POST' }),
        /* 0.8.29 取流对齐：向平台要临时播放地址（主机 stream.js；4 分钟地址缓存）。
         * 只查地址不取流——有流 → { ok: true, url, quality, preview, clipStartMs }；平台给不出整首（404）→
         * { ok: false, code: 'NO_STREAM', case, message }（§3.16 第 4 步：case 分地区没有 / 要 VIP / 要登录 / 平台没给，客户端据此出人话）。
         * 主机没带 case 的 404（老主机 / 路由没注册）也当 NO_STREAM：调用方回退到下载 / 入库。 */
        streamInfo: (provider, id, quality) => request('/dsh-music/stream-info?provider=' + encodeURIComponent(provider || '') + '&id=' + encodeURIComponent(id || '') + (quality ? '&quality=' + encodeURIComponent(quality) : '')).catch((err) => {
          if (err && err.status === 404) return err.body && err.body.code === 'NO_STREAM' ? err.body : { ok: false, code: 'NO_STREAM', case: 'no-audio' };
          throw err;
        }),
        /* §3.16 在线歌直接播：喜欢条目没有平台 id 时，主机按歌手 + 歌名到平台搜出播放 id */
        playSource: (key) => request('/dsh-music/api/library/play-source', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
        }),
      };
    }

    /* ================================================================
     * 6. Library store
     * ================================================================ */
    /* ── §3.11 自动重扫：曲库事件流 ─────────────────────────────────────
     * 曲库文件夹里放进新歌、改名、删除 → 主机（library-watch.js）扫完往 /dsh-music/api/events 推一条
     * `event: library`。这里不用 EventSource：桌面版页面在 dsh-app:// 下，那条路给不给 EventSource 用
     * 没有保证；统一走 fetch 流式读，和其它接口同一条转发路径。三道保险：
     *   ① 连上后 SSE_HELLO_TIMEOUT_MS 内一个字节都没收到 → 判定这条路把流攒着不放，退回定时问
     *      /dsh-music/api/library/version（只回两个数，不拖整份曲库）；
     *   ② 断了（主机重启 / 睡醒）按退避重连：1 秒起步、翻倍、封顶 SSE_RETRY_MAX_MS；连着 SSE_GIVE_UP 次连都连不上
     *      一个字节（或主机明确回「没有这条路由」）才死心，退回轮询；
     *   ③ SSE_STALE_MS 没收到任何字节（主机每 25 秒心跳一次）→ 这条连接多半已经死了，掐掉重连。
     * 事件只带「扫到第几版」：和手里的一样就不动，不一样才重拉列表。 */
    const SSE_HELLO_TIMEOUT_MS = 8000;
    const SSE_POLL_MS = 20000;
    const SSE_RETRY_MAX_MS = 30000;
    const SSE_GIVE_UP = 3;
    const SSE_STALE_MS = 70000;
    /* SSE 的一帧（空行之前的那几行）：只认 event / data 两栏；`:` 开头是注释（主机的心跳），没有 data 的帧等于没说 */
    function parseSseFrame(frame) {
      const lines = String(frame).split('\n');
      let event = 'message';
      const data = [];
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (line === '' || line.charAt(0) === ':') continue;
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? '' : line.slice(colon + 1);
        if (value.charAt(0) === ' ') value = value.slice(1);
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      return data.length ? { event, data: data.join('\n') } : null;
    }

    function createLibrary(api) {
      const store = createStore({ status: 'idle', tracks: [], error: null, scannedAt: 0 });
      let inflight = false;
      let rescanning = false; /* 正在拉的那一份是「重扫」的回包：它比任何事件都新，事件来了不用再排一次 */
      let again = false; /* 事件到了但正好有一份在拉：记一笔，拉完再拉一次（不然拉回来的还是旧名单，事件却白白过去） */
      async function load(rescan) {
        if (inflight) return;
        inflight = true;
        rescanning = !!rescan;
        store.set({ status: 'loading', error: null });
        try {
          const data = rescan ? await api.rescan() : await api.library();
          const tracks = Array.isArray(data && data.tracks) ? data.tracks : [];
          store.set({ status: 'ready', tracks, error: null, scannedAt: (data && data.scannedAt) || Date.now() });
        } catch (err) {
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          inflight = false;
          rescanning = false;
          if (again) { again = false; load(false); }
        }
      }
      /* 事件 / 轮询说「曲库有新版本了」：手里这份就是这一版 → 不动。正在拉的那一份是重扫的回包 → 比事件新，不动；
       * 正在拉的是普通的一份 → 可能比事件旧，拉完再拉一次。没有版本号（老主机 / 回包不对）→ 当没说。
       * 返回「算不算一次变化」，听的人据此决定要不要跟着刷新 */
      function noteVersion(data) {
        const at = data ? Number(data.scannedAt) : 0;
        if (!(at > 0)) return false;
        const cur = store.getSnapshot();
        if (cur.status === 'ready' && Number(cur.scannedAt) === at) return false;
        if (inflight) { if (!rescanning) again = true; } else load(false);
        return true;
      }
      /* 盯着主机的曲库事件流（见上面的说明）；stop 之后还能再 start。
       * onEvent(data, changed)：每来一条 library 事件调一次（changed = 曲库列表要不要重拉） */
      function watch({ onEvent, helloTimeoutMs = SSE_HELLO_TIMEOUT_MS, pollMs = SSE_POLL_MS, retryMaxMs = SSE_RETRY_MAX_MS, staleMs = SSE_STALE_MS } = {}) {
        let running = false;
        let mode = 'stream'; /* stream：事件流；poll：这条转发不放流，改定时问版本 */
        let ctrl = null; /* 当前这条连接的 AbortController */
        let gen = 0; /* 每掐断一次 +1：旧连接异步回来的人靠它认清自己已经过期 */
        let fails = 0; /* 连着几次连不上：决定退避多久 */
        let polls = 0; /* 轮询模式下问了几次：隔几次回头探一下事件流回来没有 */
        let retryId = 0; /* 退避等待的那只定时器 */
        const timers = new Set();
        const later = (fn, ms) => {
          const id = setTimeout(() => { timers.delete(id); if (retryId === id) retryId = 0; fn(); }, ms);
          timers.add(id);
          return id;
        };
        const clearTimers = () => { for (const id of timers) clearTimeout(id); timers.clear(); retryId = 0; };
        const heard = (data) => {
          const changed = noteVersion(data);
          if (onEvent) { try { onEvent(data, changed); } catch { /* 听的人出错不该弄断事件流 */ } }
        };
        /* 退避：头一次等 1 秒（不超过 retryMaxMs），连着失败一次翻一倍，到 retryMaxMs 封顶；连上收到字节 / 网络回来了就归零 */
        const backoff = () => Math.min(retryMaxMs, 1000 * Math.pow(2, Math.max(0, fails - 1)));
        const retry = () => {
          if (!running) return;
          retryId = later(() => { if (mode === 'poll') poll(); else connect(); }, backoff());
        };
        const toPoll = () => {
          if (mode === 'poll' || !running) return;
          mode = 'poll';
          gen += 1;
          if (ctrl) ctrl.abort();
          clearTimers();
          fails = 0;
          poll();
        };
        const poll = async () => {
          if (!running || mode !== 'poll') return;
          const my = gen;
          polls += 1;
          try {
            const data = await api.libraryVersion();
            if (my !== gen) return;
            fails = 0;
            heard(data);
          } catch { /* 主机没起来 / 断网：下一轮再问 */ }
          if (my !== gen || !running) return;
          if (polls % 3 === 0) { mode = 'stream'; connect(); return; } /* 隔两次问一次，回头探一下事件流 */
          later(poll, pollMs);
        };
        const connect = async () => {
          if (!running || mode !== 'stream') return;
          const my = gen;
          const Ctl = globalThis.AbortController;
          ctrl = Ctl ? new Ctl() : null;
          let gotByte = false;
          let staleId = 0;
          const watchdogId = later(() => { if (my === gen && !gotByte) toPoll(); }, helloTimeoutMs);
          const armStale = () => {
            clearTimeout(staleId); timers.delete(staleId);
            staleId = later(() => { if (my === gen) { gen += 1; if (ctrl) ctrl.abort(); retry(); } }, staleMs);
          };
          armStale();
          let reader = null;
          try {
            const res = await fetch(resolveUrl('/dsh-music/api/events'), { signal: ctrl ? ctrl.signal : undefined, cache: 'no-store', headers: { Accept: 'text/event-stream' } });
            if (my !== gen) return;
            if (!res || !res.ok || !res.body || typeof res.body.getReader !== 'function') throw new Error('events: no stream');
            reader = res.body.getReader();
            const Decoder = globalThis.TextDecoder;
            const decoder = Decoder ? new Decoder() : null;
            let buf = '';
            for (;;) {
              const step = await reader.read();
              if (my !== gen) return;
              if (step.done) break;
              if (step.value == null) continue;
              buf += (typeof step.value === 'string' ? step.value : decoder ? decoder.decode(step.value, { stream: true }) : String(step.value)).replace(/\r\n/g, '\n');
              if (!gotByte) { gotByte = true; fails = 0; clearTimeout(watchdogId); timers.delete(watchdogId); }
              armStale();
              let at = buf.indexOf('\n\n');
              while (at >= 0) {
                const frame = parseSseFrame(buf.slice(0, at));
                buf = buf.slice(at + 2);
                if (frame && frame.event === 'library') {
                  let data = null;
                  try { data = JSON.parse(frame.data); } catch { data = null; }
                  heard(data);
                }
                at = buf.indexOf('\n\n');
              }
            }
            throw new Error('events: closed');
          } catch (err) {
            if (my !== gen) return; /* 自己掐的（stop / 退回轮询 / 过期）：各走各的路 */
            gen += 1;
            clearTimers();
            if (ctrl) ctrl.abort();
            if (reader && reader.cancel) reader.cancel().catch(() => {});
            if (mode !== 'stream') return;
            /* 连上过、流又断了（主机重启 / 转发断了）：隔一小会儿重连，越连不上等得越久 */
            if (gotByte) { fails += 1; retry(); return; }
            fails += 1;
            /* 明确说「没有事件流」（老版本主机 404 / 集线器停了 503 / 回包根本不是流），或连着三次连都连不上一个字节 → 退回轮询 */
            if ((err && err.message) === 'events: no stream' || fails >= SSE_GIVE_UP) toPoll();
            else retry();
          }
        };
        /* 页面从后台回来 / 网络回来了：别干等退避，立刻试 */
        const kick = () => {
          if (!running || !retryId) return;
          clearTimeout(retryId); timers.delete(retryId); retryId = 0;
          fails = 0;
          if (mode === 'poll') poll(); else connect();
        };
        const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
        const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
        return {
          start() {
            if (running) return;
            running = true;
            if (hasDoc) document.addEventListener('visibilitychange', kick);
            if (hasWindow) window.addEventListener('online', kick);
            connect();
          },
          stop() {
            running = false;
            gen += 1;
            if (ctrl) ctrl.abort();
            clearTimers();
            if (hasDoc) document.removeEventListener('visibilitychange', kick);
            if (hasWindow) window.removeEventListener('online', kick);
          },
          stats() { return { mode, fails }; },
        };
      }
      async function remove(trackId, confirm) {
        await api.deleteTrack(trackId, confirm);
        await load(false);
      }
      /* 回收站：删掉的本地文件先挪到这里；还原后曲库重读一遍 */
      async function trashList() {
        const d = await api.trashList();
        return Array.isArray(d && d.items) ? d.items : [];
      }
      async function trashRestore(id) {
        await api.trashRestore(id);
        await load(false);
      }
      /* 外面刚拿到一份现成的曲库数据（播放器「重新扫描」的回包）：直接采用，不再多打一次接口 */
      function adopt(data) {
        const tracks = Array.isArray(data && data.tracks) ? data.tracks : null;
        if (!tracks) return false;
        store.set({ status: 'ready', tracks, error: null, scannedAt: (data && data.scannedAt) || Date.now() });
        return true;
      }
      return {
        source: store,
        load: () => load(false),
        rescan: () => load(true),
        /* §3.11：盯主机的曲库事件流，返回 { start, stop, stats } */
        watch,
        adopt,
        remove,
        reveal: (trackId) => api.revealTrack(trackId),
        trashList,
        trashRestore,
        trashPurge: (id) => api.trashPurge(id),
        /* 十七期：音源匹配（规则在主机 match.js）——返回 { hit, candidates, level, query } */
        matchTrack: (body) => (api.matchTrack ? api.matchTrack(body) : Promise.reject(new Error('match unavailable'))),
        /* 统一搜索：song+artist 两个口径并行，合并去重并打类型标签。 */
        searchRemote: async (q) => {
          const [song, artist] = await Promise.all([
            api.librarySearch(q, 'song').catch(() => ({ local: [], remote: [] })),
            api.librarySearch(q, 'artist').catch(() => ({ local: [], remote: [] })),
          ]);
          const localMap = new Map();
          for (const tr of [...((song && song.local) || []), ...((artist && artist.local) || [])]) {
            if (tr && tr.id && !localMap.has(tr.id)) localMap.set(tr.id, tr);
          }
          const remoteMap = new Map();
          for (const r of (song && song.remote) || []) {
            const k = 'song::' + normalizeZh(r && r.artist) + '::' + normalizeZh(r && r.title);
            if (!remoteMap.has(k)) remoteMap.set(k, { ...r, kind: 'song' });
          }
          for (const r of (artist && artist.remote) || []) {
            const k = 'artist::' + normalizeZh(r && (r.name || r.artist));
            if (!remoteMap.has(k)) remoteMap.set(k, { ...r, kind: 'artist' });
          }
          return { local: [...localMap.values()], remote: [...remoteMap.values()] };
        },
      };
    }

    /* §3.11 / §3.14：主机那边的开关（「曲库文件夹有变化时自动重扫」「自动检查新版本」），落在 <数据目录>/settings.json。
     * 面板启动读一次；点开关先改手里的一份再去存，存失败退回去（界面上看得见没存上）。 */
    function createSettingsService(api) {
      const store = createStore({ loaded: false, autoRescan: true, updateCheck: true, error: null });
      async function load() {
        try {
          const data = await api.settings();
          store.set({
            autoRescan: typeof (data && data.autoRescan) === 'boolean' ? data.autoRescan : true,
            updateCheck: typeof (data && data.updateCheck) === 'boolean' ? data.updateCheck : true,
            loaded: true, error: null,
          });
        } catch (err) {
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
      }
      async function set(patch) {
        const next = {};
        for (const key of Object.keys(patch || {})) if (typeof patch[key] === 'boolean') next[key] = patch[key];
        if (!Object.keys(next).length) return;
        const prev = store.getSnapshot();
        store.set({ ...next, error: null });
        try {
          const saved = await api.setSettings(next);
          if (saved && typeof saved === 'object') store.set(saved);
        } catch (err) {
          store.set({ ...prev, error: (err && err.message) || String(err) });
        }
      }
      return { source: store, load, set };
    }

    /* §3.14 有新版本了：主机查新版本的结果（<数据目录>/update-check.json）。设置页打开时读一次——重启先给上次的结果，
     * 「现在检查」才真的发请求（POST）。查败了安静不显示：离线的机器不打扰。 */
    function createUpdateService(api) {
      const store = createStore({ loaded: false, current: null, latest: null, at: 0, ok: false, source: null, error: null, hasUpdate: false, enabled: true, checking: false });
      let flying = null;
      const take = (data) => store.set({
        loaded: true,
        current: (data && data.current) || null,
        latest: (data && data.latest) || null,
        at: (data && data.at) || 0,
        ok: !!(data && data.ok),
        source: (data && data.source) || null,
        error: (data && data.error) || null,
        hasUpdate: !!(data && data.hasUpdate),
        enabled: !data || data.enabled !== false,
      });
      async function load() {
        try {
          take(await api.updateCheck());
        } catch (err) {
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
      }
      async function check() {
        if (flying) return flying;
        store.set({ checking: true });
        /* 查完把手里的结论交给调用方：面板据「成了 / 没成、有没有更新」说一声（合并进来的调用方拿到同一份） */
        flying = (async () => {
          try {
            take(await api.updateCheckRun());
          } catch (err) {
            store.set({ ok: false, error: (err && err.message) || String(err) });
          }
        })().finally(() => {
          flying = null;
          store.set({ checking: false });
        }).then(() => store.getSnapshot());
        return flying;
      }
      return { source: store, load, check };
    }

    /* ================================================================
     * 6b. Lyrics + artist services (S2; contract: host/metadata/CONTRACT.md)
     * ================================================================ */
    function createLyricsService(api) {
      const store = createStore({ trackId: null, status: 'idle', data: null, error: null });
      let inflightFor = null;
      async function load(trackId, opts) {
        const force = !!(opts && opts.force);
        if (!trackId || inflightFor === trackId) return;
        /* Mini player + now-playing panel both mount for the same track: keep
         * the ready/loading result instead of firing a second request.
         * force=true（「重新查找」）跳过这条短路，带 refresh=1 重走所有渠道。 */
        const cur = store.getSnapshot();
        if (!force && cur.trackId === trackId && (cur.status === 'ready' || cur.status === 'loading')) return;
        inflightFor = trackId;
        store.set({ trackId, status: 'loading', data: null, error: null });
        try {
          const data = await api.lyrics(trackId, force);
          if (store.getSnapshot().trackId !== trackId) return; // user moved on
          store.set({ status: 'ready', data });
        } catch (err) {
          if (store.getSnapshot().trackId !== trackId) return;
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          if (inflightFor === trackId) inflightFor = null;
        }
      }
      /* 0.8.23 修正：pick / edit / reset 成功后把新载荷直接塞进 store——播放栏和正在播放面板
       * 同时立刻刷新，不用再发一次 GET。trackId 已切走（用户换了歌）就只落盘不刷新。 */
      function apply(trackId, data) {
        /* 只有歌词载荷（带 trackId）才进 store；「只反馈」的 {ok:true} 不是歌词，不能把面板刷成空 */
        if (!data || data.error || !data.trackId) return;
        const cur = store.getSnapshot();
        if (cur.trackId !== trackId) return;
        store.set({ status: 'ready', data });
      }
      async function fix(trackId, kind, body) {
        const data = kind === 'pick' ? await api.lyricsPick(trackId, body && body.candidate, body)
          : kind === 'edit' ? await api.lyricsEdit(trackId, body)
            : kind === 'reset' ? await api.lyricsReset(trackId, body)
              : await api.lyricsFeedback(trackId, body);
        /* 主机拒收（400：这一版没取到歌词 / 文本解析不出歌词…）→ 统一抛 message，弹窗原样显示 */
        if (data && data.error) throw new Error(data.message || data.error);
        apply(trackId, data);
        return data;
      }
      return { source: store, load, candidates: (trackId) => api.lyricsCandidates(trackId), fix };
    }

    function createArtistService(api) {
      const store = createStore({ name: null, status: 'idle', data: null, error: null });
      let inflightFor = null;
      async function load(name) {
        if (!name || inflightFor === name) return;
        inflightFor = name;
        store.set({ name, status: 'loading', data: null, error: null });
        try {
          const data = await api.artist(name);
          if (store.getSnapshot().name !== name) return;
          store.set({ status: 'ready', data });
        } catch (err) {
          if (store.getSnapshot().name !== name) return;
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        } finally {
          if (inflightFor === name) inflightFor = null;
        }
      }
      return { source: store, load };
    }

    /* Artist page loader (v9): loads run to completion even when the user
     * navigates away, results are cached for the whole session (reopening is
     * instant) and every finished load is announced through lastReady so the
     * panel can toast "artist page ready" with a one-click shortcut. */
    function createArtistPageService(api) {
      const store = createStore({ pages: {}, loading: {}, lastReady: null, error: null });
      const pending = new Map();
      const keyOf = (name) => normalizeZh(name || '').trim();
      function load(name) {
        if (!name) return Promise.resolve(null);
        const key = keyOf(name);
        const snap = store.getSnapshot();
        if (snap.pages[key]) return Promise.resolve(snap.pages[key]);
        if (pending.has(key)) return pending.get(key);
        store.set({ loading: { ...store.getSnapshot().loading, [key]: true } });
        const p = api.recoArtist(name)
          .then((data) => {
            const cur = store.getSnapshot();
            store.set({
              pages: { ...cur.pages, [key]: data },
              loading: { ...cur.loading, [key]: false },
              error: null,
              lastReady: { name, key, at: Date.now() },
            });
            return data;
          })
          .catch((err) => {
            const cur = store.getSnapshot();
            store.set({ loading: { ...cur.loading, [key]: false }, error: (err && err.message) || String(err) });
            throw err;
          })
          .finally(() => { pending.delete(key); });
        pending.set(key, p);
        return p;
      }
      return { source: store, load, keyOf };
    }

    /* Artist portraits (batch 2, v6): one lightweight image lookup per name.
     * Requests are coalesced in a 150ms window and limited to 3 in flight, so a
     * page that renders 20 artist rows does not fire 20 parallel lookups.
     * Results live in an in-memory map (null = looked up, no image). */
    function createArtistImageService(api) {
      const store = createStore({ images: {} });
      const inflight = new Set();
      const queue = [];
      let timer = null;
      let active = 0;

      function keyOf(name) { return normalizeZh(name).trim(); }

      function pump() {
        while (active < 3 && queue.length) {
          const name = queue.shift();
          const key = keyOf(name);
          if (!key || inflight.has(key) || Object.prototype.hasOwnProperty.call(store.getSnapshot().images, key)) continue;
          inflight.add(key);
          active += 1;
          api.artistImage(name)
            .then((data) => {
              const url = (data && (data.thumbnailUrl || data.imageUrl)) || null;
              store.set({ images: { ...store.getSnapshot().images, [key]: url } });
            })
            .catch(() => { store.set({ images: { ...store.getSnapshot().images, [key]: null } }); })
            .finally(() => {
              inflight.delete(key);
              active -= 1;
              pump();
            });
        }
      }

      function request(name) {
        const key = keyOf(name);
        if (!key || inflight.has(key) || Object.prototype.hasOwnProperty.call(store.getSnapshot().images, key)) return;
        queue.push(name);
        if (!timer) timer = setTimeout(() => { timer = null; pump(); }, 150);
      }

      function reset() { queue.length = 0; if (timer) { clearTimeout(timer); timer = null; } }

      return { source: store, request, reset };
    }

    /* First-run onboarding state (v7): whether the welcome flow was completed,
     * the starter-library provisioning progress, and the taste profile. */
    function createOnboardingService(api) {
      const store = createStore({ status: 'idle', completed: null, mode: null, libraryConfigured: false, libraryPath: null, starter: null, taste: null, error: null });
      let timer = null;
      async function load() {
        try {
          const data = await api.onboardingState();
          const starter = (data && (data.starter || data.starterLibrary)) || null;
          store.set({
            status: 'ready', completed: !!(data && data.completed),
            mode: (data && data.mode) || null,
            libraryConfigured: !!(data && data.libraryConfigured),
            libraryPath: (data && data.libraryPath) || null,
            starter, taste: (data && (data.taste || data.prefs)) || null, error: null,
          });
          return data;
        } catch (err) {
          store.set({ status: 'error', error: (err && err.message) || String(err) });
          return null;
        }
      }
      async function complete(payload) {
        await api.onboardingComplete(payload);
        writePrefs({
          taste: (payload && payload.taste) || null,
          libraryMode: (payload && payload.libraryMode) || null,
        });
        store.set({ completed: true, taste: (payload && payload.taste) || null });
        pollStarter();
      }
      function pollStarter() {
        if (timer) return;
        const tick = async () => {
          const data = await load();
          const st = data && ((data.starter || data.starterLibrary) || null);
          if (!st || st.status !== 'downloading') { timer = null; return; }
          timer = setTimeout(tick, 1500);
        };
        timer = setTimeout(tick, 800);
      }
      function dispose() { if (timer) { clearTimeout(timer); timer = null; } }
      return { source: store, load, complete, pollStarter, dispose };
    }

    /* ================================================================
     * 6c. S3 services: recommendations / downloads / sync / history
     * ================================================================ */
    function createRecoService(api) {
      const store = createStore({
        status: 'idle', items: [], sections: null, generatedAt: 0, stats: null, error: null, bootstrapNote: null,
        fromCache: { today: false, artist: false, new: false },
        refreshing: { today: false, artist: false, new: false },
        refreshError: null, refreshBusy: false,
      });
      let inflight = false;
      async function pollUntilIdle() {
        for (;;) {
          try {
            const s = await api.recoStatus();
            if (!s || !s.running) return s || null;
          } catch { return null; }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      async function generate() {
        if (inflight) return;
        inflight = true;
        store.set({ status: 'generating', error: null });
        try {
          const data = await api.reco(readPrefs().taste || null);
          const nextItems = (data && data.items) || [];
          const prev = store.getSnapshot();
          const nextSections = prev.sections
            ? { ...prev.sections, today: nextItems }
            : null;
          store.set({
            status: 'ready', items: nextItems, sections: nextSections,
            generatedAt: (data && data.generatedAt) || Date.now(),
            stats: (data && data.stats) || null,
            bootstrapNote: data && data.bootstrap ? (data.note || null) : null,
            fromCache: { ...(prev.fromCache || { today: false, artist: false, new: false }), today: false },
          });
        } catch (err) {
          const msg = (err && err.message) || String(err);
          // BUSY (409): someone else is generating — follow the status endpoint.
          if (msg.indexOf('409') >= 0 || msg.indexOf('生成中') >= 0 || msg.indexOf('正在生成') >= 0) {
            const s = await pollUntilIdle();
            if (s && s.items && s.items.length) {
              const prev = store.getSnapshot();
              const nextSections = prev.sections ? { ...prev.sections, today: s.items } : null;
              store.set({ status: 'ready', items: s.items, sections: nextSections, generatedAt: s.generatedAt || Date.now(), stats: s.stats || null });
            } else {
              store.set({ status: 'error', error: msg });
            }
          } else {
            store.set({ status: 'error', error: msg });
          }
        } finally {
          inflight = false;
        }
      }
      async function loadSections() {
        if (!api.recoSections) return false;
        try {
          const data = await api.recoSections(readPrefs().taste || null);
          if (!data) return false;
          const sections = {
            today: data.today || [],
            artist: data.artist || [],
            new: data.new || data['new'] || [],
          };
          if (!sections.today.length && !sections.artist.length && !sections.new.length) return false;
          store.set({
            status: 'ready', sections, items: sections.today, generatedAt: data.generatedAt || Date.now(),
            error: null, bootstrapNote: data.exploreOnly ? (data.note || null) : null,
            fromCache: (data && data.fromCache) || { today: false, artist: false, new: false },
            refreshError: null, refreshBusy: false,
          });
          return true;
        } catch { return false; }
      }
      async function load() {
        if (inflight || store.getSnapshot().status === 'generating') return;
        if (await loadSections()) return;
        try {
          const s = await api.recoStatus();
          if (s && s.running) { generate(); return; }
          if (s && s.items && s.items.length) {
            store.set({ status: 'ready', items: s.items, generatedAt: s.generatedAt || Date.now(), stats: s.stats || null });
          }
        } catch { /* keep empty CTA; user can still generate */ }
      }
      /* Per-column "recompute this column only" (十期). The Host keeps the
       * three-column daily snapshot and only regenerates the requested axis,
       * reusing the rest, so the other two columns never flicker. */
      const AXES = ['today', 'artist', 'new'];
      async function refresh(axis) {
        if (AXES.indexOf(axis) < 0 || !api.recoSectionsRefresh) return;
        const cur = store.getSnapshot();
        if (cur.refreshing[axis]) return;
        store.set({ refreshing: Object.assign({}, cur.refreshing, { [axis]: true }), refreshError: null, refreshBusy: false });
        try {
          const data = await api.recoSectionsRefresh(axis, readPrefs().taste || null);
          const prev = store.getSnapshot();
          const base = prev.sections || { today: [], artist: [], new: [] };
          const sections = {
            today: (data && data.today) || base.today || [],
            artist: (data && data.artist) || base.artist || [],
            new: (data && (data['new'] || data.newColumn)) || base['new'] || [],
          };
          store.set({
            status: 'ready', sections, items: sections.today, error: null,
            generatedAt: (data && data.generatedAt) || prev.generatedAt,
            fromCache: (data && data.fromCache) || prev.fromCache,
            refreshing: Object.assign({}, prev.refreshing, { [axis]: false }),
            refreshError: null, refreshBusy: false,
          });
        } catch (err) {
          const msg = (err && err.message) || String(err);
          const busy = /409|正在|生成中/.test(msg);
          const prev = store.getSnapshot();
          store.set({
            refreshing: Object.assign({}, prev.refreshing, { [axis]: false }),
            refreshError: busy ? 'busy' : msg, refreshBusy: busy,
          });
        }
      }
      return { source: store, generate, load, refresh, searchStyle: (q) => api.recoStyle(q), artistPage: (name) => api.recoArtist(name) };
    }

    function createDownloadService(api, onSynced) {
      /* matching：客户端当场核实音源的行（点歌 / 行尾「入库」），让"点了之后正在发生什么"在浮层里立刻可见；
       * 只保留 checking / none / error 三种（queued 的会出现在下载列表里，不重复）。 */
      const store = createStore({ running: false, total: 0, done: 0, items: [], error: null, finishedAt: 0, matching: [] });
      let timer = null;
      let idleTimer = null;
      let lastSig = '';
      let onVisible = null;
      let lastSyncedSig = '';
      let matchSeq = 0;
      function matchBegin(item, { front = false } = {}) {
        matchSeq += 1
        const id = 'm' + matchSeq
        const row = { id, key: (item && item.key) || null, artist: (item && item.artist) || '', title: (item && item.title) || '', status: 'checking', note: null, front: !!front }
        store.set({ matching: [...store.getSnapshot().matching.filter((r) => r.status === 'checking'), row] })
        return id
      }
      function matchEnd(id, status, note) {
        const cur = store.getSnapshot().matching
        const row = cur.find((r) => r.id === id)
        if (!row) return
        const next = status === 'queued' ? cur.filter((r) => r.id !== id) : cur.map((r) => (r.id === id ? { ...r, status, note: note || null } : r))
        store.set({ matching: next })
        if (status !== 'queued' && typeof setTimeout === 'function') {
          setTimeout(() => {
            const still = store.getSnapshot().matching.find((r) => r.id === id)
            if (still && still.status === status) store.set({ matching: store.getSnapshot().matching.filter((r) => r.id !== id) })
          }, 12000)
        }
      }
      function notifySynced(s, force) {
        if (typeof onSynced !== 'function' || !s) return;
        const items = Array.isArray(s.items) ? s.items : [];
        const okSig = (s.runId || '') + '|' + items
          .filter((it) => it && (it.status === 'ok' || it.status === 'skip'))
          .map((it) => (it.trackId || (it.artist + '::' + it.title)))
          .join(',');
        if (force || (okSig !== lastSyncedSig && items.some((it) => it && (it.status === 'ok' || it.status === 'skip')))) {
          lastSyncedSig = okSig;
          onSynced(s);
        }
      }
      async function refresh(silentIfSame) {
        try {
          const s = await api.downloadStatus();
          const items = Array.isArray(s.items) ? s.items : [];
          /* 空闲复查（silentIfSame）：快照没变就不动 store，免得每 30 s 白重渲染一次浮层 */
          const sig = [s.runId || '', s.running ? 1 : 0, s.total || 0, s.done || 0, s.error || '', s.finishedAt || 0, items.length,
            items.filter((it) => it && (it.status === 'downloading' || it.status === 'pending')).length].join('|');
          if (silentIfSame && sig === lastSig) return s;
          lastSig = sig;
          /* 0.8.12：主机快照的 error（如"下载管线无法启动：取得管线锁失败"）要进 UI，不然队列"已结束"却全是待下载、没有任何解释 */
          store.set({ running: !!s.running, total: s.total || 0, done: s.done || 0, items, error: s.error || null });
          notifySynced(s, false);
          return s;
        } catch { return null; }
      }
      function poll() {
        if (timer) return;
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        const tick = async () => {
          const s = await refresh();
          if (s && !s.running) {
            timer = null;
            if (s.total > 0) {
              store.set({ finishedAt: Date.now() });
              notifySynced(s, true);
            }
            scheduleIdle(30000);
            return;
          }
          /* 取不到状态（主机重启 / 插件重载中）：3 s 后再试，不放弃——重载后主机会自动续跑，这边要接上 */
          timer = setTimeout(tick, s ? 1500 : 3000);
        };
        tick();
      }
      /* 0.8.12：空闲时低频复查主机队列。以前只在"本页面发起过下载"时轮询，主机重启 / 插件重载后由主机自动续跑的队列
       * （或别的入口发起的批次）在页面上永远看不见——浮层写「已结束 · 全部 0 首已入库」，其实主机正一首首往下下。
       * 空闲每 30 s 查一次；取不到状态 3 s 后再试；页面不可见时不查，切回来立刻查。 */
      function scheduleIdle(ms) {
        if (idleTimer || timer) return;
        idleTimer = setTimeout(async () => {
          idleTimer = null;
          if (timer) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') { scheduleIdle(30000); return; }
          const s = await refresh(true);
          if (s && s.running) { poll(); return; }
          scheduleIdle(s ? 30000 : 3000);
        }, ms);
      }
      async function start(items, opts) {
        try {
          await api.download(items, opts);
          store.set({ error: null, finishedAt: 0 });
        } catch (err) {
          store.set({ error: (err && err.message) || String(err) });
          return false;
        }
        poll();
        return true;
      }
      async function warm() {
        if (!onVisible && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          onVisible = () => { if (document.visibilityState === 'visible') scheduleIdle(0); };
          document.addEventListener('visibilitychange', onVisible);
        }
        const s = await refresh();
        if (s && s.running) { poll(); return; }
        scheduleIdle(s ? 30000 : 3000);
      }
      /* 十九期·停止：取消还没下载完的（{ keys } 只取消这些喜欢条目 / { all: true } 全部）；主机回整份状态，顺手刷新 */
      async function cancel(body) {
        try {
          const s = await api.downloadCancel(body);
          if (s && typeof s === 'object' && Array.isArray(s.items)) {
            store.set({ running: !!s.running, total: s.total || 0, done: s.done || 0, items: s.items, error: s.error || null });
            if (s.running) poll();
          } else await refresh();
          return s;
        } catch (err) { return null; }
      }
      function dispose() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
        if (onVisible && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
        onVisible = null;
      }
      return { source: store, start, warm, cancel, refresh, dispose, matchBegin, matchEnd };
    }

    /* ================================================================
     * 6d-3. 一键入库任务服务：主机 ingest.js 的镜像——start 后轮询状态（1.5s），done 有变化就刷「我喜欢」/曲库
     *       （找到的行亮起、下载完的直接能播）。store 字段与主机 status() 同名：running/runId/total/done/found/none/
     *       failed/skipped/queued/pending/items/error/startedAt/finishedAt/cancelled
     * ================================================================ */
    function createIngestService(api, onChange) {
      const idle = { running: false, runId: null, total: 0, done: 0, found: 0, none: 0, failed: 0, skipped: 0, queued: 0, pending: 0, items: [], error: null, startedAt: null, finishedAt: null, cancelled: false };
      const store = createStore({ ...idle });
      let timer = null;
      let lastDone = -1;
      function apply(s) {
        if (!s || typeof s !== 'object') return
        store.set({
          running: !!s.running, runId: s.runId || null, total: s.total || 0, done: s.done || 0, found: s.found || 0, none: s.none || 0,
          failed: s.failed || 0, skipped: s.skipped || 0, queued: s.queued || 0, pending: s.pending || 0,
          items: Array.isArray(s.items) ? s.items : [], error: s.error || null, startedAt: s.startedAt || null, finishedAt: s.finishedAt || null,
          cancelled: !!s.cancelled,
        })
      }
      async function refresh() {
        try { const s = await api.ingestStatus(); apply(s); return s } catch { return null }
      }
      function poll() {
        if (timer) return
        const tick = async () => {
          const s = await refresh()
          const done = s ? (s.done || 0) : lastDone
          if (s && (done !== lastDone || !s.running)) { lastDone = done; if (typeof onChange === 'function') onChange(s) }
          if (!s || !s.running) { timer = null; return }
          timer = setTimeout(tick, 1500)
        }
        tick()
      }
      async function start(body) {
        try {
          apply(await api.ingestStart(body))
        } catch (err) {
          store.set({ error: (err && err.message) || String(err) })
          return false
        }
        lastDone = store.getSnapshot().done
        poll()
        return true
      }
      async function warm() { const s = await refresh(); if (s && s.running) { lastDone = s.done || 0; poll() } }
      async function cancel() {
        try { apply(await api.ingestCancel()) } catch { /* 主机不支持就忽略 */ }
        if (typeof onChange === 'function') onChange(store.getSnapshot())
      }
      function dispose() { if (timer) { clearTimeout(timer); timer = null } }
      return { source: store, start, warm, cancel, refresh, dispose };
    }

    function createSyncService(api) {
      /* authorized：null 未知 / true 已找到 spotify-sync 的授权凭据文件 / false 还没授权（主机只查文件存在）
       * found / searched（0.8.11）：主机探测到的命令或脚本位置；找不到时搜过的目录——设置页据此给针对性指引
       * bundled / tools / auth（0.8.12）：是否用的插件内置脚本、内置脚本的工具探测（--check）、授权流程状态 */
      const store = createStore({ phase: 'idle', result: null, error: null, available: null, hint: null, authorized: null, found: null, searched: null, mode: null, bundled: false, tools: null, auth: { state: 'idle', url: null, message: null } });
      let timer = null;
      let authTimer = null;
      /* Host probe endpoint: sync is optional, so a failed probe means "unavailable". */
      async function probe(force) {
        try {
          const a = await api.syncAvailability(!!force);
          store.set({
            available: !!(a && a.available), hint: (a && a.hint) || null, authorized: a && a.authorized != null ? !!a.authorized : null,
            mode: (a && a.mode) || null, found: (a && a.found) || null, searched: (a && a.searched) || null,
            bundled: !!(a && a.bundled), tools: (a && a.tools) || null, auth: (a && a.auth) || { state: 'idle', url: null, message: null },
          });
        } catch {
          store.set({ available: false, hint: null, mode: null, found: null, searched: null, bundled: false, tools: null });
        }
      }
      /* 用户装好 CLI / 完成授权后点「重新检测」：让主机重探（不执行 CLI） */
      async function recheck() { await probe(true); return store.getSnapshot(); }
      /* 0.8.12 内置授权：主机启动 auth.py（PKCE），返回授权链接 → 浏览器打开；之后低频重探直到授权结束 */
      async function authorize() {
        store.set({ auth: { state: 'running', url: null, message: null } });
        let r;
        try {
          r = await api.syncAuthorize();
        } catch (err) {
          store.set({ auth: { state: 'error', url: null, message: (err && err.message) || String(err) } });
          return { started: false };
        }
        if (!r || !r.started) {
          if (r && r.busy && r.url) store.set({ auth: { state: 'running', url: r.url, message: null } });
          else store.set({ auth: { state: 'error', url: (r && r.url) || null, message: (r && r.error) || 'authorize failed' } });
          return r || { started: false };
        }
        store.set({ auth: { state: 'running', url: r.url || null, message: null } });
        if (r.url && typeof window !== 'undefined') { try { window.open(r.url, '_blank', 'noopener'); } catch { /* 弹窗被拦：设置页留有「打开授权页」按钮 */ } }
        pollAuth();
        return r;
      }
      function pollAuth() {
        if (authTimer) return;
        const tick = async () => {
          await probe(true);
          const st = store.getSnapshot().auth;
          if (st.state === 'running') { authTimer = setTimeout(tick, 2000); return; }
          authTimer = null;
        };
        authTimer = setTimeout(tick, 1500);
      }
      async function cancelAuthorize() {
        if (authTimer) { clearTimeout(authTimer); authTimer = null; }
        try { await api.syncAuthorizeCancel(); } catch { /* 主机不支持就忽略 */ }
        await probe(true);
      }
      function noteAvailable(s) {
        if (s && typeof s.available === 'boolean') store.set({ available: s.available, hint: s.hint || null });
      }
      async function refresh() {
        try {
          const s = await api.syncStatus();
          noteAvailable(s);
          if (s.running) { store.set({ phase: 'running' }); return true; }
          if (s.result || s.error) {
            store.set({ phase: 'done', result: s.result || null, error: s.error || null });
            return false;
          }
          return false;
        } catch { return false; }
      }
      function poll() {
        if (timer) return;
        const tick = async () => {
          const running = await refresh();
          if (!running) { timer = null; return; }
          timer = setTimeout(tick, 1500);
        };
        tick();
      }
      async function start() {
        if (store.getSnapshot().phase === 'running') return;
        store.set({ phase: 'running', error: null, result: null });
        try {
          await api.sync();
        } catch (err) {
          store.set({ phase: 'error', error: (err && err.message) || String(err) });
          timer = null;
          return;
        }
        poll();
      }
      async function warm() { await probe(); const r = await refresh(); if (r) poll(); }
      function dispose() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (authTimer) { clearTimeout(authTimer); authTimer = null; }
      }
      return { source: store, start, warm, dispose, probe, recheck, authorize, cancelAuthorize };
    }

    function createHistoryService(api) {
      const store = createStore({ status: 'idle', events: [], total: 0, stats: null, error: null });
      /* 实时刷新：播放事件落库后 player 调 refreshSoon（300ms 防抖合并连跳），
       * 历史页驻留时另有低频轮询兜底（覆盖其它窗口写入的事件）。
       * 载荷未变化时不通知 store，避免无意义的整页重渲染。 */
      let lastLimit = 50;
      let lastSig = '';
      let refreshTimer = null;
      async function load(limit) {
        lastLimit = limit || lastLimit;
        const cur = store.getSnapshot();
        const wantStatus = cur.events.length ? 'ready' : 'loading';
        if (cur.status !== wantStatus || cur.error != null) store.set({ status: wantStatus, error: null });
        const statsPromise = api.historyStats
          ? api.historyStats().catch(() => null)
          : Promise.resolve(null);
        try {
          const data = await api.history(lastLimit);
          const stats = await statsPromise;
          const payload = {
            events: (data && data.events) || [],
            total: (data && data.total) || 0,
            stats,
          };
          const sig = JSON.stringify(payload);
          if (sig !== lastSig || store.getSnapshot().status !== 'ready') {
            lastSig = sig;
            store.set({ status: 'ready', ...payload });
          }
        } catch (err) {
          lastSig = '';
          store.set({ status: 'error', error: (err && err.message) || String(err) });
        }
      }
      function refreshSoon() {
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => { refreshTimer = null; load(lastLimit); }, 300);
      }
      function dispose() { if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; } }
      return { source: store, load, refreshSoon, dispose };
    }

    /* ================================================================
     * 6c-bis. 三十三期：歌单服务（曲库内智能歌单 + 手动歌单）
     * ================================================================ */
    /* state: { status:'idle'|'loading'|'ready'|'error', playlists:[摘要], error, generating:false, lastId }
     * 歌单摘要由主机给出（不含 items）；详情在打开某张歌单时按 id 取。 */
    function createPlaylistsService(api) {
      const store = createStore({ status: 'idle', playlists: [], error: null, generating: false, lastId: null });
      async function load() {
        const cur = store.getSnapshot();
        if (cur.status !== 'ready') store.set({ status: cur.playlists.length ? 'ready' : 'loading', error: null });
        try {
          const data = await api.playlists();
          store.set({ status: 'ready', playlists: (data && data.playlists) || [], error: null });
        } catch (err) {
          store.set({ status: cur.playlists.length ? 'ready' : 'error', error: (err && err.message) || String(err) });
        }
      }
      /* 生成：主机做选歌 + 编排，这里只收集表单；返回完整歌单并刷新列表 */
      async function generate(body) {
        store.set({ generating: true, error: null });
        try {
          const p = await api.playlistGenerate(body);
          store.set({ generating: false, lastId: p.id });
          await load();
          return p;
        } catch (err) {
          store.set({ generating: false, error: (err && err.message) || String(err) });
          throw err;
        }
      }
      async function get(id) { return api.playlist(id); }
      async function rename(id, title) {
        const p = await api.playlistRename(id, title);
        await load();
        return p;
      }
      async function remove(id) {
        await api.playlistRemove(id);
        await load();
      }
      /* 三十四期：手动建单——先建一张空的（source:'manual'），再从详情页往里加歌；返回完整歌单并刷新列表 */
      async function create(title, desc = '') {
        const p = await api.playlistCreate({ title, desc, source: 'manual', items: [] });
        await load();
        return p;
      }
      /* 往歌单里加曲库曲目 / 移除一首：元数据由主机按 trackId 从曲库取；返回更新后的完整歌单并刷新列表 */
      async function addTracks(id, trackIds) {
        const p = await api.playlistAdd(id, trackIds);
        await load();
        return p;
      }
      async function removeTrack(id, trackId) {
        const p = await api.playlistRemoveTrack(id, trackId);
        await load();
        return p;
      }
      return { source: store, load, generate, get, rename, remove, create, addTracks, removeTrack };
    }

    /* ================================================================
     * 6d. V3 services: likes (♥才入库) + preview (试听不入库)
     * ================================================================ */
    /* 与主机 bundle/host/likes.js likeKey 同口径：繁→简 + 小写 + 去首尾空白。
     * 少了 trim 时，歌手/歌名带首尾空格的条目（搜索结果、平台导入）在本地算出的 key 会和主机回包的 key 对不上，♥/👎 开态就查不到。 */
    function likeKey(o) {
      return normalizeZh(o.artist).trim() + '::' + normalizeZh(o.title).trim();
    }

    function createLikesService(api, onAutoDownload, onTasteChange) {
      /* keys/dislikes are mutually exclusive on the host: a dislike clears the
       * like and vice versa, so both maps are refreshed after every action. */
      /* removedCount / dislikeCount：设置页两个名单入口的计数（不拉整份名单，名单在弹窗打开时才取）
       * notice：二十五期——♥/👎 动作的一条结果（{kind:'dislike'|'undislike'|'error', …, at}），MusicPanel 订阅它弹轻提示。
       * 以前 👎 失败（主机 404 / 曲目未扫描）或迷你条 ··· 里点「不喜欢」后菜单一关什么都不显示，用户以为没反应。 */
      const store = createStore({ keys: {}, dislikes: {}, items: [], dislikeItems: [], removedCount: 0, dislikeCount: 0, loaded: false, error: null, scan: null, notice: null });
      const notify = (notice) => { try { store.set({ notice: { ...notice, at: Date.now() } }); } catch { /* 提示是尽力而为 */ } };
      const errMsg = (err) => (err && err.message) || String(err);
      /* 刷新序号：每次 ♥/👎 之后都会再 load 一次；若前一次 load 的回包更晚到，不许它覆盖后一次结果或刚做的乐观更新
       * （否则会出现同一首歌 ♥ 与 👎 同时亮着的瞬时错态）。序号落后的回包直接丢弃。 */
      let loadSeq = 0;
      async function load() {
        const seq = ++loadSeq;
        try {
          const data = await api.likes();
          if (seq !== loadSeq) return;
          const keys = {};
          for (const it of (data && data.items) || []) if (it.liked !== false) keys[likeKey(it)] = it;
          store.set({ keys, items: (data && data.items) || [], loaded: true, error: null, scan: (data && data.scan) || null, removedCount: (data && data.removedCount) || 0 });
        } catch (err) {
          if (seq !== loadSeq) return;
          store.set({ loaded: true, error: (err && err.message) || String(err) });
        }
        try {
          const d = await api.dislikes();
          if (seq !== loadSeq) return;
          const dislikes = {};
          for (const it of (d && d.items) || []) dislikes[likeKey(it)] = it;
          store.set({ dislikes, dislikeItems: (d && d.items) || [], dislikeCount: (d && d.total) || 0 });
        } catch { /* dislikes are optional: an older host just has no such route */ }
      }
      /* 九期：取消喜欢名单——设置页弹窗用；移出后只刷新计数（喜欢/不喜欢标记不变） */
      async function listRemoved() {
        const d = await api.removed();
        return { items: (d && d.items) || [], total: (d && d.total) || 0 };
      }
      async function forgetRemoved(item) {
        /* 名单条目的字段是 trackId（不是曲库行的 id）：统一成 libId 认的形状 */
        const trackId = libId({ ...item, id: item && item.id != null ? item.id : (item && item.trackId) || null });
        const res = await api.forgetRemoved(trackId ? { trackId } : { artist: item.artist, title: item.title });
        store.set({ removedCount: Math.max(0, (store.getSnapshot().removedCount || 0) - 1) });
        return res || {};
      }
      /* 只有曲库 id 才能走 trackId：喜欢条目的合成 id（liked::…，尚未入库时）、推荐试听（preview:…）和在线歌单里的歌（online:…，清单 §3.17）
       * 主机一律回 404「无效的曲目 id」，这类条目必须按「歌手 + 歌名」走——否则迷你条 / 喜欢页 / 在线歌单行上点 ♥ 会静默失败。 */
      const libId = (item) => (typeof item.id === 'string' && !/^(liked::|preview:|online:)/.test(item.id) ? item.id : null);
      async function toggle(item, liked) {
        const trackId = libId(item);
        const body = trackId
          ? { trackId, liked }
          : { artist: item.artist, title: item.title, album: item.album, durationMs: item.durationMs, coverUrl: item.coverUrl, verification: item.verification, liked };
        let res = null;
        try { res = await api.like(body); } catch (err) { notify({ kind: 'error', message: errMsg(err) }); return { error: errMsg(err) }; }
        const key = likeKey(res && res.key ? { artist: res.key.split('::')[0], title: res.key.split('::')[1] } : item);
        const keys = { ...store.getSnapshot().keys };
        const dislikes = { ...store.getSnapshot().dislikes };
        if (liked) keys[key] = { artist: item.artist, title: item.title, trackId: res && res.trackId, inLibrary: res && res.inLibrary };
        else delete keys[key];
        /* Host keeps taste binary: liking clears a dislike. */
        if (liked && res && res.disliked === false) delete dislikes[key];
        store.set({ keys, dislikes });
        if (res && res.downloading && onAutoDownload) onAutoDownload();
        /* Refresh the cached lists so the library card rail reflects the new
         * heart immediately (host is the source of truth, call is local). */
        load();
        /* 口味事件也进历史统计（不喜欢卡）→ 通知历史服务刷新 */
        if (typeof onTasteChange === 'function') { try { onTasteChange(); } catch { /* best-effort */ } }
        return res || {};
      }
      async function setDislike(item, disliked) {
        const trackId = libId(item);
        const body = trackId
          ? { trackId, disliked }
          : { artist: item.artist, title: item.title, album: item.album, durationMs: item.durationMs, disliked };
        let res = null;
        try { res = await api.dislike(body); } catch (err) { notify({ kind: 'error', message: errMsg(err) }); return { error: errMsg(err) }; }
        /* 和 toggle 同口径：主机回的 key 拆回歌手/歌名再过一遍本地 likeKey（小写 + 繁转简 + trim），两边的 key 永远同形 */
        const key = res && res.key ? likeKey({ artist: res.key.split('::')[0], title: res.key.split('::')[1] }) : likeKey(item);
        const keys = { ...store.getSnapshot().keys };
        const dislikes = { ...store.getSnapshot().dislikes };
        if (res && res.clearedLike) delete keys[key];
        if (res && res.disliked) dislikes[key] = { artist: item.artist, title: item.title, trackId: res.trackId, inLibrary: res.inLibrary, dislikedAt: Date.now() };
        else delete dislikes[key];
        /* 👎 掉一首已 ♥ 的歌 = 同时取消 ♥ → 主机也把它记进「已取消喜欢的歌」名单（删文件的入口在那里），计数顺手 +1 */
        store.set({ keys, dislikes, removedCount: Math.max(0, (store.getSnapshot().removedCount || 0) + (res && res.clearedLike ? 1 : 0)) });
        notify({ kind: res && res.disliked ? 'dislike' : 'undislike', title: (item && item.title) || '', artist: (item && item.artist) || '', clearedLike: !!(res && res.clearedLike) });
        load();
        /* 口味事件也进历史统计（不喜欢卡）→ 通知历史服务刷新 */
        if (typeof onTasteChange === 'function') { try { onTasteChange(); } catch { /* best-effort */ } }
        return res || {};
      }
      function isLiked(item) {
        return !!store.getSnapshot().keys[likeKey(item)];
      }
      function isDisliked(item) {
        return !!store.getSnapshot().dislikes[likeKey(item)];
      }
      load();
      return { source: store, toggle, setDislike, isLiked, isDisliked, load, listRemoved, forgetRemoved };
    }

    /* ================================================================
     * 6d-2. 喜欢列表导入服务：网易云扫码 / QQ 音乐扫码或 Cookie → 本地「我喜欢」
     *       只读契约（host/liked-sync.js）：不改云端、不下载，只标记 ♥。
     *       store 字段：open/tab/enabled/providers/loaded/error/errorProvider（错误归属的平台，设置页分卡展示）·
     *       qr{provider,key,url,matrix,png}/qrPhase(idle|loading|waiting|confirmed|done|expired|error)/qrMessage ·
     *       qqMode(qr|cookie)/qqCookie/connecting · syncing/provider · result · notice
     * ================================================================ */
    /* 十九期：Apple Music 收藏 / 歌单同步服务。
     * 客户端只做三件事：拿脚本 / 轮询会话进度 / 触发同步与清理；所有数据都在主机侧落地（apple-music/sync.json、playlists.json）。 */
    function createAppleSyncService(api, onChange, opts) {
      const pollMs = (opts && opts.pollMs) || 1500
      const store = createStore({ open: false, tab: null, loaded: false, enabled: true, error: null, status: null, session: null,
        method: null, bookmark: null, copying: false, copied: false, syncing: false, importing: false, result: null,
        notice: null, playlistsOpen: false, playlists: null, playlistsError: null })
      let pollTimer = null, idleTimer = null, idleUntil = 0, disposed = false, noticeTimer = null
      const set = (patch) => { if (!disposed) store.set(patch) }
      const fail = (err) => set({ error: err && err.message ? err.message : String(err), copying: false, syncing: false, importing: false })
      const flash = (key) => {
        set({ notice: key })
        clearTimeout(noticeTimer)
        noticeTimer = setTimeout(() => set({ notice: null }), 7000)
      }
      const stopPoll = () => { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null } }
      /* 慢轮询：面板打开后 3 分钟内每 4 s 看一眼主机状态——书签脚本是「下载文件 → 主机自动导入」，
       * 没有会话可跟，只能靠这里把导入结果 / 自动同步结果及时摆出来；页面切到后台就停，不再占主机 */
      const ensureIdlePoll = () => {
        idleUntil = Date.now() + IDLE_POLL_WINDOW_MS
        if (idleTimer || disposed) return
        const tick = async () => {
          idleTimer = null
          if (disposed || Date.now() > idleUntil || (typeof document !== 'undefined' && document.hidden)) return
          try { applyStatus(await api.appleStatus()) } catch { /* 下次再试 */ }
          /* 主机关了这项功能就不再轮询 */
          if (disposed || Date.now() > idleUntil || store.getSnapshot().enabled === false || (typeof document !== 'undefined' && document.hidden)) return
          idleTimer = setTimeout(tick, IDLE_POLL_MS)
        }
        idleTimer = setTimeout(tick, IDLE_POLL_MS)
      }
      /* 轮询用 setTimeout 链（不用 interval）：会话结束就停，页面休眠恢复后不会积压 */
      const ensurePoll = () => {
        if (pollTimer || disposed) return
        const tick = async () => {
          try { applyStatus(await api.appleStatus()) } catch { /* 下次再试 */ }
          if (!disposed && pollTimer && store.getSnapshot().session) pollTimer = setTimeout(tick, pollMs)
          else pollTimer = null
        }
        pollTimer = setTimeout(tick, pollMs)
      }
      /* 主机状态 → store；会话从有到无 = 一次回传结束（done / error / 过期），此时把结果或错误摆出来并刷新 ♥ 列表 */
      const applyStatus = (status) => {
        const prev = store.getSnapshot()
        const session = status && status.session ? status.session : null
        const patch = { status, loaded: true, enabled: !status || status.enabled !== false }
        /* 主机侧自己完成了一次同步（启动自动同步 / 下载目录自动导入）：lastSyncAt 往前走了就把结果摆出来、刷新 ♥ 列表 */
        const prevSyncAt = prev.status && prev.status.favorites ? prev.status.favorites.lastSyncAt || 0 : 0
        const nextSyncAt = status && status.favorites ? status.favorites.lastSyncAt || 0 : 0
        if (prev.status && nextSyncAt > prevSyncAt) {
          patch.result = (status.favorites && status.favorites.lastResult) || null
          patch.error = null
          onChange && onChange()
          if (status.favorites && status.favorites.source === 'file') flash('autoImported')
        }
        if (session) {
          patch.session = Object.assign({}, prev.session || {}, session, { done: false })
          ensurePoll()
        } else {
          if (prev.session && !prev.session.done) {
            const fav = (status && status.favorites) || {}
            const startedAt = prev.session.createdAt || 0
            if (fav.lastError && !(fav.lastSyncAt >= startedAt)) { patch.error = (fav.lastError && fav.lastError.message) || String(fav.lastError); patch.result = null }
            else if (fav.lastSyncAt >= startedAt) { patch.result = fav.lastResult || null; onChange && onChange() }
          }
          patch.session = null
          stopPoll()
        }
        set(patch)
      }
      const load = async () => {
        try { applyStatus(await api.appleStatus()) } catch (err) { set({ loaded: true, error: err.message }) }
        /* 主机关着这项功能：不预热书签、不轮询（一个多余请求都不发） */
        if (store.getSnapshot().enabled === false) return
        ensureBookmark()
        ensureIdlePoll()
      }
      /* 面板一打开就把长期书签备好（只拼脚本、不建会话）：行第一次展开看到的直接是「拖书签」，不是「生成脚本」 */
      const ensureBookmark = async () => {
        const st = store.getSnapshot()
        if (st.bookmark || st.copying) return st.bookmark
        set({ copying: true })
        try { const res = await api.appleSession('all', { bookmarkOnly: true }); set({ bookmark: (res && res.bookmark) || null, copying: false }); return res && res.bookmark }
        catch (err) { set({ copying: false }); return null } /* 预热失败不打扰：行里仍有「生成脚本」按钮 */
      }
      return {
        source: store,
        load,
        ensureBookmark,
        selectMethod: (method) => set({ method }),
        dismissError: () => set({ error: null }),
        togglePlaylists: async () => {
          const st = store.getSnapshot()
          if (st.playlistsOpen) { set({ playlistsOpen: false }); return }
          set({ playlistsOpen: true, playlistsError: null })
          if (!st.playlists) { try { set({ playlists: await api.applePlaylists() }) } catch (err) { set({ playlistsError: err.message }) } }
        },
        /* 网页脚本：书签长期可用（不带端口 / 会话，DSH 重启也不用重拖）。apple 页面 CSP 拦页内 fetch，
         * 脚本现在是「下载带令牌的 JSON → 主机监视下载目录自动导入」，所以不再建会话、不跟进度，靠慢轮询看结果 */
        prepareWeb: async (kind) => {
          set({ copying: true, copied: false, error: null, result: null })
          try {
            const res = await api.appleSession(kind || 'all', { bookmarkOnly: true })
            set({ bookmark: (res && res.bookmark) || null, copying: false })
            ensureIdlePoll()
            return res
          } catch (err) { fail(err); return null }
        },
        copyScript: async () => {
          const st = store.getSnapshot()
          if (!st.bookmark) return false
          set({ copying: true, copied: false, error: null })
          try {
            if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('no clipboard')
            await navigator.clipboard.writeText(st.bookmark)
            set({ copying: false, copied: true })
            setTimeout(() => set({ copied: false }), 2500)
            return true
          } catch { set({ copying: false, error: 'clipboard' }); return false }
        },
        syncNative: async () => {
          set({ syncing: true, error: null, result: null })
          try { const result = await api.appleSync('native'); set({ syncing: false, result }); onChange && onChange(); return result }
          catch (err) { fail(err); return null }
        },
        importFiles: async (files) => {
          const list = []
          for (const file of files || []) {
            try { list.push({ name: file.name, content: await file.text() }) } catch (err) { fail(new Error(file.name + ': ' + err.message)); return null }
          }
          if (!list.length) return null
          set({ importing: true, error: null, result: null })
          try { const result = await api.appleSync('file', { files: list }); set({ importing: false, result }); onChange && onChange(); return result }
          catch (err) { fail(err); return null }
        },
        clearCache: async () => {
          try { await api.appleAction('clear-cache'); set({ playlists: null, result: null }); flash('cleared'); await load(); return true }
          catch (err) { fail(err); return false }
        },
        disconnect: async () => {
          try { await api.appleAction('disconnect'); set({ playlists: null, result: null, session: null, bookmark: null }); flash('disconnected'); onChange && onChange(); await load(); return true }
          catch (err) { fail(err); return false }
        },
        openSite: () => { try { window.open('https://music.apple.com', '_blank', 'noopener') } catch { /* ignore */ } },
        dispose: () => { disposed = true; stopPoll(); clearTimeout(idleTimer); clearTimeout(noticeTimer) },
      }
    }
    const IDLE_POLL_MS = 4000, IDLE_POLL_WINDOW_MS = 3 * 60 * 1000

    /* 苹果标志（Simple Icons 路径，CC0）：只用来标示来源，不做品牌延伸 */
    function IconApple({ size = 16, className }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', className, 'aria-hidden': 'true' },
        h('path', { d: 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701' }))
    }

    /* 「喜欢列表同步」的平台 logo：都是 24×24 的单色填充路径，用 currentColor 上色——卡片点亮时给品牌色
     * （.dshm-prv-lit 下的 --dshm-prv-brand），没点亮就跟卡片一起变灰。
     * 网易云 / Spotify 来自 Simple Icons（CC0），Apple 复用上面的 IconApple；
     * QQ 音乐、汽水音乐不在 Simple Icons：按官方 App 图标的公开外形自绘（圆角方块挖空音符 / 气泡音符），
     * 不做像素级复刻，只用来标示平台，不做品牌延伸 */
    function makeBrandIcon(d) {
      return function BrandIcon({ size = 30, className } = {}) {
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor', fillRule: 'evenodd', className, 'aria-hidden': 'true', focusable: false },
          h('path', { d }));
      };
    }
    const IconNetease = makeBrandIcon('M13.046 9.388a3.919 3.919 0 0 0-.66.19c-.809.312-1.447.991-1.666 1.775a2.269 2.269 0 0 0-.074.81c.048.546.333 1.05.764 1.35a1.483 1.483 0 0 0 2.01-.286c.406-.531.355-1.183.24-1.636-.098-.387-.22-.816-.345-1.249a64.76 64.76 0 0 1-.269-.954zm-.82 10.07c-3.984 0-7.224-3.24-7.224-7.223 0-.98.226-3.02 1.884-4.822A7.188 7.188 0 0 1 9.502 5.6a.792.792 0 1 1 .587 1.472 5.619 5.619 0 0 0-2.795 2.462 5.538 5.538 0 0 0-.707 2.7 5.645 5.645 0 0 0 5.638 5.638c1.844 0 3.627-.953 4.542-2.428 1.042-1.68.772-3.931-.627-5.238a3.299 3.299 0 0 0-1.437-.777c.172.589.334 1.18.494 1.772.284 1.12.1 2.181-.519 2.989-.39.51-.956.888-1.592 1.064a3.038 3.038 0 0 1-2.58-.44 3.45 3.45 0 0 1-1.44-2.514c-.04-.467.002-.93.128-1.376.35-1.256 1.356-2.339 2.622-2.826a5.5 5.5 0 0 1 .823-.246l-.134-.505c-.37-1.371.25-2.579 1.547-3.007.329-.109.68-.145 1.025-.105.792.09 1.476.592 1.709 1.023.258.507-.096 1.153-.706 1.153a.788.788 0 0 1-.54-.213c-.088-.08-.163-.174-.259-.247a.825.825 0 0 0-.632-.166.807.807 0 0 0-.634.551c-.056.191-.031.406.02.595.07.256.159.597.217.82 1.11.098 2.162.54 2.97 1.296 1.974 1.844 2.35 4.886.892 7.233-1.197 1.93-3.509 3.177-5.889 3.177zM0 12c0 6.627 5.373 12 12 12s12-5.373 12-12S18.627 0 12 0 0 5.373 0 12Z');
    const IconQQMusic = makeBrandIcon('M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM11.3 6.5v6.6a2.6 2.6 0 1 0 1.3 1.4V10.4c.9-.3 1.8-.4 2.7-.2 1.6.4 3 1.4 3.2 3.2.3-1.2.1-2.6-.6-3.8-1.4-1.7-3.6-2-5.3-3.1z');
    const IconQishui = makeBrandIcon('M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM13.4 6.8v5.8a3.4 3.4 0 1 0 1.2 2.6V6.8zM17.6 6.6a2 2 0 1 0 0 4 2 2 0 1 0 0-4zM17.2 11.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 1 0 0-2.2z');
    const IconSpotifyLogo = makeBrandIcon('M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z');

    /* Apple Music 行的展开体：方法切换（网页脚本 / Music.app / 导入文件）→ 分步 → 结果 → 歌单与管理按钮 */
    function AppleProviderBody({ t, appleSync, useAppleSync, onViewLikes }) {
      const s = (useAppleSync ? useAppleSync((st) => st) : (appleSync && appleSync.source ? appleSync.source.getSnapshot() : {})) || {}
      /* 主机关了这项功能（config.appleMusic = false）：一句提示，不出任何按钮 */
      if (s.loaded && s.enabled === false) return h('p', { className: 'dshm-imp-hint' }, t('appleEnabledOff'))
      const st = s.status || {}
      const fav = st.favorites || {}
      const pl = st.playlists || {}
      const native = st.native || {}
      const busy = !!st.busy || s.syncing || s.importing
      /* 方法页签：macOS（有 Music.app）默认落在 Music.app——零操作、数据也最全；其它平台默认网页脚本。用户点过就记住 */
      const method = s.method || (native.supported === true ? 'native' : 'web')
      const progress = s.session && s.session.progress ? s.session.progress : null
      const favTot = (progress && progress.favorites && progress.favorites.total) || 0
      const plTot = (progress && progress.playlists && progress.playlists.total) || 0
      const loaded = ((progress && progress.favorites && progress.favorites.loaded) || 0) + ((progress && progress.playlists && progress.playlists.loaded) || 0)
      const total = favTot + plTot
      const lastSync = fav.lastSyncAt ? fmt(t('appleLastSync'), { time: formatSyncTime(fav.lastSyncAt) }) : null
      const sourceLabel = fav.source ? t(fav.source === 'native' ? 'appleSourceNative' : fav.source === 'file' ? 'appleSourceFile' : 'appleSourceWeb') : null
      const errLine = s.error
        ? h('p', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 13 }),
            fmt(t('appleError'), { msg: s.error === 'clipboard' ? t('appleCopyFailed') : s.error }))
        : null
      const chip = (label, onClick, opts) => h('button', {
        type: 'button', title: opts && opts.title, disabled: !!(opts && opts.disabled),
        className: cx('dshm-chipbtn', opts && opts.primary && 'dshm-chipbtn-primary', opts && opts.disabled && 'dshm-chipbtn-off'),
        onClick,
      }, opts && opts.icon, label)
      let fileInput = null
      const methodOrder = native.supported === true ? ['native', 'web', 'file'] : ['web', 'file', 'native']
      const methods = h('div', { className: 'dshm-apple-methods', role: 'tablist' }, methodOrder.map((m) => h('button', {
        key: m, type: 'button', role: 'tab', 'aria-selected': method === m,
        className: cx('dshm-apple-method', method === m && 'dshm-apple-method-on'),
        onClick: () => appleSync.selectMethod(m),
      }, t(m === 'web' ? 'appleMethodWeb' : m === 'native' ? 'appleMethodNative' : 'appleMethodFile'))))

      /* ── 网页脚本 ── */
      let webBody = null
      if (method === 'web') {
        const autoImport = st.autoImport || null
        const st1 = s.bookmark ? 'done' : 'active'
        const receiving = !!s.session && (total > 0 || (s.session.batches || 0) > 0)
        const st2 = receiving ? 'active' : fav.lastSyncAt ? 'done' : s.bookmark ? 'active' : 'todo'
        const pct = total ? Math.min(100, Math.round((100 * loaded) / total)) : 0
        const progLine = s.session
          ? h('div', null,
              h('div', { className: 'dshm-apple-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total || 100, 'aria-valuenow': loaded || 0 },
                h('div', { className: 'dshm-apple-progress-bar' + (receiving ? '' : ' dshm-apple-progress-indet'), style: receiving ? { width: pct + '%' } : undefined })),
              h('p', { className: 'dshm-imp-hint' }, receiving && total ? fmt(t('appleProgress'), { n: loaded, total }) : t('appleProgressIdle')))
          : null
        webBody = h(Steps, null,
          h(Step, { n: 1, state: st1, title: fmt(t('appleWebStep1Title'), { label: t('appleWebBookmarkLabel') }) },
            h('p', { className: 'dshm-imp-hint' }, t('appleWebStep1Hint')),
            h('div', { className: 'dshm-imp-actions' },
              s.bookmark ? h('a', {
                className: 'dshm-chipbtn dshm-chipbtn-primary dshm-apple-bookmark', href: s.bookmark, draggable: 'true',
                title: t('appleWebDragTitle'), onClick: (e) => e.preventDefault(),
              }, h(IconApple, { size: 13 }), t('appleWebBookmarkLabel')) : null,
              s.bookmark
                ? chip(t('appleCopyScript'), () => appleSync.copyScript(), { icon: s.copied ? h(IconCheck, { size: 13 }) : undefined, disabled: s.copying })
                : chip(t('appleGenScript'), () => appleSync.prepareWeb('all'), { primary: true, disabled: s.copying }))),
          h(Step, { n: 2, state: st2, title: t('appleWebStep2Title') },
            h('p', { className: 'dshm-imp-hint' }, fmt(t(autoImport && autoImport.enabled ? 'appleWebStep2HintAuto' : 'appleWebStep2Hint'), { dir: autoImport && autoImport.dir ? autoImport.dir : '' })),
            h('div', { className: 'dshm-imp-actions' }, chip(t('appleOpenSite'), () => appleSync.openSite(), { icon: h(IconExternal, { size: 12 }) })),
            s.notice === 'autoImported' ? h('p', { className: 'dshm-imp-hint dshm-imp-ok', role: 'status' }, t('appleAutoImported')) : null,
            progLine))
      }

      /* ── Music.app（macOS）── */
      let nativeBody = null
      if (method === 'native') {
        const supported = native.supported === true
        nativeBody = supported
          ? h('div', null,
              h('p', { className: 'dshm-imp-hint' }, fmt(t(st.autoSyncHours ? 'appleNativeHintAuto' : 'appleNativeHint'), { h: st.autoSyncHours || 0 })),
              h('p', { className: 'dshm-imp-hint' },
                fmt(t('appleNativeStatus'), { state: t(native.running ? 'appleNativeRunning' : 'appleNativeNotRunning') }),
                native.automation === false ? ' · ' + t('appleNativeNoAutomation') : '',
                sourceLabel && fav.source === 'native' ? ' · ' + sourceLabel : ''),
              fav.lastSyncAt ? h('p', { className: 'dshm-imp-hint' }, lastSync) : null,
              h('div', { className: 'dshm-imp-actions' },
                chip(s.syncing ? t('appleStateBusy') : t('appleNativeSync'), () => appleSync.syncNative(), { primary: true, disabled: busy,
                  icon: h(IconRefresh, { size: 13, className: s.syncing ? 'dshm-spin' : undefined }) })))
          : h('p', { className: 'dshm-imp-hint' }, t('appleNativeUnsupported'))
      }

      /* ── 导入文件 ── */
      let fileBody = null
      if (method === 'file') {
        fileBody = h('div', null,
          h('p', { className: 'dshm-imp-hint' }, t('appleFileHint')),
          h('input', {
            type: 'file', multiple: true, accept: '.json,.csv,application/json,text/csv', className: 'dshm-apple-file', 'aria-hidden': 'true', tabIndex: -1,
            ref: (el) => { fileInput = el },
            onChange: (e) => {
              const files = Array.from((e.target && e.target.files) || [])
              if (e.target) e.target.value = ''
              if (files.length) appleSync.importFiles(files)
            },
          }),
          h('div', { className: 'dshm-imp-actions' },
            chip(s.importing ? t('appleFileParsing') : t('appleFilePick'), () => { if (fileInput) fileInput.click() }, { primary: true, disabled: busy }),
            fav.source === 'file' && lastSync ? h('span', { className: 'dshm-imp-time' }, lastSync) : null),
          fav.lastSyncAt && fav.source !== 'file' ? h('p', { className: 'dshm-imp-hint' }, lastSync) : null)
      }

      const result = s.result || fav.lastResult || null
      const open = !!s.playlistsOpen
      const hasData = !!fav.lastSyncAt || (pl.count || 0) > 0
      const pls = s.playlists && Array.isArray(s.playlists.playlists) ? s.playlists.playlists : []
      return h('div', { className: 'dshm-apple' },
        h('p', { className: 'dshm-imp-hint' }, t('appleIntro')),
        methods,
        method === 'web' ? webBody : method === 'native' ? nativeBody : fileBody,
        method === 'web' && (lastSync || sourceLabel) ? h('p', { className: 'dshm-imp-hint' }, [sourceLabel, lastSync].filter(Boolean).join(' · ')) : null,
        errLine,
        result ? h(ImportResult, { t, result, onViewLikes }) : null,
        h('div', { className: 'dshm-imp-actions' },
          chip(t('applePlaylists') + (pl.count ? ' ' + pl.count : ''), () => appleSync.togglePlaylists(),
            { icon: h(open ? IconChevronUp : IconChevronDown, { size: 12 }) }),
          h('span', { className: 'dshm-apple-spacer' }),
          chip(t('appleClearCache'), () => appleSync.clearCache(), { disabled: busy }),
          chip(t('appleDisconnect'), () => appleSync.disconnect(), { disabled: busy || !hasData })),
        open
          ? (s.playlistsError
            ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, s.playlistsError)
            : pls.length
              ? h('ul', { className: 'dshm-apple-pls' }, pls.map((p) => h('li', { key: p.id, className: 'dshm-apple-pl' },
                  h('span', { className: 'dshm-apple-pl-name', title: p.name }, p.name),
                  p.favorite ? h('span', { className: 'dshm-sync-chip dshm-sync-chip-ok' }, t('applePlaylistFavorite')) : null,
                  p.complete === false ? h('span', { className: 'dshm-sync-chip dshm-sync-chip-warn' }, t('applePlaylistIncomplete')) : null,
                  h('span', { className: 'dshm-apple-pl-count' }, fmt(t('applePlaylistTracks'), { n: p.count || 0 })))))
              : h('p', { className: 'dshm-imp-hint' }, t('applePlaylistsEmpty')))
          : null,
        s.notice ? h('p', { className: 'dshm-imp-hint', role: 'status' }, t(s.notice === 'cleared' ? 'appleNoticeCleared' : 'appleNoticeDisconnected')) : null)
    }

    function createLikedSyncService(api, onChange) {
      /* enabled 以主机为准：load() 回来之前不算开着——关着的功能连取码请求都不发 */
      const store = createStore({
        open: false, tab: null, enabled: false, providers: {}, loaded: false, error: null, errorProvider: null,
        qr: null, qrPhase: 'idle', qrMessage: '', qqMode: 'qr', qqCookie: '', connecting: false, syncing: null, result: null, notice: null, copied: false,
      });
      let pollTimer = null;
      let copiedTimer = null;
      /* 二维码到期能自动换一张：每次打开设置只自动续一次（风控 804 不自动续，要用户亲自点） */
      const qrAutoRetries = { netease: 0, qq: 0, qishui: 0 };
      let pollSeq = 0;
      function stopPolling() {
        if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
        pollSeq++;
        return pollSeq;
      }
      function isConnected(provider) {
        const p = store.getSnapshot().providers[provider];
        return !!(p && p.connected);
      }
      async function load() {
        try {
          const s = await api.likedSyncStatus();
          /* 不碰 error：同步/连接失败后紧跟的 load() 不能把主机文案冲掉 */
          store.set({ enabled: !s || s.enabled !== false, providers: (s && s.providers) || {}, loaded: true });
        } catch (err) {
          /* 拿不到状态不替主机关功能：按开着处理，让后面的请求自己报错 */
          store.set({ loaded: true, enabled: true, error: (err && err.message) || String(err), errorProvider: null });
        }
      }
      function open(tab) {
        const next = tab || store.getSnapshot().tab || 'netease';
        stopPolling();
        qrAutoRetries.netease = 0;
        qrAutoRetries.qq = 0;
        qrAutoRetries.qishui = 0;
        store.set({ open: true, tab: next, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null, copied: false });
        /* 先问主机功能开没开，再按最新登录态决定取不取码 */
        load().then(() => autoStartQr(next));
      }
      function close() {
        stopPolling();
        store.set({ open: false });
      }
      function selectTab(tab) {
        stopPolling();
        const fresh = qrProviderFor(tab);
        if (fresh) qrAutoRetries[fresh] = 0; /* 用户亲自切到这家 = 新会话，重新给一次自动续码机会 */
        store.set({ tab, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null });
        autoStartQr(tab);
      }
      /* 当前展开的平台若处于扫码模式且未登录，就自动取一张二维码（同一时刻只有一个二维码会话） */
      function qrProviderFor(tab) {
        if (tab === 'netease') return 'netease';
        if (tab === 'qq' && (store.getSnapshot().qqMode || 'qr') === 'qr') return 'qq';
        if (tab === 'qishui') return 'qishui';
        return null;
      }
      /* 自动取码的前提都在这里判：主机开着功能、这家没登录、当前没有进行中的二维码（open / 切页签 / 面板重渲染都走这里） */
      function autoStartQr(tab) {
        const s = store.getSnapshot();
        const provider = qrProviderFor(tab);
        if (provider && s.enabled && !isConnected(provider) && s.qrPhase === 'idle') startQr(provider);
      }
      async function startQr(provider = 'netease') {
        const seq = stopPolling();
        store.set({ qr: null, qrPhase: 'loading', qrMessage: '', error: null, errorProvider: null });
        try {
          let qr;
          if (provider === 'qq') {
            /* QQ 的二维码是 ptlogin 下发的图片：主机已解成模块矩阵（解不出就退回 PNG data URL） */
            const res = await api.likedSyncQqQr();
            const matrix = res && res.matrix && Array.isArray(res.matrix.modules) && res.matrix.size > 0
              ? { size: res.matrix.size, modules: Uint8Array.from(res.matrix.modules) } : null;
            if (!res || !res.key || (!matrix && !res.png)) throw new Error('QR unavailable');
            qr = { provider, key: res.key, matrix, png: res.png || null };
          } else if (provider === 'qishui') {
            /* 汽水（抖音 passport）：二维码内容用主机拼的官方 PC 扫码路由 url（服务端 PNG 里编的 sdk-next 页面已 404），
               本地画成 SVG（比服务端那张 512px RGBA PNG 稀疏、自带静区、能按需要放大）；主机没给 url 才退回 PNG */
            const res = await api.likedSyncQishuiQr();
            const matrix = res && res.url ? qrEncode(res.url) : null;
            if (!res || !res.key || (!matrix && !res.png)) throw new Error('QR unavailable');
            qr = { provider, key: res.key, url: res.url || null, matrix, png: res.png || null, expiresIn: res.expiresIn || null, unsigned: res.signed === false };
          } else {
            const res = await api.likedSyncNeteaseQr();
            const matrix = qrEncode(res && res.url);
            if (!matrix) throw new Error('QR too long');
            qr = { provider, key: res.key, url: res.url, matrix };
          }
          if (seq !== pollSeq) return;
          store.set({ qr, qrPhase: 'waiting', qrMessage: '' });
          pollQr(provider, qr.key, seq);
        } catch (err) {
          if (seq !== pollSeq) return;
          store.set({ qrPhase: 'error', qrMessage: (err && err.message) || String(err) });
        }
      }
      async function pollQr(provider, key, seq) {
        try {
          const r = provider === 'qq' ? await api.likedSyncQqQrPoll(key)
            : provider === 'qishui' ? await api.likedSyncQishuiQrPoll(key) : await api.likedSyncNeteaseQrPoll(key);
          if (seq !== pollSeq) return;
          const code = r && r.code;
          if (code === 803) {
            store.set({ qrPhase: 'done', qrMessage: (r && r.message) || '', notice: r && r.account ? { provider, nickname: r.account.nickname || '' } : null });
            await load();
            /* 新用户路径：扫码成功 = 登录完成 → 不用再点一次，直接导入 */
            await sync(provider);
            return;
          }
          if (code === 800 && qrAutoRetries[provider] < 1 && isConnected(provider) === false) {
            /* 二维码 2 分钟到期是常态（新用户 often 来不及）：不打扰用户，自动换一张；每家只自动续一次 */
            qrAutoRetries[provider]++;
            store.set({ qrPhase: 'loading', qrMessage: '', qr: null });
            startQr(provider);
            return;
          }
          if (code === 800 || code === 804) {
            /* 800 = 服务端说过期（文案通用即可）；804 = 风控等，把服务端原话带给用户 */
            store.set({ qrPhase: 'expired', qrMessage: code === 804 ? ((r && r.message) || '') : '' });
            return;
          }
          store.set({ qrPhase: code === 802 ? 'confirmed' : 'waiting', qrMessage: (r && r.message) || '' });
          pollTimer = setTimeout(() => { pollTimer = null; pollQr(provider, key, seq); }, 2000);
        } catch (err) {
          if (seq !== pollSeq) return;
          /* 主机只对未知/过期 key 返回 404；其余按过期处理，让用户重新生成。 */
          store.set({ qrPhase: 'expired', qrMessage: (err && err.message) || String(err) });
        }
      }
      /* QQ 登录方式切换：手机 QQ 扫码（默认）/ 粘贴 Cookie（微信登录的账号） */
      function setQqMode(mode) {
        const next = mode === 'cookie' ? 'cookie' : 'qr';
        const s = store.getSnapshot();
        if (s.qqMode === next) return;
        stopPolling();
        qrAutoRetries.qq = 0;
        store.set({ qqMode: next, qr: null, qrPhase: 'idle', qrMessage: '', result: null, notice: null, error: null, errorProvider: null });
        if (s.open && s.tab === 'qq' && next === 'qr') startQr('qq');
      }
      function setQqCookie(value) {
        store.set({ qqCookie: String(value || ''), error: null, errorProvider: null });
      }
      async function connectQq() {
        const cookie = (store.getSnapshot().qqCookie || '').trim();
        if (!cookie) { store.set({ error: 'importCookieEmpty', errorProvider: 'qq' }); return; }
        /* connecting 一直保持到自动导入结束：粘贴即连接期间不能再触发一次 */
        store.set({ connecting: true, error: null, errorProvider: null, result: null });
        try {
          const res = await api.likedSyncQqConnect(cookie);
          store.set({ qqCookie: '', notice: { provider: 'qq', nickname: (res && res.account && res.account.nickname) || '' } });
          await load();
          await sync('qq');
        } catch (err) {
          store.set({ error: (err && err.message) || String(err), errorProvider: 'qq' });
        } finally {
          store.set({ connecting: false });
        }
      }
      async function sync(provider) {
        if (store.getSnapshot().syncing) return;
        store.set({ syncing: provider, error: null, errorProvider: null, result: null, notice: null });
        try {
          const res = await api.likedSyncAction(provider, 'sync');
          store.set({ syncing: null, result: Object.assign({ provider }, res || {}) });
          if (onChange) onChange(provider, res);
        } catch (err) {
          store.set({ syncing: null, error: (err && err.message) || String(err), errorProvider: provider });
        }
        await load();
      }
      async function disconnect(provider) {
        store.set({ error: null, errorProvider: null, result: null });
        try { await api.likedSyncAction(provider, 'disconnect'); } catch (err) { store.set({ error: (err && err.message) || String(err), errorProvider: provider }); }
        await load();
        if (store.getSnapshot().open && qrProviderFor(provider) === provider) startQr(provider);
      }
      /* QQ：「复制命令」把 copy(document.cookie) 写进剪贴板，用户到 y.qq.com 的 Console 里粘贴执行 */
      async function copyCookieCommand() {
        const cmd = 'copy(document.cookie)';
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(cmd);
          } else {
            const ta = typeof document !== 'undefined' && document.createElement ? document.createElement('textarea') : null;
            if (!ta) return false;
            ta.value = cmd;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
            document.body.removeChild(ta);
            if (!ok) return false;
          }
        } catch {
          return false;
        }
        store.set({ copied: true });
        if (copiedTimer) clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => store.set({ copied: false }), 2000);
        return true;
      }
      /* 在新标签页打开外部网址（QQ 音乐网页版登录） */
      function openUrl(url) {
        try {
          if (typeof window !== 'undefined' && typeof window.open === 'function') window.open(url, '_blank', 'noopener,noreferrer');
        } catch { /* 宿主禁止弹窗时静默：用户可手动打开 */ }
      }
      function dispose() { stopPolling(); if (copiedTimer) { clearTimeout(copiedTimer); copiedTimer = null; } }
      return { source: store, load, open, close, selectTab, autoStartQr, startQr, setQqMode, setQqCookie, connectQq, sync, disconnect, copyCookieCommand, openUrl, dispose };
    }

    function createPreviewService(api) {
      const store = createStore({ status: 'idle', item: null, error: null });
      let timer = null;
      function stopTimer() { if (timer) { clearTimeout(timer); timer = null; } }
      function poll(ready) {
        stopTimer();
        timer = setTimeout(async () => {
          try {
            const s = await api.previewStatus();
            if (s && s.status === 'ready' && s.audioUrl) { store.set({ status: 'idle', item: null }); ready({ audioUrl: s.audioUrl }); return; }
            if (s && s.status === 'fail') { store.set({ status: 'idle', item: null, error: s.error || null }); ready({ error: s.error || '试听失败' }); return; }
            if (s && (s.status === 'downloading' || s.running)) { poll(ready); return; }
          } catch { /* transient — keep polling a bit */ }
          poll(ready);
        }, 2000);
      }
      async function start(item, ready) {
        const snap = store.getSnapshot();
        if (snap.item && snap.item.artist === item.artist && snap.item.title === item.title) return;
        store.set({ status: 'downloading', item, error: null });
        try {
          const res = await api.preview({
            artist: item.artist, title: item.title, album: item.album,
            durationMs: item.durationMs, coverUrl: item.coverUrl, verification: item.verification,
          });
          if (res && res.status === 'ready' && res.audioUrl) {
            store.set({ status: 'idle', item: null });
            ready({ audioUrl: res.audioUrl });
          } else {
            poll(ready);
          }
        } catch (err) {
          store.set({ status: 'idle', item: null, error: (err && err.message) || String(err) });
          ready({ error: (err && err.message) || String(err) });
        }
      }
      function dispose() { stopTimer(); }
      return { source: store, start, dispose };
    }

    /* ================================================================
     * 6a-b. Online playlists service — 各平台「我的歌单」（清单 §3.17，只读）
     *   哪些平台有这个能力、登没登录：以 liked-sync 的 status 为准（providers[平台].playlists.kinds + connected），
     *   界面按声明出来，不写死哪几家。每个平台各自加载：QQ 挂了只坏 QQ 那一组，网易云照常；
     *   退出登录 → 那一组消失、开着的歌单跟着关掉。歌单里的歌都带平台 id，取流直接能播（和 §3.16 配套）。
     * ================================================================ */
    const ONLINE_PAGE = 100;
    function createOnlinePlaylistsService(api) {
      /* providers[平台] = { state: 'idle'|'loading'|'ready'|'error', groups: [{ kind, items }], error }
       * open = { provider, id, name, coverUrl, trackCount, kind, tracks, state: 'loading'|'ready'|'empty'|'error', error, offset, more, busy } */
      const store = createStore({ loaded: false, providers: {}, open: null });
      const loadSeq = {};
      let openSeq = 0;
      const hasCap = (p) => !!(p && p.connected && p.playlists && Array.isArray(p.playlists.kinds) && p.playlists.kinds.length);
      function setProvider(provider, patch) {
        const cur = store.getSnapshot().providers;
        store.set({ providers: Object.assign({}, cur, { [provider]: Object.assign({}, cur[provider] || { state: 'idle', groups: [], error: '' }, patch) }) });
      }
      /* 哪些平台有歌单能力且登录着（status 回不来 = 主机一时够不着 → 原样不动，不清入口；主机没这条路由 → 一组都不出）；已经拿过的平台不重拉 */
      async function sync() {
        let status = null;
        try { status = await api.likedSyncStatus(); } catch { return Object.keys(store.getSnapshot().providers); }
        const all = (status && status.providers) || {};
        const on = Object.keys(all).filter((p) => hasCap(all[p])).sort();
        const cur = store.getSnapshot().providers;
        const providers = {};
        for (const p of on) providers[p] = cur[p] || { state: 'idle', groups: [], error: '' };
        const open = store.getSnapshot().open;
        store.set({ loaded: true, providers, open: open && on.indexOf(open.provider) >= 0 ? open : null });
        for (const p of on) if (providers[p].state === 'idle') load(p);
        return on;
      }
      /* 一个平台的歌单列表；失败只坏这一组（一句人话 + 重试）。同平台晚到的旧回包不认 */
      async function load(provider) {
        if (!api || typeof api.onlinePlaylists !== 'function') return;
        const mine = (loadSeq[provider] || 0) + 1;
        loadSeq[provider] = mine;
        setProvider(provider, { state: 'loading', error: '' });
        let list = null;
        try {
          list = await api.onlinePlaylists(provider);
        } catch (err) {
          if (loadSeq[provider] === mine) setProvider(provider, { state: 'error', error: (err && err.message) || String(err) });
          return;
        }
        if (loadSeq[provider] !== mine || !store.getSnapshot().providers[provider]) return;
        const items = (Array.isArray(list) ? list : []).filter((p) => p && p.id != null && p.name);
        const kinds = items.map((p) => p.kind || 'own').filter((v, i, a) => a.indexOf(v) === i);
        setProvider(provider, { state: 'ready', error: '', groups: kinds.map((kind) => ({ kind, items: items.filter((p) => (p.kind || 'own') === kind) })) });
      }
      function openPlaylist(pl) {
        if (!pl || !pl.provider || pl.id == null) return;
        openSeq++;
        store.set({ open: { provider: pl.provider, id: String(pl.id), name: pl.name || '', coverUrl: pl.coverUrl || null, trackCount: pl.trackCount || 0,
          kind: pl.kind || 'own', tracks: [], state: 'loading', error: '', offset: 0, more: false, busy: false } });
        fetchPage();
      }
      function close() { openSeq++; store.set({ open: null }); }
      /* 一页 100 首；同一首（平台 id 相同）只在第一次出现时留下；关掉 / 换歌单之后晚到的回包丢弃 */
      async function fetchPage() {
        const cur = store.getSnapshot().open;
        if (!cur || cur.busy || (cur.state !== 'loading' && !cur.more) || !api || typeof api.onlinePlaylistTracks !== 'function') return;
        const mine = openSeq;
        store.set({ open: Object.assign({}, cur, { busy: true }) });
        let page = null;
        try {
          page = await api.onlinePlaylistTracks(cur.provider, cur.id, cur.offset, ONLINE_PAGE);
        } catch (err) {
          const now = store.getSnapshot().open;
          if (mine === openSeq && now) store.set({ open: Object.assign({}, now, { busy: false, state: now.tracks.length ? 'ready' : 'error', error: (err && err.message) || String(err) }) });
          return;
        }
        const now = store.getSnapshot().open;
        if (mine !== openSeq || !now) return;
        const seen = new Set(now.tracks.map((tr) => String(tr.platformId)));
        const add = [];
        const raw = (page && Array.isArray(page.tracks) ? page.tracks : []);
        for (const tr of raw) {
          if (!tr || tr.platformId == null || seen.has(String(tr.platformId))) continue;
          seen.add(String(tr.platformId));
          add.push(tr);
        }
        const meta = (page && page.playlist) || {};
        const total = now.tracks.length + add.length;
        store.set({ open: Object.assign({}, now, {
          tracks: now.tracks.concat(add), offset: now.offset + raw.length, more: !!(page && page.more),
          state: total ? 'ready' : 'empty', error: '', busy: false,
          name: meta.name || now.name, coverUrl: meta.coverUrl || now.coverUrl, trackCount: meta.trackCount || now.trackCount || total }) });
      }
      /* 下一页；第一页没拿到（或翻页失败）也能再试 */
      function loadMore() {
        const cur = store.getSnapshot().open;
        if (!cur || cur.busy) return;
        if (cur.state === 'error' && !cur.tracks.length) store.set({ open: Object.assign({}, cur, { state: 'loading', error: '' }) });
        fetchPage();
      }
      /* 歌单里的歌 → 播放器认的曲目：id 带 online: 前缀（主机只认曲库 id，这类不上报）、带平台 id 取流直接播、sources 给行尾平台小标用 */
      function trackOf(provider, tr) {
        const pid = String(tr.platformId);
        const sources = {};
        sources[provider] = { id: pid };
        return {
          id: 'online:' + provider + ':' + pid, platformId: pid, provider,
          title: tr.title || '', artist: tr.artist || '', album: tr.album || '',
          coverUrl: tr.coverUrl || null, duration: tr.durationMs ? Math.round(tr.durationMs / 1000) : null,
          audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(provider) + '&id=' + encodeURIComponent(pid),
          sources,
        };
      }
      function tracksOf(open) { return ((open && open.tracks) || []).map((tr) => trackOf(open.provider, tr)); }
      return { source: store, sync, load, openPlaylist, close, loadMore, tracksOf, trackOf };
    }

    /* ================================================================
     * 6b. Warm service —「缓存转圈」反馈（十期②）
     * pending 里为正在缓存的行；试听缓存同一时刻只能跑一首（Host 单 job +
     * 共享管线锁），所以这里串行预热：整栏播放时整栏行同时转圈，每首就绪
     * 立即解除该行转圈并追加到队列（首首就绪即开播）。同一时间只跑一轮，
     * 转圈期间再点任何一首都被忽略，避免连点重复下载。
     * ================================================================ */
    function createWarmService(preview, player, api, t) { /* t：取流失败原因要说人话（§3.16 第 4 步） */
      const store = createStore({ pending: {}, running: false, rows: [] });
      /* 0.8.29 取流对齐：有平台导入 id 的条目（喜欢列表）→ 先问平台要临时播放地址
       * （主机 stream.js，4 分钟缓存）；平台给得出地址就直接走宿主代理开播，
       * 不下载、不占试听管线；平台给不出（NO_STREAM）→ null，回到既有下载 / 试听流程。
       * 平台顺序与主机 platformIds 同序：netease → qq → qishui（第一个可用者胜出）。
       * §3.16 在线歌直接播：连平台 id 都没有 → api.playSource（主机按歌手 + 歌名搜，
       * 命中写回 sources）再取流；主机也搜不到 → null，回试听 / 入库。 */
      const STREAM_PROVIDERS = ['netease', 'qq', 'qishui'];
      /* onNoStream（可选）：每个平台都给不出整首时，把最后一个平台的原因 { platform, case, message } 告诉它（§3.16 第 4 步） */
      async function streamFirst(item, onNoStream) {
        if (!item || !item.title || !api || typeof api.streamInfo !== 'function') return null;
        const ids = [];
        const sources = item.sources && typeof item.sources === 'object' ? item.sources : {};
        for (const p of STREAM_PROVIDERS) {
          const src = sources[p];
          if (src && src.id != null && String(src.id).trim()) ids.push({ platform: p, id: String(src.id).trim() });
        }
        if (!ids.length && typeof api.playSource === 'function') {
          const hit = await api.playSource(likeKey(item)).catch(() => null);
          if (hit && hit.platform && hit.id != null) ids.push({ platform: hit.platform, id: String(hit.id) });
        }
        if (!ids.length) return null;
        let last = null; // 最后一个平台为什么给不出整首
        for (const { platform, id } of ids) {
          let info = null;
          try {
            info = await api.streamInfo(platform, id);
          } catch (err) {
            last = { platform, case: 'upstream', message: (err && err.message) || '' }; // 主机没应答 / 网络断了
            continue;
          }
          if (info && info.ok && info.url) {
            return {
              provider: platform, id,
              audioUrl: '/dsh-music/stream?provider=' + encodeURIComponent(platform) + '&id=' + encodeURIComponent(id),
              /* §3.16 平台只给 30s 试听（freeTrialInfo）：到点自动切下一首 */
              preview: !!info.preview,
              clipStartMs: info.clipStartMs == null ? null : info.clipStartMs,
            };
          }
          last = { platform, case: (info && info.case) || 'no-audio', message: (info && info.message) || '' };
        }
        if (last && typeof onNoStream === 'function') {
          try { onNoStream(last); } catch { /* 只是提示：调用方出错不影响回退 */ }
        }
        return null;
      }
      function isPending(item) {
        return !!store.getSnapshot().pending[likeKey(item)];
      }
      /* 二十七期：浮层里的试听行（与下载的 matching 行同形）：loading / queued → ready / error；
       * 就绪 / 失败的行留 12s 让人看见结果再收走；同一首在留档期内再点 → 原行翻回 loading（旧计时器作废） */
      let rowSeq = 0;
      const rowTimers = new Map();
      function rowStatus(item, status, extra) {
        const key = likeKey(item);
        const cur = store.getSnapshot().rows || [];
        const idx = cur.findIndex((r) => r.key === key);
        const base = idx >= 0 ? cur[idx] : {
          id: 'p' + (++rowSeq), key, artist: item.artist || '', title: item.title || '',
          album: item.album || '', coverUrl: item.coverUrl || null, durationMs: item.durationMs || null,
        };
        const row = Object.assign({}, base, extra || {}, { status });
        const rows = idx >= 0 ? cur.map((r, i) => (i === idx ? row : r)) : cur.concat([row]);
        if (status === 'loading' || status === 'queued') {
          const oldT = rowTimers.get(row.id);
          if (oldT) { clearTimeout(oldT); rowTimers.delete(row.id); }
        }
        store.set({ rows });
        return row.id;
      }
      function rowDone(item, status, extra) {
        const id = rowStatus(item, status, extra);
        const oldT = rowTimers.get(id);
        if (oldT) clearTimeout(oldT);
        rowTimers.set(id, setTimeout(() => {
          rowTimers.delete(id);
          const rows = (store.getSnapshot().rows || []).filter((r) => r.id !== id);
          store.set({ rows });
        }, 12000));
      }
      function mark(items, on) {
        const next = Object.assign({}, store.getSnapshot().pending);
        for (const it of items || []) {
          const key = likeKey(it);
          if (on) next[key] = true;
          else delete next[key];
        }
        store.set({ pending: next });
      }
      /* §3.16 stream → track：带上 preview / clipStartMs（平台只给 30s 试听时到点自动切歌） */
      function trackOf(item, audioUrl, stream) {
        return {
          id: 'preview:' + likeKey(item),
          title: item.title, artist: item.artist, album: item.album,
          coverUrl: item.coverUrl || null, audioUrl, duration: null,
          preview: !!(stream && stream.preview),
          clipStartMs: stream && stream.clipStartMs != null ? stream.clipStartMs : null,
        };
      }
      function warmOne(item) {
        return new Promise((resolve) => { preview.start(item, (res) => resolve(res || {})); });
      }
      function handle(item, res, replace) {
        if (!res || !res.audioUrl) return false;
        const tr = trackOf(item, res.audioUrl);
        if (replace || !player.source.getSnapshot().track) player.playTracks([tr], 0);
        else player.appendTrack(tr);
        return true;
      }
      /* Whole column: local hits start instantly, the rest warm serially. */
      async function playList(items, findLocal) {
        if (store.getSnapshot().running) return { busy: true };
        const list = items || [];
        const localTracks = [];
        const remote = [];
        for (const it of list) {
          if (!it) continue;
          const lc = findLocal ? findLocal(it) : null;
          if (lc) {
            if (!localTracks.some((tr) => tr.id === lc.id)) localTracks.push(lc);
          } else {
            const hasSources = it.sources && typeof it.sources === 'object' && Object.keys(it.sources).length > 0;
            /* 0.8.29 取流对齐：有平台导入 id 的条目（未核实也能取流）或有核实的 → 可远程播 */
            if (hasSources || it.verification) remote.push(it);
          }
        }
        let started = false;
        if (localTracks.length) {
          player.playTracks(localTracks, 0);
          started = true;
        }
        if (!remote.length) return;
        mark(remote, true);
        /* 二十七期：整栏预热 → 浮层里每首一行：先全部「排队中」，轮到的翻成「缓存中」，就绪即翻绿 */
        for (const it of remote) rowStatus(it, 'queued');
        store.set({ running: true });
        let firstError = null;
        try {
          for (const it of remote) {
            rowStatus(it, 'loading');
            /* 0.8.29 取流对齐：远程条目先问平台要临时地址（不下载、不占试听管线）；
             * 平台无流 → 回到既有串行预热下载。 */
            let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退预热也没成时，行上先说这一句
            const stream = await streamFirst(it, (r) => { why = t ? streamWhyText(t, r) : ''; }).catch(() => null);
            if (stream) {
              const tr = trackOf(it, stream.audioUrl, stream);
              if (!started) { player.playTracks([tr], 0, { source: { kind: 'likes' } }); started = true; }
              else player.appendTrack(tr);
              mark([it], false);
              rowDone(it, 'ready', { audioUrl: stream.audioUrl, preview: stream.preview });
              continue;
            }
            const res = await warmOne(it);
            mark([it], false);
            const note = joinNotes(why, (res && res.error) || ''); // 平台的原因在前、预热没成的原因在后
            if (!res.audioUrl && note && !firstError) firstError = note;
            const ok = handle(it, res, !started);
            rowDone(it, ok ? 'ready' : 'error', ok ? { audioUrl: res.audioUrl } : { note: note || '试听失败' });
            if (ok) started = true;
          }
        } finally {
          mark(remote, false);
          store.set({ running: false });
        }
        return { error: firstError };
      }
      /* Single row: only that row spins, and replaces current track on ready. */
      async function playOne(item) {
        if (store.getSnapshot().running) {
          return isPending(item) ? null : { busy: true };
        }
        mark([item], true);
        rowStatus(item, 'loading');
        store.set({ running: true });
        let err = null;
        try {
          /* 0.8.29 取流对齐：单行点播也先问平台要临时地址；无流 → 既有预热。 */
          let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退预热也没成时，行上和提示里先说这一句
          const stream = await streamFirst(item, (r) => { why = t ? streamWhyText(t, r) : ''; }).catch(() => null);
          if (stream) {
            const tr = trackOf(item, stream.audioUrl, stream);
            player.playTracks([tr], 0);
            mark([item], false);
            rowDone(item, 'ready', { audioUrl: stream.audioUrl, preview: stream.preview });
            return null;
          }
          const res = await warmOne(item);
          if (res && res.error) err = res.error;
          const ok = handle(item, res, true);
          if (!ok && why && !err) err = why; // 预热没说出为什么 → 提示里说平台的原因
          /* 行上两句都说：平台为什么给不出整首在前、预热没成的原因在后 */
          const note = joinNotes(why, (res && res.error) || '');
          rowDone(item, ok ? 'ready' : 'error', ok ? { audioUrl: res.audioUrl } : { note: note || '试听失败' });
        } finally {
          mark([item], false);
          store.set({ running: false });
        }
        return err ? { error: err } : null;
      }
      return { source: store, isPending, playList, playOne, streamFirst };
    }

    /* ================================================================
     * 7a. Loudness equalisation — pure math (no DOM, no Web Audio)
     *     Every track is nudged towards one target loudness so that a queue
     *     mixing quiet and heavily compressed masters stops needing fader rides.
     *     Loudness = power mean over 0.4 s blocks, gated twice (absolute, then
     *     relative) like EBU R128's integrated loudness, minus the K-weighting.
     * ================================================================ */
    const LOUDNESS_STORE = 'dsh-music.loudness';
    const LOUDNESS_LIMIT = 1200;         // 记录最多留这么多首歌（按最近更新淘汰；§3.8 起后台也量，放宽到 1200）
    const LOUD_TARGET_DB = -14;          // 目标响度（常见流媒体的水位）
    const LOUD_MAX_CUT_DB = -8;          // 最多压 8 dB，再狠动态就没了
    const LOUD_MAX_BOOST_DB = 6;         // 最多抬 6 dB
    const LOUD_PEAK_CEILING_DB = -1.5;   // 抬升后峰值不越过这条线
    const LOUD_GATE_DB = -70;            // 绝对门：比这还静的块不算（数字静音 / 底噪）
    const LOUD_BLOCK_SEC = 0.4;          // 一块 0.4 秒：比这短的瞬时不左右整体响度
    const dbToGain = (db) => Math.pow(10, db / 20);

    /* ── §3.10 均衡器（十段，31 Hz – 16 kHz）——只借 dsh-music-panel 的形状（频点、±12 dB、预设品类），代码自己写 ──
     * 频点照倍频程排：第一段低搁架、最后一段高搁架、中间 peaking（RBJ cookbook 的系数，Web Audio 的 BiquadFilterNode 就是它；
     * 搁架斜率 S = 1，与那个节点的默认值一致，所以这里的频响公式算出来 = 节点实际做的）。
     * 余量：抬了多少就先让出多少（看整条频响的最高点）——只有衰减、没有限幅，不变味、不削波，代价是整体略轻一点。 */
    const EQ_FREQS = Object.freeze([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    const EQ_MAX_DB = 12;
    const EQ_Q = 1.4;        /* peaking 段的 Q（约一个倍频程宽） */
    const EQ_PRESETS = Object.freeze({
      flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      pop: [-2, 0, 2, 4, 3, 1, -1, -1, 0, -1],
      classical: [3, 2, 1, 0, 0, 0, -1, 0, 2, 3],
      rock: [5, 4, 2, -1, -2, -1, 1, 3, 4, 5],
      vocal: [-3, -2, -1, 1, 3, 4, 3, 2, 0, -1],
      bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    });
    const EQ_PRESET_LABEL_KEY = (id) => 'setEqPreset' + id.charAt(0).toUpperCase() + id.slice(1);
    const eqRound = (db) => Math.round(db * 10) / 10;
    /* 偏好里读出来的曲线先消毒：夹到 ±12、取整到 0.1 dB、不是数当 0、不够十段补 0、多了截掉 */
    function eqNormalizeBands(list) {
      const src = Array.isArray(list) ? list : [];
      const out = [];
      for (let i = 0; i < EQ_FREQS.length; i += 1) {
        const v = src[i];
        out.push(typeof v === 'number' && isFinite(v) ? eqRound(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, v))) : 0);
      }
      return out;
    }
    const eqIsFlat = (bands) => bands.every((db) => Math.abs(db) < 0.05);
    /* 这套曲线是哪一套：等于某一套预设就是它，动过一段就是「自定义」 */
    function eqPresetFor(bands) {
      const hit = Object.keys(EQ_PRESETS).find((id) => EQ_PRESETS[id].every((db, i) => db === bands[i]));
      return hit || 'custom';
    }
    function eqStateFrom(saved) {
      const p = saved && typeof saved === 'object' ? saved : {};
      const bands = eqNormalizeBands(p.bands);
      return { on: p.on === true, bands, preset: eqPresetFor(bands) };
    }
    const eqKindOf = (i) => (i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking');
    /* 一段的系数（a0 归一）：[b0, b1, b2, a1, a2] */
    function eqCoefficients(kind, freq, db, sampleRate) {
      const A = Math.pow(10, db / 40);
      const w0 = 2 * Math.PI * Math.min(freq, sampleRate * 0.499) / sampleRate;
      const cos = Math.cos(w0);
      const sq = 2 * Math.sqrt(A) * (Math.sin(w0) / 2);
      let b0; let b1; let b2; let a0; let a1; let a2;
      if (kind === 'peaking') {
        const alpha = Math.sin(w0) / (2 * EQ_Q);
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      } else if (kind === 'lowshelf') {
        b0 = A * ((A + 1) - (A - 1) * cos + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cos); b2 = A * ((A + 1) - (A - 1) * cos - sq);
        a0 = (A + 1) + (A - 1) * cos + sq; a1 = -2 * ((A - 1) + (A + 1) * cos); a2 = (A + 1) + (A - 1) * cos - sq;
      } else {
        b0 = A * ((A + 1) + (A - 1) * cos + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cos); b2 = A * ((A + 1) + (A - 1) * cos - sq);
        a0 = (A + 1) - (A - 1) * cos + sq; a1 = 2 * ((A - 1) - (A + 1) * cos); a2 = (A + 1) - (A - 1) * cos - sq;
      }
      return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    }
    /* 一段在某个频点的幅度（dB）：H(e^jw) = (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²) */
    function eqSectionDb(kind, freq, db, sampleRate, at) {
      const [b0, b1, b2, a1, a2] = eqCoefficients(kind, freq, db, sampleRate);
      const w = 2 * Math.PI * at / sampleRate;
      const c1 = Math.cos(w); const s1 = Math.sin(w); const c2 = Math.cos(2 * w); const s2 = Math.sin(2 * w);
      const nr = b0 + b1 * c1 + b2 * c2; const ni = -(b1 * s1 + b2 * s2);
      const dr = 1 + a1 * c1 + a2 * c2; const di = -(a1 * s1 + a2 * s2);
      const ratio = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
      return 20 * Math.log10(ratio || 1e-12);
    }
    /* 整条曲线在某个频点的幅度：各段串在一起，幅度相乘 = 分贝相加 */
    function eqResponseDb(bands, freq, sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      let db = 0;
      for (let i = 0; i < EQ_FREQS.length; i += 1) { if (bands[i]) db += eqSectionDb(eqKindOf(i), EQ_FREQS[i], bands[i], rate, freq); }
      return db;
    }
    /* 曲线图与余量共用的细网格：20 Hz – 20 kHz，每个倍频程 24 个点 */
    const EQ_CURVE_HZ = Object.freeze(Array.from({ length: 241 }, (_, i) => 20 * Math.pow(1000, i / 240)));
    /* 余量（dB，≤ 0）：整条频响的最高点让到 0；平曲线、只有衰减的曲线不用让 */
    function eqHeadroomDb(bands, sampleRate) {
      if (eqIsFlat(bands)) return 0;
      const rate = sampleRate > 0 ? sampleRate : 48000;
      let top = 0;
      for (let i = 0; i < EQ_CURVE_HZ.length; i += 1) top = Math.max(top, eqResponseDb(bands, EQ_CURVE_HZ[i], rate));
      return top > 0 ? -top : 0;
    }

    /** 响度表：add(samples, vol) 喂时间域样本（样本是元素音量 vol 之后的，内部除回去），
     *  read() 出 null（量得还不够）或 { db, sec, gatedSec, peakDb }。
     *  db：过门块的平均功率 → dBFS；sec：累计喂入的秒数；gatedSec：过绝对门的秒数；
     *  peakDb：见过的最大样本（按音量 1 折算）→ dBFS，没见过非零样本就是 null。 */
    function createLoudnessMeter(sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      const block = Math.max(1, Math.round(rate * LOUD_BLOCK_SEC));
      const powers = [];               // 每块的平均功率（音量 1 下）
      let sum = 0;                     // 还没攒满的一块：平方和
      let n = 0;
      let peakRun = 0;                 // 还没攒满的一块里的最大平方
      let sec = 0;
      let peakSq = 0;
      return {
        add(samples, vol) {
          const k = vol > 0 ? 1 / (vol * vol) : 0;
          for (let i = 0; i < samples.length; i += 1) {
            const x = samples[i] * samples[i] * k;
            sum += x;
            n += 1;
            if (x > peakRun) peakRun = x;
            if (n === block) { powers.push(sum / n); if (peakRun > peakSq) peakSq = peakRun; sum = 0; n = 0; peakRun = 0; }
          }
          sec += samples.length / rate;
        },
        read() { return readBlocks(powers, peakSq, sec); },
      };
    }

    /* 过门读数：现场量（边放边量）和离线整首量（§3.8）共用这一段——块不够两块 → null */
    function readBlocks(powers, peakSq, sec) {
      if (powers.length < 2) return null;
      const gate = Math.pow(10, LOUD_GATE_DB / 10);
      let absSum = 0;
      let absN = 0;
      for (const p of powers) { if (p > gate) { absSum += p; absN += 1; } }
      if (absN === 0) return null;
      const rel = (absSum / absN) * 0.1; // 相对门：比「过绝对门的平均」再低 10 dB 的块不算
      let sum2 = 0;
      let n2 = 0;
      for (const p of powers) { if (p > gate && p > rel) { sum2 += p; n2 += 1; } }
      const mean = n2 > 0 ? sum2 / n2 : absSum / absN;
      return {
        db: 10 * Math.log10(Math.max(mean, 1e-12)),
        sec,
        gatedSec: absN * LOUD_BLOCK_SEC,
        peakDb: peakSq > 0 ? 10 * Math.log10(peakSq) : null,
      };
    }

    /* §3.8 离线整首量（思路来自 dsh-music-panel 的「空闲时后台分析」，代码自写）：和现场量同一套量法，
     * 只是喂的是解码后的整段样本（各声道功率取平均，不分左右权重）。分块喂 add(channels, from, to)、不堵界面，喂完 read()。 */
    function createOfflineLoudness(sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      const block = Math.max(1, Math.round(rate * LOUD_BLOCK_SEC));
      const powers = [];               // 每块的平均功率
      let sum = 0;                     // 还没攒满的一块：功率和
      let n = 0;
      let peakRun = 0;                 // 还没攒满的一块里的最大功率（= 最大样本的平方）
      let peakSq = 0;
      let total = 0;                   // 喂进来的帧数
      return {
        add(channels, from, to) {
          const chans = channels.length || 1;
          for (let i = from; i < to; i += 1) {
            let acc = 0;
            for (let c = 0; c < channels.length; c += 1) { const x = channels[c][i]; const sq = x * x; acc += sq; if (sq > peakRun) peakRun = sq; }
            sum += acc / chans;
            n += 1;
            if (n === block) { powers.push(sum / n); if (peakRun > peakSq) peakSq = peakRun; sum = 0; n = 0; peakRun = 0; }
          }
          total += to - from;
        },
        read() { return readBlocks(powers, peakSq, total / rate); },
      };
    }

    /** 该补多少 dB：往目标靠，压不过 LOUD_MAX_CUT_DB、抬不过 LOUD_MAX_BOOST_DB；
     *  抬升还要留出峰值余量（峰值已知时不许越过 LOUD_PEAK_CEILING_DB）。
     *  allowBoost=false（这首歌第一次播，手上只有现场量到的一小段）：只压不抬——
     *  抬错了会把本来够响的歌推到削波。 */
    function loudnessGainDb({ measuredDb, peakDb, allowBoost }) {
      if (typeof measuredDb !== 'number' || !isFinite(measuredDb)) return 0;
      let want = Math.min(LOUD_MAX_BOOST_DB, Math.max(LOUD_MAX_CUT_DB, LOUD_TARGET_DB - measuredDb));
      if (want > 0) {
        if (!allowBoost) return 0;
        if (typeof peakDb === 'number' && isFinite(peakDb)) {
          want = Math.min(want, LOUD_PEAK_CEILING_DB - peakDb);
          if (want <= 0) return 0;
        }
      }
      return want;
    }

    /** 合并同一首歌的两次测量：旧的量够了 30 秒、新的又没多出一半 → 旧的更可信，留旧的；
     *  否则用新的。峰值两次取大，时间用新的。 */
    function mergeLoudnessRecord(old, rec) {
      const peaks = [old && old.p, rec && rec.p].filter((v) => typeof v === 'number' && isFinite(v));
      const p = peaks.length ? Math.max(...peaks) : null;
      if (rec.w === 1) return { ...rec, p }; // §3.8：整首量过的直接作数
      const whole = old && old.w === 1;      // 这首歌整首量过：之后的现场读数只换数字，「整首量过」这个身份留着
      if (old && typeof old.l === 'number' && old.t >= 30 && rec.t < old.t * 1.5) return { ...old, p, at: rec.at };
      return whole ? { ...rec, p, w: 1 } : { ...rec, p };
    }

    /* ── §3.8 ReplayGain（思路来自 dsh-music-panel：先信文件里的标签，没标签的空闲时后台量）。
     * 标签里的增益是相对 89 dB 参考水位的 dB 数：+2 = 这首比参考轻 2 dB。换算成记录用的「dBFS」：
     * l = RG_REF_DB − 增益（参考水位 ≈ −18 dBFS），峰值用标签里的 peak（dBFS）。 ── */
    const RG_REF_DB = -18;
    function tagToSource(tag) {
      if (!tag || typeof tag.gainDb !== 'number' || !isFinite(tag.gainDb)) return null;
      return { kind: 'tag', l: RG_REF_DB - tag.gainDb, p: typeof tag.peakDb === 'number' && isFinite(tag.peakDb) ? tag.peakDb : null };
    }
    /* 这首歌按哪个数补：自己整首量过的记录 > 文件里的标签 > 现场量的零碎记录；都没有 → null */
    function loudSourceFor(rec, tag) {
      const usable = rec && typeof rec.l === 'number' && isFinite(rec.l);
      if (usable && (rec.w === 1 || !tag || typeof tag.gainDb !== 'number')) return { kind: 'record', l: rec.l, p: rec.p };
      return tagToSource(tag) || (usable ? { kind: 'record', l: rec.l, p: rec.p } : null);
    }
    /* 后台预量的限度：超过这个大小的文件不拉不译（解码开来的内存是它的好几倍）；一次喂几秒；过门时长不够就不存 */
    const PREMEASURE_MAX_BYTES = 50 * 1024 * 1024;
    const PREMEASURE_CHUNK_SEC = 2;
    const PREMEASURE_MIN_SEC = 10;
    const JOB_ABORT = { abort: true };

    /* 记录落在 localStorage：{ v: 1, recs: { key: { l: 响度 dB, p: 峰值 dB, t: 量过的秒数, at: 毫秒时间戳 } } } */
    function readLoudness() {
      try {
        const data = JSON.parse(localStorage.getItem(LOUDNESS_STORE) || 'null');
        return data && data.v === 1 && data.recs && typeof data.recs === 'object' && !Array.isArray(data.recs)
          ? { v: 1, recs: data.recs } : { v: 1, recs: {} };
      } catch { return { v: 1, recs: {} }; }
    }
    function saveLoudness(data) {
      const keys = Object.keys(data.recs);
      if (keys.length > LOUDNESS_LIMIT) {
        keys.sort((a, b) => (data.recs[a].at || 0) - (data.recs[b].at || 0));
        for (const key of keys.slice(0, keys.length - LOUDNESS_LIMIT)) delete data.recs[key];
      }
      try { localStorage.setItem(LOUDNESS_STORE, JSON.stringify({ v: 1, recs: data.recs })); } catch { /* 存不下就算了：均衡是锦上添花 */ }
    }

    /* ================================================================
     * 7. Player engine — singleton audio, survives panel navigation
     * ================================================================ */
    /* §3.3 睡眠定时器的档位（分钟）。播放栏上的按钮按这个顺序轮换，迷你条 ··· 菜单里平铺成三项。 */
    const SLEEP_CHOICES = Object.freeze([15, 30, 60]);

    /* §3.9 无缝接播的纯规则（player.rules 暴露给测试）。
     * FADE_CHOICES：曲间衔接的档位（秒）——0 = 播完直接接着放；1 / 2 / 3 = 曲末交叉淡入几秒。FADE_STEP_MS：淡入每一步的时长。
     * canPreload：哪些歌值得提前装进备用元素——只认本地文件（/dsh-music/audio/…）：同源、地址不过期；
     *   在线流的地址带签名会过期，试听片段和提示音又短，都不装。 */
    const FADE_CHOICES = Object.freeze([0, 1, 2, 3]);
    const FADE_STEP_MS = 30;
    function canPreload(tr) {
      return !!(tr && !tr.preview && typeof tr.audioUrl === 'string' && tr.audioUrl.indexOf('/dsh-music/audio/') === 0);
    }
    /* 放完当前这首会接哪一首（队列里的下标；−1 = 说不准 / 没有下一首）。和 advance(true) 一步一样一步：
     *   「播完这首停」→ 不接；挂着「下一首播放」→ 排在当前歌后面、离得最近的那一行（随机 / 单曲循环也照它）；
     *   随机（现抽）、单曲循环（原地重播）→ 说不准；当前是库里的歌 → 主机那套顺序（队列里排在它后面的那一个，到队尾回头），
     *   没有主机可用（api.playbackNext 不在）才按本地的顺序（到队尾只有列表循环才回头）；其余（在线 / 试听当前）按本地的顺序。
     * hostIds = 报给主机的那份队列（hostQueueIds）；下标按这首歌在 queue 里第一个出现处算（playById 也是这么找的）。 */
    function predictNextIndex(view, hostIds, opts) {
      const { queue, queueIndex, upNext, shuffle, repeat, sleepAfter, track } = view;
      if (!queue || queue.length < 2 || queueIndex < 0 || queueIndex >= queue.length || sleepAfter) return -1;
      if (upNext && upNext.length) {
        for (let i = queueIndex + 1; i < queue.length; i += 1) if (upNext.includes(queue[i])) return i;
      }
      if (shuffle || repeat === 'one') return -1;
      const cur = track && track.id;
      if (cur && /^[0-9a-f]{8,}$/.test(cur) && opts && opts.hostDecides) {
        const ids = Array.isArray(hostIds) ? hostIds : [];
        if (!ids.length) return -1;
        const nid = ids[(ids.indexOf(cur) + 1) % ids.length];
        if (!nid || nid === cur) return -1; /* 又轮到这一首：原地重播，不预装 */
        const idx = queue.findIndex((tr) => tr && tr.id === nid);
        return idx < 0 || idx === queueIndex ? -1 : idx;
      }
      const next = queueIndex + 1;
      if (next >= queue.length) return repeat === 'all' ? 0 : -1;
      return next;
    }

    function createPlayer(t, api, onHistoryEvent, diag, hooks) {
      const prefs = readPrefs();
      const loudRecs = readLoudness();
      /* §3.8：曲库里每首歌的事实（ReplayGain 标签 / 文件大小 / 地址），曲库列表一到就登记；后台预量的簿子 */
      const loudFacts = new Map();
      const jobTried = new Set();      // 这一轮里量过 / 量砸了的（砸了的这轮不再试，免得空转）
      let jobBusy = false;            // 正在量一首
      let jobTimer = null;
      let jobGen = 0;                 // 作废号：一放歌 / 关均衡 / 停用就 +1，跑着的那一遍自己退出
      let disposed = false;
      const store = createStore({
        track: null,
        playing: false,
        loading: false,
        position: 0,
        seekVersion: 0,
        duration: 0,
        volume: typeof prefs.volume === 'number' ? Math.min(1, Math.max(0, prefs.volume)) : 0.9,
        muted: !!prefs.muted,
        queue: [],
        queueIndex: -1,
        source: null, /* 三十三期：这份队列从哪来（{kind:'likes'|'playlist'|…}）；界面据此说清「正在播放的是什么」 */
        upNext: [], /* §3.4「下一首播放」挂起的条目（队列里的对象引用；只认排在当前歌后面的那些） */
        shuffle: !!prefs.shuffle,
        repeat: prefs.repeat === 'all' || prefs.repeat === 'one' ? prefs.repeat : 'off',
        error: null,
        errorCase: null, /* §3.1 这次失败的分类（missing / platform / network / unsupported / blocked / gone）：界面据此决定给不给「重新扫描」 */
        rescanning: false, /* 「重新扫描」正在跑 */
        soundSeq: 0, /* 出过几次声（每收到一次 playing 事件 +1）：§3.5 模型点歌靠它认「这一次真的出声了」，不被上一首残留的 playing 骗过去 */
        duck: { active: false, level: 1, fadeMs: 0, reasons: [], mul: 1 }, /* §3.6 说话 / 朗读时压低音量：请求压到多少（level）、现在真的乘着的倍率（mul） */
        /* §3.2 重开之后摆回来的那一首（队列、歌名、位置都在，还没出声）：按播放 = 从原位置接着放；一装歌就清掉 */
        resumable: false,
        autoSkip: prefs.autoSkip !== false, /* §3.1 放不出来时自动跳下一首（设置里可关） */
        /* §3.9 曲间衔接（秒）：0 = 播完直接接着放（下一首是本地歌时提前装好，不等加载）；1 / 2 / 3 = 曲末交叉淡入几秒。存偏好。 */
        crossfade: FADE_CHOICES.includes(Number(prefs.crossfade)) ? Number(prefs.crossfade) : 0,
        /* §3.10 均衡器：开关和十段曲线存偏好（eq: { on, bands }），preset 由曲线推出来不存；
         * eqBypassed = 这首歌 / 这个环境用不了（跨源探不通、上下文卡死、内核没有 Web Audio），原样输出、照常放 */
        eq: eqStateFrom(prefs.eq),
        eqBypassed: false,
        /* §3.3 睡眠定时器：sleepAt 截止时间戳（墙钟；过期的不再恢复）、sleepMinutes 选的档（非档位的自定值记 0）、
         * sleepAfter「播完这首停」、sleepLeftMs 倒计时（每秒更新，给界面显示）。前两样存偏好，重开之后对得上。 */
        sleepAt: typeof prefs.sleepAt === 'number' && prefs.sleepAt > Date.now() ? prefs.sleepAt : null,
        sleepMinutes: typeof prefs.sleepMinutes === 'number' ? prefs.sleepMinutes : 0,
        sleepAfter: !!prefs.sleepAfter,
        sleepLeftMs: 0,
        /* 响度均衡：开关存在偏好里（loudness），状态给设置页显示（idle 没接管 / waiting 等页面被点一下 / active 正在补 / unavailable 这个环境用不了） */
        loudnessEnabled: prefs.loudness !== false,
        loudness: { state: 'idle', measuredDb: null, gainDb: 0, peakDb: null, saved: Object.keys(loudRecs.recs).length, from: null }, /* from：这个数从哪来（record 自己量的 / tag 文件标签 / null 现场量的） */
      });

      const hasAudio = typeof Audio !== 'undefined';
      const cleanups = [];
      let audio = hasAudio ? new Audio() : null;   /* let：响度均衡「逃生」/ §3.9 换手时会换成别的元素接着放 */
      /* §3.9 无缝接播（思路来自 dsh-music-panel 的预加载下一首，代码自写）：
       *   deck  = 备用元素里提前装好的「下一首」，播完直接换成它接着放，不等加载；
       *   spare = 挂着备用监听、还没装歌的元素；pool = 退役了还能再用的元素（最多 POOL_MAX 个）。
       * 一个元素只能被 Web Audio 接管一次：接管过的记在 graphs 里（源节点 + 分析器这两样不可重建），换手时图跟着元素走，
       * 补偿增益 / 均衡器那一串每次接回时重建。退役的被接管元素照旧能回收——图重新接上就行。 */
      const POOL_MAX = 2;
      let deck = null;               // { el, id, track, url, cross, ready, gen }
      let spare = null;
      const pool = [];
      const graphs = new Map();      // 被接管过的元素 → { source, analyser }
      let deckGen = 0;               // 备用元素作废号：换装 / 丢弃时 +1，慢半拍的回调据此作罢
      const deckFailed = new Set();  // 预装时出过错的曲目 id（不再反复装；轮到它当主角时再按正常流程来）
      let fade = null;               // 正在淡出的那一份旧元素：{ el, steps, i, timer }
      let armTimer = null;           // 「看看该不该预装」的防抖
      let advancing = null;          // 进行中的自动接播 { key: 当前曲目 id, run }（曲末淡入已经接上了，旧的那份随后播完就不再接一次）

      /* 多窗口主从（思路来自 dsh-music-panel 的 leader 仲裁，写法更省事）：
       * 同一个 profile 开了几扇窗口时只有「主」出声——主 = 持有 navigator.locks 那把锁的窗口。
       * 别的窗口要点播放：先广播一句「让一让」，主听见就停手放锁，锁按先来后到交给排队的那扇；
       * 窗口关了锁自动放，下一扇排队的不用等。哪扇窗口点了播放，最后就是哪扇出声。
       * 两样 API 缺一个（老内核、非安全上下文、测试环境）就不仲裁，跟以前一样各播各的。
       * 出声的唯一闸口是 audio.play()：这里把它包一层，所有播放路径（点播 / 续播 / 上下首 / 系统媒体键）都先过主从这一关。 */
      const LOCK = 'dsh-music.player';
      const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(LOCK) : null;
      const canElect = !!channel && hasAudio && typeof navigator !== 'undefined' && !!navigator.locks;
      let leader = false;     // 出声权在不在自己手里（只有能仲裁时才用得上）
      let release = null;     // 主窗口放锁用（dispose、听见「让一让」时调）
      let waiting = null;     // 正在排队等锁的那一次（连点几下播放也只排一次）
      let intent = 0;         // 播放意图流水号：等锁期间被 pause / stop 打断的，拿到锁也不再播
      const abort = () => Object.assign(new Error('interrupted'), { name: 'AbortError' }); // 与浏览器同款的「被打断」
      function takeLeadership() {
        if (leader) return Promise.resolve();
        if (!waiting) {
          waiting = new Promise((resolve) => {
            const ask = setInterval(() => channel.postMessage(0), 1000); // 主窗口没听见（正忙着换主）就每秒再喊一声
            channel.postMessage(0);                                       // 让一让：主窗口听见就停手放锁
            const stepDown = () => { leader = false; release = null; waiting = null; dropDeck('leadership'); audio.pause(); }; // 锁交出去了：停手（§3.9：备用元素也丢掉，出声的不在这扇窗口）
            navigator.locks.request(LOCK, () => new Promise((done) => { clearInterval(ask); leader = true; release = done; resolve(); }))
              .then(stepDown, () => { clearInterval(ask); resolve(); }); // 锁交出去了 / 锁本身出错（当没仲裁，照常播）
          });
        }
        return waiting;
      }
      if (channel) {
        channel.onmessage = () => { if (release) release(); };
        cleanups.push(() => { channel.close(); if (release) release(); });
      }

      let wantPlay = false;    // 现在是不是「想播」（play() 调过且没被打断）：跨源加载失败退回重载时据此接着播
      /* 给元素装 play / pause 的包装：最里层记「想播」，外面套多窗口主从（每个新元素都要装一次） */
      const wrapped = new WeakSet(); // 装过包装的元素（§3.9：池里回收的元素不套第二层）
      function wrapElement(el) {
        if (wrapped.has(el)) return;
        wrapped.add(el);
        const rawPlay = el.play.bind(el);
        el.play = () => {
          const seq = loadSeq;
          wantPlay = true;
          const p = rawPlay();
          if (p && p.catch) p.catch(() => { if (seq === loadSeq) wantPlay = false; });
          return p;
        };
        if (!canElect) return;
        const native = { play: el.play, pause: el.pause.bind(el) };
        el.play = () => { const n = ++intent; return takeLeadership().then(() => (n === intent ? native.play() : Promise.reject(abort()))); };
        /* 只有当前主元素的 pause 才打断等锁的播放（§3.9：换手时退役的旧元素不能把新主元素的 play 顶掉） */
        el.pause = () => { if (el === audio) intent += 1; native.pause(); };
      }

      const set = (patch) => store.set(patch);
      const snap = () => store.getSnapshot();
      /* §3.8：放完了 / 暂停了 / 停了 → 歇一会儿看看有没有能后台量的歌 */
      let wasPlaying = false;
      store.subscribe(() => { const p = snap().playing; if (wasPlaying && !p) kickLoudnessJob(800); wasPlaying = p; });
      /* §3.9：队列 / 当前下标 / 挂起的「下一首播放」/ 模式 / 「播完这首停」/ 衔接设置 / 当前这首歌变了 → 看看备用元素里该装哪一首。
       * 按引用比；位置心跳只改 position，不触发。 */
      let armKey = null;
      store.subscribe(() => {
        const s = snap();
        const key = [s.queue, s.queueIndex, s.upNext, s.repeat, s.shuffle, s.sleepAfter, s.crossfade, s.track];
        const changed = !armKey || key.some((v, i) => v !== armKey[i]);
        armKey = key;
        if (changed) scheduleArm();
      });
      const setLoud = (patch) => set({ loudness: { ...snap().loudness, ...patch } });

      /* S3 listening history: fire-and-forget report on natural track end
       * (skipped=false) and manual switches (skipped=true). Values are read
       * synchronously before any state change; failures never affect playback. */
      /* Preview tracks carry a synthetic "preview:" id — never report them to
       * history or push them into the Host playback queue (S1-003 validates
       * real library ids only). */
      /* §3.2 重启续播：队列整份怎么存——库里的记 id；没入库的在线 / 试听条目只留播放要用的那几个字段
       * （主机端另有一份白名单，两边的 audioUrl 都只认 /dsh-music/ 开头的本站地址）。存不了（既不是库里的、地址又不是本站的）给 null。 */
      function resumeEntry(tr) {
        if (!tr || typeof tr !== 'object') return null;
        if (isLibraryId(tr.id)) return tr.id;
        if (typeof tr.id !== 'string' || !tr.id || tr.id.length > 512) return null;
        if (typeof tr.audioUrl !== 'string' || tr.audioUrl.indexOf('/dsh-music/') !== 0) return null;
        return {
          id: tr.id, title: tr.title, artist: tr.artist, album: tr.album, audioUrl: tr.audioUrl, coverUrl: tr.coverUrl,
          duration: tr.duration, preview: !!tr.preview, clipStartMs: tr.clipStartMs,
        };
      }
      /* 队列超过 RESUME_MAX 条（整库「播放全部」）只带当前这首往后的那一段：队列里排在前头的照旧在，重开之后接着往下放；
       * 主机那头超过上限是整份上报都不收，所以这里先截。下标按「存下来的这几条」重新数。 */
      const RESUME_MAX = 500;
      function resumeView(queue, index) {
        const list = Array.isArray(queue) ? queue : [];
        const from = list.length > RESUME_MAX ? Math.max(0, Math.min(Math.max(index, 0), list.length - RESUME_MAX)) : 0;
        const out = [];
        let at = -1;
        for (let i = from; i < Math.min(list.length, from + RESUME_MAX); i += 1) {
          const e = resumeEntry(list[i]);
          if (!e) continue;
          if (i === index) at = out.length;
          out.push(e);
        }
        return { queueFull: out, queueIndex: at };
      }
      /* 存档里的行内条目 → 队列里能播的对象（和点「我喜欢」时现装的那条同一个形状，id 不变：列表里照样认得出是当前这首） */
      function resumeTrack(e) {
        if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) return null;
        if (typeof e.audioUrl !== 'string' || e.audioUrl.indexOf('/dsh-music/') !== 0) return null;
        return {
          id: e.id, title: e.title || e.id, artist: e.artist || '', album: e.album || '', coverUrl: e.coverUrl || null, audioUrl: e.audioUrl,
          duration: Number(e.duration) > 0 ? Number(e.duration) : 0, preview: !!e.preview,
          clipStartMs: Number(e.clipStartMs) >= 0 ? Number(e.clipStartMs) : null,
        };
      }

      function isLibraryId(id) {
        return typeof id === 'string' && /^[0-9a-f]{8,}$/.test(id);
      }

      function report(track, skipped) {
        if (!track || !track.id || !isLibraryId(track.id)) return;
        const s = snap();
        const completion = s.duration > 0
          ? Math.min(1, Math.max(0, s.position / s.duration))
          : 0;
        try {
          void fetch(resolveUrl('/dsh-music/api/history'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trackId: track.id, completion, skipped }),
          }).then((res) => {
            /* 事件已落库 → 通知历史服务即时刷新统计/排行（best-effort）。 */
            if (res && res.ok && typeof onHistoryEvent === 'function') {
              try { onHistoryEvent(); } catch { /* 刷新失败不影响播放 */ }
            }
          }).catch(() => { /* best-effort */ });
        } catch { /* best-effort */ }
      }

      /* 监听按元素记（§3.9：主元素、备用元素各有各的一组）：摘掉某一个元素的整组，不碰别的元素 */
      const elCleanups = new Map(); // 元素 → 摘监听的回调
      function listen(target, name, fn) {
        target.addEventListener(name, fn);
        let list = elCleanups.get(target);
        if (!list) { list = []; elCleanups.set(target, list); }
        list.push(() => target.removeEventListener(name, fn));
      }
      function unbind(el) {
        const list = elCleanups.get(el);
        if (!list) return;
        elCleanups.delete(el);
        for (const fn of list) { try { fn(); } catch { /* ignore */ } }
      }

      /* navigator.mediaSession（系统媒体卡片：Windows SMTC / macOS 播放中心）；老内核 / 测试环境里是 null */
      const mediaSession = () => {
        try { return typeof MediaMetadata === 'undefined' ? null : navigator.mediaSession || null; } catch { return null; }
      };

      /* 系统卡片的三条经验（Folia 与 dsh-music-panel 踩坑记录 §151）：
       * ① 时长有效后才发，且先 setPositionState 再换 metadata——时长还是 0 就换，Chromium 会把整张卡片摘掉；
       * ② 封面交给系统前抓成最长边 512 的 JPEG data URL——桌面壳的代理图系统加载器取不到，原图又动辄几 MB；
       * ③ 卡片只在 stop()（队列真空了）时清，换源期间保留上一张。 */
      const covers = new Map(); // 封面地址 → 系统卡片用的 artwork（Promise，最多留 60 张）
      let card = null;          // 卡片上已经是哪首歌 + 哪张封面：任一变了才重写
      let artwork = [];         // 当前这首歌已抓到的封面（没封面 / 还没回来就是空）

      function publishCard() {
        try {
          const { track, duration: known } = snap();
          const duration = known || (isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : 0);
          const key = track && duration > 0 ? [track.id, artwork[0] && artwork[0].src].join('\n') : null;
          const ms = mediaSession();
          if (!ms || !audio || !key || key === card) return; // key 为 null：时间轴还没好，loadedmetadata / playing 后会再发
          card = key;
          ms.setPositionState({ duration, position: Math.min(audio.currentTime, duration), playbackRate: audio.playbackRate || 1 });
          ms.metadata = new MediaMetadata({ title: track.title || '', artist: track.artist || '', album: track.album || '', artwork });
        } catch { /* MediaSession unsupported — playback still works */ }
      }

      /* 抓成缩到最长边 512 的 JPEG data URL；取不到就原样给地址（公网 https 图系统加载器自己能取） */
      function coverArt(url) {
        if (!covers.has(url)) {
          covers.set(url, fetch(resolveUrl(url)).then((r) => r.blob()).then((blob) => createImageBitmap(blob)).then((img) => {
            const k = Math.min(1, 512 / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * k));
            canvas.height = Math.max(1, Math.round(img.height * k));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            return [{ src: canvas.toDataURL('image/jpeg', 0.85), type: 'image/jpeg' }];
          }).catch(() => [{ src: resolveUrl(url) }]));
          if (covers.size > 60) covers.delete(covers.keys().next().value);
        }
        return covers.get(url);
      }

      /* ── 响度均衡（Web Audio）：量着放、边放边补 ─────────────────────────────
       * 接管 = createMediaElementSource(audio) → 分析节点（只读样本，不改动声音）→ 增益节点（补多少）→ 出口。
       * Chromium 里元素的音量 / 静音在进图之前就已生效：所以量到的样本按当时音量除回去，静音时不量。
       *
       * 跨源（桌面版：页面在 dsh-app://app，音频在 127.0.0.1 回环源）必须先带 crossorigin="anonymous" 才能接管——
       * 不带的话浏览器照样放，但接进 Web Audio 后输出的是整段数字静音。所以加载前先探一次（probeMediaCors）：
       * 探得过才带，并给地址加 cors=1（与「不带 crossorigin」的缓存条目分开，免得开关一切换就读到没有跨源头的旧响应）；
       * 探不过 / 超时就不带，这首歌照常放，只是不均衡。
       * 元素一旦被接管就回不去了：同一个元素再去掉 crossorigin 放跨源地址同样是哑的。所以凡是「已接管 + 跨源 +
       * 不带 crossorigin」的加载（均衡关掉了 / 这条路探不通 / 退回过）都先换一个干净的元素（swapElement）。
       *
       * 三道兜底，都是换成一个新的 <audio> 元素原地接着放（保留进度），本页面的响度均衡到此为止或对这条路停用：
       *   ① 上下文 3 秒不是 running（被系统挂起 / 丢了）——被接管的元素此时是哑的；
       *   ② 接管后一直是数字静音（跨源带 crossorigin、这条路却从没出过一个非零样本）；
       *   ③ 带 crossorigin 加载失败——同一个地址去掉 crossorigin 重载（元素已被接管就换元素），不算播放出错。 */
      const AudioCtor = typeof AudioContext !== 'undefined' ? AudioContext : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      let actx = null;         // AudioContext（第一次要用时才建，整个页面共用）
      let source = null;       // createMediaElementSource 的节点：非空 = 当前元素已被接管
      let analyser = null;
      let trim = null;         // 增益节点
      let eqChain = null;      // §3.10 均衡器那一串（余量增益 + 10 个滤波器）；非空 = 接在分析器与补偿增益之间
      let eqBandsLive = null;  // §3.10 那一串现在用的曲线（拧的时候只动变了的那几段）
      let eqBypassed = false;  // §3.10 均衡器现在使不上劲（与状态里的 eqBypassed 同步）
      let wave = null;         // 分析节点的时间域样本
      let since = 0;           // 上次取样本时上下文走到第几秒
      let stuck = 0;           // 上下文不是 running 的累计秒数
      let silentFor = 0;       // 这一首连续「全零」又确实在往前走的秒数
      let lastPos = -1;        // 上次取样本时元素播到第几秒（判断「确实在往前走」）
      let timer = null;        // 取样本的定时器
      let loudDead = false;    // 这个页面的 Web Audio 救不回来 → 不再试
      let live = null;         // 当前这首歌的测量与已用的补偿
      let loadSeq = 0;         // 加载流水号：过期的那次加载不再动元素
      let revertGen = 0;       // 「退回不带 crossorigin 重载」的次数：play() 的拒绝若属于重载前那次加载，就不算出错
      const corsMemo = new Map();     // 路由前缀 → 能否按 CORS 读（探测 / 加载失败的经验）
      const noCorsFor = new Set();    // 逃生时确认「只能不带 crossorigin 播」的路由前缀
      const heardOn = new Set();      // 带着 crossorigin 出过声的路由前缀 → 之后的静音是内容本身
      const probes = new Map();       // 进行中的探测（同一路由只探一次）
      const note = (event, detail) => { try { if (diag) diag({ event, detail }); } catch { /* 诊断不能反过来弄坏播放 */ } };
      /* §3.1 播放失败策略：一首放不出来 → 停住并把原因说成人话，队列里还有下一首就稍等 3 秒自动跳过去；
       *  连着放坏就停住（最多连跳 2 次：第 1、2 首坏各等 3 秒跳过，第 3 首再坏就停——多半不是某一首的问题）。
       *  开关在设置里（autoSkip）。规则集中在这几个纯函数里（player.rules 暴露给测试），界面与诊断只消费结论。 */
      const SKIP_DELAY_MS = 3000;
      const MAX_CONSECUTIVE_SKIPS = 2;
      function hasNextTrack() {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue || queue.length < 2 || queueIndex < 0) return false;
        return !!(shuffle || repeat === 'all' || queueIndex + 1 < queue.length);
      }

      /* §3.4 队列三件套：三个纯运算，不碰音频元素。当前歌的下标按位置推（不按对象找：
       * 同一首在队列里可能有两份，按引用认会认到前面那份）。 */
      function queueInsertAfter(queue, index, item) {
        const at = Math.min(Math.max(index + 1, 0), queue.length);
        return [...queue.slice(0, at), item, ...queue.slice(at)];
      }
      /* 把 from 那一行挪到最终顺序里的第 to 位（越界夹住） */
      function queueMove(queue, from, to) {
        if (from < 0 || from >= queue.length) return queue.slice();
        const rest = queue.filter((_x, i) => i !== from);
        rest.splice(Math.min(Math.max(to, 0), rest.length), 0, queue[from]);
        return rest;
      }
      function queueRemove(queue, index) {
        return queue.filter((_x, i) => i !== index);
      }
      function afterFailure({ autoSkip, streak, hasNext }) {
        if (!autoSkip || !hasNext || streak > MAX_CONSECUTIVE_SKIPS) return 'hold';
        return 'skip';
      }
      /* 失败分类：元素的错误码 + 放不出来之后对同一个地址的一次探测（status 0 = 没探到）。
       *  错误码 2 = 网络断了、3 = 解到一半坏了，不用探；4（源不支持）最含糊——文件 404、格式放不了、
       *  平台没给流在浏览器里长得一模一样，所以要看主机这条路到底回了什么。 */
      function classifyFailure({ mediaCode, status, isStream }) {
        if (mediaCode === 2 || status === 0) return 'network';
        if (mediaCode === 3 || status === 415 || status === 422) return 'unsupported';
        if (status === 404 || status === 410) return isStream ? 'platform' : 'missing';
        if (status >= 400) return 'network'; /* 401 / 403 / 408 / 5xx：平台或网络那边出了问题 */
        if (status >= 200 && status < 300) return 'unsupported'; /* 文件在、也给得出来，却解不出来 */
        return isStream ? 'platform' : 'missing'; /* 没探到结论：按这条路是谁的来定 */
      }
      const isStreamTrack = (track) => !!track && String(track.audioUrl || '').includes('/dsh-music/stream');
      const providerOf = (track) => {
        try { return new URL(String((track && track.audioUrl) || ''), baseUrl).searchParams.get('provider') || ''; } catch { return ''; }
      };
      let skipTimer = null;
      let failStreak = 0;
      let failedSeq = -1; // 这次加载（loadSeq）已经报过失败：元素的 error 事件和 play() 的拒绝说的是同一件事
      let rescanBusy = false;
      const clearSkipTimer = () => { if (skipTimer) { clearTimeout(skipTimer); skipTimer = null; } };
      /* 任何手动动作（播 / 停 / 上下首 / 选歌 / 换队列）都作废这次自动跳，streak 也归零；
       * loadTrack 与失败链里的 skipFailed 只作废挂起的跳、不清 streak——不能把连续失败的计数抹掉。
       * 放出来了（playing 事件）计数也归零：中间隔着一首好歌就不算「连着坏」。 */
      function clearSkip() { clearSkipTimer(); failStreak = 0; }
      /* 分类 → 人话文案（诊断里带机器用的 case，界面只说用户要听的那句） */
      function failText(kase, track, info) {
        if (kase === 'platform') {
          const provider = providerOf(track);
          /* §3.16 第 4 步：主机在 404 里说明了原因（地区没有 / 要 VIP / 要登录）就说那句；没说明（no-audio）用通用的一句 */
          const why = streamWhyText(t, { case: info && info.upstreamCase, platform: provider });
          if (why) return why;
          return fmt(t('audioFailPlatform'), { platform: platformName(t, provider) });
        }
        return t(kase === 'network' ? 'audioFailNetwork'
          : kase === 'unsupported' ? 'audioFailUnsupported'
            : kase === 'blocked' ? 'audioFailBlocked'
              : kase === 'gone' ? 'audioFailGone' : 'audioFailMissing');
      }
      /* 放不出来之后对同一个地址再问一句「这条路到底回没回」：带 Range 的请求只要 1 个字节（与响度探测同一个形状）。
       *  回包给状态码和错误体里的 code / case；600 毫秒没回、网络异常 → status 0。 */
      function probeFailure(url) {
        return new Promise((resolve) => {
          let done = false;
          const finish = (value) => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
          const timer = setTimeout(() => finish({ status: 0 }), 600);
          try {
            fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Range: 'bytes=0-1' } })
              .then(async (res) => {
                const status = res.status;
                if (!(status >= 400)) return finish({ status });
                let body = null;
                try { body = await res.json(); } catch { body = null; }
                finish({ status, code: (body && body.code) || null, upstreamCase: (body && body.case) || null });
              }, () => finish({ status: 0 }));
          } catch { finish({ status: 0 }); }
        });
      }
      /* 元素报错：错误码 2 / 3 当场有结论；其余等探测回来再说（期间换了歌就不算了）。 */
      function onElementError(el) {
        if (failedSeq === loadSeq) return;
        failedSeq = loadSeq;
        const mediaCode = el && el.error && typeof el.error.code === 'number' ? el.error.code : null;
        if (mediaCode === 2 || mediaCode === 3) { failPlayback({ mediaCode }); return; }
        const seq = loadSeq;
        const url = (el && (el.currentSrc || el.src)) || '';
        probeFailure(url).then((probe) => { if (seq === loadSeq) failPlayback({ mediaCode, ...probe }); });
      }
      /* play() 的拒绝：被打断不算；自动播放被浏览器拦住 → 停住等用户点（不算放坏、不跳）；其余当元素出错 */
      function onPlayRejected(err) {
        if (err && err.name === 'AbortError') return; // superseded by a newer load
        if (err && err.name === 'NotAllowedError') {
          clearSkipTimer();
          note('playback.blocked', { name: err.name, track: snap().track ? snap().track.id : null });
          set({ playing: false, loading: false, error: t('audioFailBlocked'), errorCase: 'blocked' });
          return;
        }
        onElementError(audio);
      }
      /* 所有「放不出来」的收口：记一条诊断（分类 + 错误码 + HTTP 状态）、摆上文案，再按 afterFailure 决定跳不跳。 */
      function failPlayback(info) {
        const track = snap().track;
        const kase = classifyFailure({ mediaCode: info.mediaCode, status: info.status, isStream: isStreamTrack(track) });
        note('playback.failed', {
          case: kase, mediaCode: info.mediaCode || null, httpStatus: typeof info.status === 'number' ? info.status : null,
          code: info.code || null, upstreamCase: info.upstreamCase || null, track: track ? track.id : null,
        });
        failStreak += 1;
        const action = afterFailure({ autoSkip: snap().autoSkip, streak: failStreak, hasNext: hasNextTrack() });
        set({ playing: false, loading: false, error: failText(kase, track, info), errorCase: kase });
        if (action === 'skip') {
          skipTimer = setTimeout(() => { skipTimer = null; skipFailed(); }, SKIP_DELAY_MS);
        }
      }
      /* 失败后的「跳下一首」：什么模式都换一首（单曲循环也照跳，不然会卡死在同一首上）；
       *  随机模式随机换一首，顺序模式播到队尾只有循环播放才回头。 */
      function skipFailed() {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue || queueIndex < 0 || queueIndex >= queue.length) return;
        const up = takeUpNext(); /* §3.4：挂着「下一首播放」就先放它 */
        if (up >= 0) {
          set({ queueIndex: up });
          loadTrack(queue[up], true);
          syncHost({ trackId: queue[up].id });
          return;
        }
        let next = queueIndex + 1;
        if (shuffle && queue.length > 1) {
          do { next = Math.floor(Math.random() * queue.length); } while (next === queueIndex);
        } else if (next >= queue.length) {
          if (repeat !== 'all') return;
          next = 0;
        }
        set({ queueIndex: next });
        loadTrack(queue[next], true);
        syncHost({ trackId: queue[next].id });
      }
      /* 「文件不在了」旁边的一键重新扫描：扫完刷新曲库列表；这首歌还在曲库里 → 原地重试，不在了 → 把话说死。 */
      async function rescanAndRetry() {
        const track = snap().track;
        if (!track || rescanBusy || !api || typeof api.rescan !== 'function') return;
        clearSkip();
        rescanBusy = true;
        set({ rescanning: true });
        let data = null;
        try { data = await api.rescan(); } catch { data = null; }
        rescanBusy = false;
        if (hooks && typeof hooks.onRescanned === 'function') { try { hooks.onRescanned(data); } catch { /* 列表刷新失败不影响重试 */ } }
        if (!snap().track || snap().track.id !== track.id) { set({ rescanning: false }); return; } // 扫的时候已经换了歌
        const list = data && Array.isArray(data.tracks) ? data.tracks : null;
        if (!list || list.some((x) => x && x.id === track.id)) { set({ rescanning: false }); loadTrack(track, true); }
        else set({ rescanning: false, error: t('audioFailGone'), errorCase: 'gone' });
      }
      const loudOn = () => snap().loudnessEnabled;
      const eqActive = () => { const e = snap().eq; return !!(e && e.on && !eqIsFlat(e.bands)); };   // §3.10：开着且不平才接滤波器
      const graphWanted = () => loudOn() || eqActive();
      const withCorsParam = (url) => url + (url.includes('?') ? '&' : '?') + 'cors=1';
      const isCorsSrc = (url) => /[?&]cors=1(&|$)/.test(url);

      /* 探一次「这条路能不能按 CORS 读」：带 Range 的跨源 fetch 能读到响应 = 预检与 Allow-Origin 都通。
       *  状态码不限（404 也说明头到了）；600 毫秒没回、网络异常都算不通。结果按路由前缀记。 */
      function probeMediaCors(url) {
        const prefix = mediaRoutePrefix(url);
        const known = prefix ? corsMemo.get(prefix) : undefined;
        if (known !== undefined) return Promise.resolve(known);
        if (prefix && probes.has(prefix)) return probes.get(prefix);
        const started = Date.now();
        const p = new Promise((resolve) => {
          let done = false;
          const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); resolve(ok); };
          const timer = setTimeout(() => finish(false), 600);
          try {
            fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Range: 'bytes=0-1' } })
              .then(() => finish(true), () => finish(false));
          } catch { finish(false); }
        });
        if (prefix) probes.set(prefix, p);
        const settle = (ok) => {
          if (prefix) { probes.delete(prefix); corsMemo.set(prefix, ok); }
          note('loudness.probe', { ok, ms: Date.now() - started, route: prefix });
        };
        p.then(settle, settle);
        return p;
      }

      /* 加载某地址时该不该带 crossorigin：''（不带）、'anonymous'、或者一个.resolve 成这两者之一的 Promise（要现探）。
       *  响度均衡关着 / 这个页面救不回来 / 本来就同源 / 这条路已知不能带 → 一律 ''，与从前逐字节相同。 */
      function loudCrossOriginFor(url) {
        if (!graphWanted() || loudDead || !AudioCtor || !isCrossOriginUrl(url)) return '';
        const prefix = mediaRoutePrefix(url);
        if (prefix && noCorsFor.has(prefix)) return '';
        const known = prefix ? corsMemo.get(prefix) : undefined;
        if (known === true) return 'anonymous';
        if (known === false) return '';
        return probeMediaCors(url).then((ok) => (ok ? 'anonymous' : ''));
      }

      function loudKeyOf(track, url) {
        try {
          const u = new URL(url);
          if (/\/dsh-music\/stream\/?$/.test(u.pathname)) {
            const provider = u.searchParams.get('provider');
            const id = u.searchParams.get('id');
            if (provider && id) return 'stream:' + provider + ':' + id; // 在线流：同一首歌不管从哪条队列点的
          }
        } catch { /* 地址解析不了：按曲目 id 算 */ }
        return String(track.id);
      }

      /* 增益节点滑到新的补偿值（tau 秒）：先取消排定中的滑动，从当前值出发，不留跳变 */
      function applyTrim(db, tau) {
        if (!actx || !trim) return;
        const now = actx.currentTime;
        const gain = trim.gain;
        try {
          if (typeof gain.cancelAndHoldAtTime === 'function') gain.cancelAndHoldAtTime(now);
          else { gain.cancelScheduledValues(now); gain.setValueAtTime(gain.value, now); }
          gain.setTargetAtTime(dbToGain(db), now, tau);
        } catch { try { gain.value = dbToGain(db); } catch { /* 图已经没了 */ } }
      }

      /* 换到一首歌（或重新接管当前这首）：有记录的按记录先把补偿摆好，再从零开始量这一遍 */
      function beginTrack() {
        live = null;
        silentFor = 0;
        const tr = snap().track;
        if (!tr || !trim || !actx || !audio || !loudOn()) return; // 均衡关着：图还在，但不再按记录补（关掉 = 原样输出）
        const key = loudKeyOf(tr, audio.src || '');
        const known = loudSourceFor(loudRecs.recs[key], tagOf(tr)); // §3.8：整首量过的记录 > 文件标签 > 零碎记录
        const base = known ? loudnessGainDb({ measuredDb: known.l, peakDb: known.p, allowBoost: true }) : 0;
        applyTrim(base, 0.05);
        live = { key, meter: createLoudnessMeter(actx.sampleRate), base, applied: base, savedDb: known ? known.l : null, lastWrite: -1e9 };
        setLoud({ state: 'active', measuredDb: known ? known.l : null, peakDb: known && typeof known.p === 'number' ? known.p : null, gainDb: base, from: known ? known.kind : null });
      }

      function saveRecord(key, reading) {
        loudRecs.recs[key] = mergeLoudnessRecord(loudRecs.recs[key], { l: reading.db, p: reading.peakDb, t: Math.round(reading.gatedSec), at: Date.now() });
        saveLoudness(loudRecs);
        setLoud({ saved: Object.keys(loudRecs.recs).length });
      }

      /* 这一遍量到的存档（量够 10 秒才存）；换曲 / 暂停 / 停止 / 释放时调 */
      function flushLoudness() {
        if (!live || !live.meter) return;
        const reading = live.meter.read();
        if (reading && reading.gatedSec >= 10) saveRecord(live.key, reading);
      }

      /* ── §3.8 后台预量：面板开着、没在放歌的时候，把没标签、没记录的本地歌拉下来解码，整首量一遍存起来——
       *    第一次听就是对的补偿（不然头 8 秒只压不抬）。条件一破（放歌 / 关均衡 / 切到后台 / 收起面板）就停手、这一首不存；
       *    一次只量一首，量完歇 300 毫秒再挑下一首。 ── */
      function tagOf(track) {
        const fact = loudFacts.get(String(track.id));
        return (fact && fact.replayGain) || (track && track.replayGain) || null;
      }
      const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
      const panelActive = () => !hooks || typeof hooks.panelActive !== 'function' || !!hooks.panelActive();
      const jobCanRun = () => !disposed && loudOn() && !snap().playing && pageVisible() && panelActive();
      function nextCandidate() {
        if (!jobCanRun() || typeof OfflineAudioContext === 'undefined' || typeof fetch !== 'function') return null;
        for (const [id, fact] of loudFacts) {
          const rec = loudRecs.recs[id];
          if (jobTried.has(id) || (rec && rec.w === 1) || fact.replayGain) continue; // 量过的（整首）、有标签的不量；只有零碎记录的也量
          if (!(fact.size > 0) || fact.size > PREMEASURE_MAX_BYTES) continue;
          if (typeof fact.audioUrl !== 'string' || !fact.audioUrl.startsWith('/dsh-music/audio/')) continue; // 只量本地文件
          return { id, fact };
        }
        return null;
      }
      function kickLoudnessJob(delay = 0) {
        if (disposed || jobBusy || jobTimer) return;
        jobTimer = setTimeout(() => { jobTimer = null; runLoudnessJob(); }, delay);
      }
      function saveWholeRecord(key, reading) {
        loudRecs.recs[key] = mergeLoudnessRecord(loudRecs.recs[key], { l: reading.db, p: reading.peakDb, t: Math.round(reading.gatedSec), at: Date.now(), w: 1 });
        saveLoudness(loudRecs);
        setLoud({ saved: Object.keys(loudRecs.recs).length });
      }
      async function runLoudnessJob() {
        const pick = nextCandidate();
        if (!pick) return;
        jobBusy = true;
        const gen = ++jobGen;
        const ok = () => gen === jobGen && jobCanRun();
        let outcome = 'abort';
        try {
          jobTried.add(pick.id);
          const res = await fetch(resolveMediaUrl(pick.fact.audioUrl));
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const len = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : NaN);
          if (isFinite(len) && len > PREMEASURE_MAX_BYTES) throw new Error('too big: ' + len);
          const bytes = await res.arrayBuffer();
          if (!ok()) throw JOB_ABORT;
          /* 解码：Safari 老版本是回调式，Promise 式与回调式都接住 */
          const Off = OfflineAudioContext;
          const buf = await new Promise((resolve, reject) => {
            const ctxOff = new Off(1, 1, 44100);
            const back = ctxOff.decodeAudioData(bytes, resolve, reject);
            if (back && typeof back.then === 'function') back.then(resolve, reject);
          });
          if (!ok()) throw JOB_ABORT;
          const chans = [];
          for (let c = 0; c < buf.numberOfChannels; c += 1) chans.push(buf.getChannelData(c));
          const off = createOfflineLoudness(buf.sampleRate);
          const step = Math.max(1, Math.round(buf.sampleRate * PREMEASURE_CHUNK_SEC));
          for (let from = 0; from < buf.length; from += step) {
            if (!ok()) throw JOB_ABORT;
            off.add(chans, from, Math.min(from + step, buf.length));
            await new Promise((r) => setTimeout(r, 0)); // 让出主线程
          }
          const reading = off.read();
          if (reading && reading.gatedSec >= PREMEASURE_MIN_SEC) { saveWholeRecord(pick.id, reading); outcome = 'saved'; } else outcome = 'short';
          note('loudness.premeasure', { track: pick.id, ok: true, db: reading && reading.db, sec: reading && reading.gatedSec });
        } catch (err) {
          if (err === JOB_ABORT) { jobTried.delete(pick.id); outcome = 'abort'; } // 没量完不算数，下次空闲再量
          else { outcome = 'failed'; note('loudness.premeasure', { track: pick.id, ok: false, reason: String((err && err.message) || err) }); }
        } finally {
          jobBusy = false;
          if (outcome !== 'abort' && !disposed) kickLoudnessJob(300);
        }
      }
      /* 曲库列表到了：登记每首歌的事实，顺手看有没有能量的 */
      function noteTracks(list) {
        if (!Array.isArray(list)) return;
        loudFacts.clear();
        for (const tr of list) {
          if (!tr || tr.id == null) continue;
          loudFacts.set(String(tr.id), { replayGain: tr.replayGain || null, size: tr.size, duration: tr.duration, audioUrl: tr.audioUrl });
        }
        kickLoudnessJob(300);
      }

      function startMeter() {
        if (timer || !trim || !actx) return;
        since = actx.currentTime;
        stuck = 0;
        silentFor = 0;
        lastPos = -1;
        timer = setInterval(tick, 100);
      }
      function stopMeter() {
        if (timer) { clearInterval(timer); timer = null; }
      }
      function detachGraph() {
        stopMeter();
        source = analyser = trim = wave = eqChain = eqBandsLive = null;
      }

      /* ── §3.9 图跟着元素走：三个小步 ──
       * wireOutputs：从分析器到喇叭这一段——补偿增益（均衡器开着且不平就再串一串滤波器）。都是能重建的，每次接回时重建。 */
      function wireOutputs() {
        let chain = null;
        let chainErr = null;
        try { chain = eqActive() && eqSupported() ? buildEqChain(snap().eq.bands) : null; } catch (err) { chainErr = err; }
        const g = actx.createGain();
        if (chain) chain.tail.connect(g); else analyser.connect(g);
        g.connect(actx.destination);
        if (chain) analyser.connect(chain.head);
        trim = g;
        eqChain = chain;
        wave = new Float32Array(analyser.fftSize);
        if (chainErr) {
          note('loudness.capture-failed', { message: 'eq: ' + String((chainErr && chainErr.message) || chainErr) });
          setEqBypass(true, 'capture-failed');
        }
      }
      /* parkGraph：换手前把当前主元素的图断开（源节点留着——元素还在，只是暂时不出声） */
      function parkGraph() {
        stopMeter();
        const rec = audio ? graphs.get(audio) : null;
        if (rec) { try { rec.source.disconnect(); } catch { /* 本来就没接 */ } }
        if (eqChain) {
          try { analyser.disconnect(eqChain.head); } catch { /* 同上 */ }
          eqChain.filters.forEach((f) => { try { f.disconnect(); } catch (e) { /* 同上 */ } });
          try { eqChain.head.disconnect(); } catch (e) { /* 同上 */ }
        }
        try { if (trim) trim.disconnect(); } catch { /* 同上 */ }
        try { if (analyser) analyser.disconnect(); } catch { /* 同上 */ }
        source = analyser = trim = wave = eqChain = eqBandsLive = null;
      }
      /* adoptGraph：换手时把图带给新的主元素。它以前被接管过（池里回收的）→ 源节点还在，重新接上（不接就是哑的）；
       * 现在不需要图也照样接（增益就是 1）。从没接管过的元素返回 false——按「播放」事件里正常的接管流程走。 */
      function adoptGraph(el) {
        const rec = graphs.get(el);
        if (!rec || loudDead || !actx) return false;
        try {
          analyser = rec.analyser;
          wireOutputs();
          rec.source.connect(analyser);
          source = rec.source;
          if (actx.state !== 'running') { const p = actx.resume && actx.resume(); if (p && p.catch) p.catch(() => {}); }
          if (graphWanted()) { beginTrack(); applyEqChange(); startMeter(); }
          return true;
        } catch (err) {
          note('loudness.capture-failed', { message: 'handover: ' + String((err && err.message) || err) });
          parkGraph();
          return false;
        }
      }

      /* ── §3.9 备用元素：当前这首出声以后，把「放完会接的那一首」提前装进另一个 <audio> ── */
      function tryRecycle(el) {
        try { el.pause(); el.removeAttribute('src'); el.load(); el.volume = 1; } catch { /* 元素已经不认这些了：丢掉就是 */ }
      }
      /* 彻底不要了（窗口不再主事 / 这页救不回图了）：备用、闲着的、池里的全丢 */
      function dropRecycled() {
        deckGen += 1;
        const els = [deck && deck.el, spare, ...pool.splice(0)].filter(Boolean);
        deck = null;
        spare = null;
        for (const el of els) { unbind(el); tryRecycle(el); graphs.delete(el); }
      }
      /* 退役一个元素：监听摘掉、停手、清空；被接管过的把源节点断开（池里不出声，捞回来再接上）。池没满就留着复用 */
      function retire(el) {
        if (!el) return;
        if (fade && fade.el === el) stopFade(false);
        unbind(el);
        tryRecycle(el);
        const rec = graphs.get(el);
        if (rec) { try { rec.source.disconnect(); } catch { /* 本来就没接 */ } }
        if (pool.length < POOL_MAX && !pool.includes(el)) pool.push(el);
        else graphs.delete(el);
      }
      /* 备用元素的监听：只管「装好了没有」和「装失败了」 */
      function bindStandby(el) {
        el.preload = 'auto';
        listen(el, 'loadedmetadata', () => { if (deck && deck.el === el) deck.ready = el.readyState >= 3; });
        listen(el, 'canplay', () => { if (deck && deck.el === el) deck.ready = true; });
        listen(el, 'error', () => { if (deck && deck.el === el) dropDeck('error', true); });
      }
      function ensureSpare() {
        if (spare) return spare;
        const el = pool.pop() || new Audio();
        bindStandby(el);
        spare = el;
        return el;
      }
      /* 把备用元素里装着的丢掉（换一首装 / 不用装了 / 装失败了）；元素留着当下一个备用的壳 */
      function dropDeck(why, bad) {
        const d = deck;
        deck = null;
        deckGen += 1;
        if (!d) return;
        if (bad) deckFailed.add(d.id);
        if (why === 'error') note('playback.standby-dropped', { case: 'error', track: d.id });
        tryRecycle(d.el);
        spare = d.el;
      }
      function scheduleArm() {
        if (armTimer) return;
        armTimer = setTimeout(() => { armTimer = null; armNext(); }, 0);
      }
      /* 备用元素里现在该装哪一首：predictNextIndex 算出来的那一首（只装本地文件）。只在放歌的时候装：
       * 没在放（暂停 / 停了 / 这扇窗口不主事）就把装着的丢掉，不留一个闲着装着歌的元素。
       * 当前这首还在缓冲先等等——它出声（playing）会再叫一次。 */
      function armNext() {
        const s = snap();
        if (disposed || !audio || !s.track || !s.playing || (canElect && !leader)) { dropDeck('idle'); return; }
        const hostIds = hostQueueIds(s.queue, resumeView(s.queue, s.queueIndex));
        const idx = predictNextIndex(s, hostIds, { hostDecides: !!(api && typeof api.playbackNext === 'function') });
        const next = idx >= 0 ? s.queue[idx] : null;
        if (!next || !canPreload(next) || deckFailed.has(next.id)) { dropDeck('not-preloadable'); return; }
        const url = resolveMediaUrl(next.audioUrl);
        if (deck && deck.id === next.id && deck.url === url && deck.gen === deckGen) return;
        if (audio.readyState < 3 || s.loading) return;
        dropDeck('replaced');
        const gen = deckGen;
        const el = ensureSpare();
        const fill = (cross) => {
          if (gen !== deckGen) return;
          el.crossOrigin = cross;
          el.src = cross ? withCorsParam(url) : url;
          el.load();
          deck = { el, id: next.id, track: next, url, cross, ready: el.readyState >= 3, gen };
        };
        const cross = loudCrossOriginFor(url);
        if (cross && typeof cross.then === 'function') cross.then(fill, () => fill(''));
        else fill(cross);
      }
      /* 换手：备用元素成为主元素（监听、音量、图都带给它），旧的那份淡出或直接退役。装着的不是这首 / 还没装好 / 装法不同 → 不换，走正常的加载 */
      function takeDeck(track, url, cross, fadeMs) {
        const d = deck;
        if (!d || d.el === audio || d.id !== track.id || d.url !== url || d.cross !== cross || d.gen !== deckGen || !d.ready) return false;
        deck = null;
        spare = null;
        parkGraph();
        const old = audio;
        unbind(old);
        unbind(d.el);
        audio = d.el;
        bindAudio(audio);
        applyVolume(); /* 新主元素按当前音量出声（淡入的话下一步再按正弦压） */
        note('playback.handover', { track: track.id, fadeMs, recycled: graphs.has(audio) });
        /* 淡入只叠在「旧的那份还在响」的那一小段上：旧元素 已经停了（播完了 / 没赶上）就直接满音量出声 */
        const left = !old || old.paused || !isFinite(old.duration) ? 0 : Math.round((old.duration - old.currentTime) * 1000);
        if (fadeMs > 0 && left > 0) startFade(old, Math.min(fadeMs, Math.max(FADE_STEP_MS, left)));
        else retire(old);
        return true;
      }
      function startFade(old, ms) {
        fade = { el: old, steps: Math.max(1, Math.round(ms / FADE_STEP_MS)), i: 0, timer: null };
        fadeStep();
      }
      function fadeStep() {
        const f = fade;
        if (!f) return;
        f.i += 1;
        applyVolume();
        if (f.i >= f.steps) { stopFade(true); return; }
        f.timer = setTimeout(fadeStep, FADE_STEP_MS);
      }
      function stopFade(retireOld) {
        const f = fade;
        if (!f) return;
        fade = null;
        if (f.timer) clearTimeout(f.timer);
        if (f.el === audio) return; /* 自保：它已经是主元素了 */
        f.el.volume = 0;
        if (retireOld) retire(f.el);
        /* 淡到一半就停（暂停 / 换歌 / 关掉衔接）：新主元素得回到自己的音量上，不能停在半路上一直小声 */
        if (audio) applyVolume();
      }

      /* 播放 / 上下文跑起来时调：把当前元素接进 Web Audio（只接一次）。响度均衡、均衡器（开着且不平）谁要用就接。 */
      function loudOnPlay() {
        if (!graphWanted() || loudDead || source || !AudioCtor || !audio || !snap().track) return;
        const el = audio;
        if (isCrossOriginUrl(el.currentSrc || el.src) && el.crossOrigin !== 'anonymous') {
          /* 没按跨源准备：响度均衡管不着；均衡器也只能旁路（照常放） */
          if (loudOn()) setLoud({ state: 'unavailable' });
          if (eqActive()) setEqBypass(true, 'no-cors');
          return;
        }
        try {
          if (!actx) {
            actx = new AudioCtor({ latencyHint: 'playback' });
            actx.onstatechange = () => { if (actx && actx.state === 'running') loudOnPlay(); };
          }
          if (actx.state !== 'running') {
            const p = actx.resume && actx.resume();
            if (p && p.catch) p.catch(() => {});
            if (loudOn() && snap().loudness.state !== 'waiting') setLoud({ state: 'waiting' });
            return;
          }
          /* 先把图里不挨着元素的部分接好，最后才接元素：中途出错也不会把元素变成哑的。
           * 分析器在均衡器之前（响度量表的是原信号），补偿增益在均衡器之后（量到多少补多少）——两张互不干扰。
           * §3.9：这个元素以前被接管过（池里回收的）就复用它的源节点和分析器（一个元素只能接一次），只重建后面一段 */
          const rec = graphs.get(el);
          const an = rec ? rec.analyser : actx.createAnalyser();
          if (!rec) { an.fftSize = 8192; an.smoothingTimeConstant = 0; }
          analyser = an;
          wireOutputs();
          if (rec) rec.source.connect(an);
          else { const src = actx.createMediaElementSource(el); src.connect(an); graphs.set(el, { source: src, analyser: an }); }
          source = graphs.get(el).source;
          beginTrack();
          startMeter();
          setEqBypass(false);
          if (eqActive() && !eqChain) setEqBypass(true, 'unsupported');   /* 内核没有双二阶滤波器：响度照旧，均衡器旁路 */
        } catch (err) {
          note('loudness.capture-failed', { message: String((err && err.message) || err) });
          parkGraph();
          if (loudOn()) setLoud({ state: 'unavailable' });
          if (eqActive()) setEqBypass(true, 'capture-failed');
        }
      }

      /* 每 100 毫秒：取上次之后新到的样本，喂给响度表，按测量调补偿。 */
      function tick() {
        if (!actx || !analyser || !trim || !audio || !graphWanted()) return;
        const el = audio;
        if (!snap().track || el.paused) return;
        const now = actx.currentTime;
        if (actx.state !== 'running') {
          stuck += 0.1;
          if (stuck >= 3) escape('context-lost');
          return;
        }
        stuck = 0;
        const fresh = Math.min(wave.length, Math.max(0, Math.round((now - since) * actx.sampleRate)));
        since = now;
        if (fresh <= 0) return;
        analyser.getFloatTimeDomainData(wave);
        const samples = wave.subarray(wave.length - fresh);
        const vol = el.muted ? 0 : el.volume;
        if (vol <= 0.01) { lastPos = el.currentTime; return; }   // 静音 / 几乎听不见：样本不可信，不量
        const cross = isCrossOriginUrl(el.currentSrc || el.src);
        let zero = true;
        for (let i = 0; i < samples.length; i += 1) { if (samples[i] !== 0) { zero = false; break; } }
        const moving = lastPos >= 0 && el.currentTime > lastPos;
        lastPos = el.currentTime;
        if (!zero) {
          silentFor = 0;
          if (cross) { const prefix = mediaRoutePrefix(el.currentSrc || el.src); if (prefix) heardOn.add(prefix); }
        } else if (moving) {
          silentFor += samples.length / actx.sampleRate;
          /* 只有「跨源 + 这条路从没出过声」才判成被浏览器掐了；同源、或这条路出过声的静音是内容本身 */
          const prefix = cross ? mediaRoutePrefix(el.currentSrc || el.src) : null;
          if (cross && prefix && !heardOn.has(prefix) && silentFor >= 3) { escape('silent'); return; }
        }
        if (!live || !live.meter) return;
        live.meter.add(samples, vol);
        const reading = live.meter.read();
        if (!reading) return;
        const st = snap().loudness;
        if (st.measuredDb === null && reading.gatedSec >= 1) setLoud({ measuredDb: reading.db });
        if (live.savedDb === null) {
          /* 第一次听这首歌：只压不抬，量够 8 秒再温和地降下去 */
          if (reading.gatedSec >= 8) {
            const want = loudnessGainDb({ measuredDb: reading.db, peakDb: reading.peakDb, allowBoost: false });
            if (want < live.applied - 0.5) { live.applied = want; applyTrim(want, 1.5); setLoud({ gainDb: want, measuredDb: reading.db }); }
          }
        } else if (reading.gatedSec >= 20 && Math.abs(reading.db - live.savedDb) > 3) {
          /* 有记录，但现场量出来差太多（换了版本 / 当初只量了一小段）：在原补偿 ±3 dB 内修正 */
          const want = Math.min(live.base + 3, Math.max(live.base - 3, loudnessGainDb({ measuredDb: reading.db, peakDb: reading.peakDb, allowBoost: true })));
          if (Math.abs(want - live.applied) > 0.5) { live.applied = want; applyTrim(want, 3); setLoud({ gainDb: want }); }
        }
        if (reading.gatedSec >= 10 && reading.sec - live.lastWrite >= 5) { live.lastWrite = reading.sec; saveRecord(live.key, reading); }
      }

      /* 换一个新的 <audio>（接管过的元素回不去：只要它还在图里，去掉 crossorigin 放跨源地址就是哑的）：
       * 断图、停掉旧元素并摘掉它的监听；给了地址就装上（去掉响度均衡加的参数）、定位到 resumeAt，要接着放就放。 */
      function swapElement(url, resume, resumeAt) {
        parkGraph();
        const el = audio;
        if (el) {
          unbind(el);
          graphs.delete(el); /* §3.9：这个元素不再回来——它接不了的图留着也没用，别再从池里捞到它 */
          try { el.pause(); } catch { /* ignore */ }
          try { el.removeAttribute('src'); el.load(); } catch { /* ignore */ }
        }
        let next = null;
        try { next = new Audio(); } catch { next = null; }
        audio = next;
        if (!next) return next;
        bindAudio(next);
        next.crossOrigin = '';
        next.preload = 'auto';
        if (!url) return next;
        let src = url;
        try { src = stripCorsParam(src); } catch { /* 就用原地址 */ }
        next.src = src;
        next.load();
        if (resumeAt > 0) {
          const seek = () => { next.removeEventListener('loadedmetadata', seek); try { next.currentTime = resumeAt; } catch { /* 没赶上：从头放 */ } };
          try { next.currentTime = resumeAt; } catch { /* 元数据还没好：等 loadedmetadata */ }
          next.addEventListener('loadedmetadata', seek);
        }
        if (resume) { const p = next.play(); if (p && p.catch) p.catch(() => {}); }
        return next;
      }

      /* 逃生：换一个新的 <audio> 元素从当前进度接着放。 */
      function escape(reason) {
        const el = audio;
        if (!el) return;
        const url = el.currentSrc || el.src;
        const prefix = mediaRoutePrefix(url);
        if (reason === 'context-lost' || !isCrossOriginUrl(url)) loudDead = true;
        else if (prefix) { corsMemo.set(prefix, false); noCorsFor.add(prefix); }
        if (loudDead) dropRecycled(); /* §3.9：救不回来的图会让回收的元素变哑——备用、池里的一律不要了 */
        if (eqActive()) setEqBypass(true, reason, prefix);
        flushLoudness();
        swapElement(url, !el.paused, el.currentTime);
        setLoud({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, from: null });
        note('loudness.escape', { reason, route: prefix });
      }

      /* 带 crossorigin 加载失败的 error 事件：是响度均衡招的就同一个地址去掉 crossorigin 重载，返回 true（调用方不再当播放出错）。 */
      function revertCors(el) {
        if (el !== audio || el.crossOrigin !== 'anonymous') return false;
        const src = el.currentSrc || el.src;
        if (!isCorsSrc(src)) return false;   // 不是响度均衡加的参数：照常报错
        const prefix = mediaRoutePrefix(src);
        revertGen += 1;
        if (prefix) { corsMemo.set(prefix, false); noCorsFor.add(prefix); }
        note('loudness.reverted', { route: prefix });
        if (eqActive()) setEqBypass(true, 'load-failed', prefix);
        setLoud({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, from: null });
        set({ loading: true, error: null });
        /* 元素已被接管：去掉 crossorigin 重载照样是哑的，只能换一个干净元素接着放 */
        if (source) { swapElement(src, wantPlay, 0); return true; }
        el.crossOrigin = '';
        let next = src;
        try { next = stripCorsParam(src); } catch { /* 就用原地址 */ }
        el.src = next;
        el.load();
        if (wantPlay) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
        return true;
      }

      function setLoudness(on) {
        const enabled = !!on;
        if (enabled === snap().loudnessEnabled) return;
        set({ loudnessEnabled: enabled });
        writePrefs({ loudness: enabled });
        if (enabled) kickLoudnessJob(2000);
        if (!enabled) {
          jobGen += 1; /* §3.8：正在后台量的那一遍作废 */
          flushLoudness();
          if (!eqActive()) stopMeter();
          applyTrim(0, 0.3);   // 图还留着（元素接管后回不去），只是不再补
          setLoud({ state: 'idle', gainDb: 0, from: null });
          applyEqChange();
          return;
        }
        if (!audio || !snap().track) { setLoud({ state: 'idle', from: null }); return; }
        if (source) { beginTrack(); startMeter(); return; }
        const url = audio.currentSrc || audio.src;
        /* 这首正放着，但当初没按跨源准备：原地重载（保留进度），这次带上 crossorigin */
        if (isCrossOriginUrl(url) && audio.crossOrigin !== 'anonymous') loadTrack(snap().track, !audio.paused, { resumeAt: audio.currentTime });
        else if (!audio.paused) loudOnPlay();
        else setLoud({ state: 'idle', from: null });   // 暂停中：按播放时再接管
      }

      /* ── §3.10 均衡器：一串 = 余量增益 + 10 个双二阶滤波器，接在分析器与补偿增益之间。
       *    要接管不了（见 loudOnPlay / escape / revertCors）就旁路：照常放、状态里说一声。 ── */
      const eqSupported = () => !!actx && typeof actx.createBiquadFilter === 'function';
      /* 插进分析器与补偿增益之间：先断开原来那条，两头都接好才算接上；没接上就把直连接回去（宁可不过均衡器，也不能哑） */
      function insertEqChain(chain) {
        try { analyser.disconnect(trim); } catch (err) { return false; }
        try { chain.tail.connect(trim); analyser.connect(chain.head); }
        catch (err) { try { analyser.connect(trim); } catch (e) { /* 接不回去：后面按接管失败处理 */ } return false; }
        return true;
      }
      function buildEqChain(bands) {
        const pre = actx.createGain();   /* 余量：抬了多少先让出多少（接上去之前就定好，不过一瞬间的满增益） */
        pre.gain.value = dbToGain(eqHeadroomDb(bands, actx.sampleRate));
        const filters = EQ_FREQS.map((hz, i) => {
          const f = actx.createBiquadFilter();
          f.type = eqKindOf(i);
          f.frequency.value = hz;
          f.Q.value = EQ_Q;
          f.gain.value = bands[i];
          return f;
        });
        pre.connect(filters[0]);
        for (let i = 0; i < filters.length - 1; i += 1) filters[i].connect(filters[i + 1]);
        eqBandsLive = bands.slice();
        return { filters, head: pre, tail: filters[filters.length - 1] };
      }
      /* 拧曲线：只动变了的那几段（50 ms 滑过去，不出咔哒声），余量跟着重设 */
      function tuneEqChain(chain, bands) {
        if (eqBandsLive && bands.every((db, i) => db === eqBandsLive[i])) return;
        const now = actx.currentTime;
        chain.filters.forEach((f, i) => { if (!eqBandsLive || bands[i] !== eqBandsLive[i]) f.gain.setTargetAtTime(bands[i], now, 0.05); });
        chain.head.gain.setTargetAtTime(dbToGain(eqHeadroomDb(bands, actx.sampleRate)), now, 0.05);
        eqBandsLive = bands.slice();
      }
      /* 把那一串从图里摘掉，分析器重新直连补偿增益（= 从前那张图） */
      function dropEqChain() {
        const chain = eqChain;
        eqChain = null;
        eqBandsLive = null;
        if (!chain || !analyser || !trim) return;
        try { analyser.disconnect(chain.head); } catch { /* 本来就没接 */ }
        try { chain.tail.disconnect(trim); } catch { /* 同上 */ }
        /* 那一串内部的接线也拆掉：不留悬着的节点 */
        chain.filters.forEach((f) => { try { f.disconnect(); } catch (e) { /* 同上 */ } });
        try { chain.head.disconnect(); } catch (e) { /* 同上 */ }
        analyser.connect(trim);
      }
      /* 均衡器的状态变了 / 图刚立起来：按「现在该不该有这一串」接上、调一下或摘掉 */
      function applyEqChange() {
        if (eqBypassed && !eqActive()) setEqBypass(false);
        if (!analyser || !trim || !actx) return;
        const active = eqActive();
        if (!active) { if (eqChain) dropEqChain(); return; }
        if (!eqSupported()) { setEqBypass(true, 'unsupported'); return; }
        if (!eqChain) {
          try {
            const chain = buildEqChain(snap().eq.bands);
            if (insertEqChain(chain)) { eqChain = chain; setEqBypass(false); }
            else { dropEqChain(); setEqBypass(true, 'capture-failed'); }
          } catch (err) {
            note('loudness.capture-failed', { message: 'eq: ' + String((err && err.message) || err) });
            dropEqChain();
            setEqBypass(true, 'capture-failed');
          }
        } else tuneEqChain(eqChain, snap().eq.bands);
        if (eqChain && !timer) startMeter();   /* 上下文卡死 / 跨源被掐的看门狗，均衡器自己也要 */
      }
      const eqRoute = () => (audio ? mediaRoutePrefix(audio.currentSrc || audio.src) : null);
      function setEqBypass(on, reason, route) {
        if (eqBypassed === on) return;
        eqBypassed = on;
        set({ eqBypassed: on });
        if (on) note('eq.bypassed', { reason, route: route !== undefined ? route : eqRoute() });
      }
      /* 现在就该有图：立起来（或已在放就立刻接管），已经接管了就按需插那一串 */
      function ensureGraph() {
        if (!eqActive()) return;
        if (!AudioCtor || loudDead) { setEqBypass(true, loudDead ? 'stalled' : 'no-web-audio'); return; }
        if (!audio || !snap().track) return;   /* 还没放歌：放的时候再说 */
        if (source) { applyEqChange(); return; }
        if (!audio.paused) loudOnPlay();
      }
      function commitEq() {
        if (eqActive()) ensureGraph();
        else applyEqChange();
        if (!graphWanted()) stopMeter();
      }
      function setEqOn(on) {
        const next = !!on;
        if (next === snap().eq.on) return;
        set({ eq: { on: next, bands: snap().eq.bands, preset: snap().eq.preset } });
        writePrefs({ eq: { on: next, bands: snap().eq.bands } });
        commitEq();
      }
      function setEqBands(bands) {
        const next = eqNormalizeBands(bands);
        const on = snap().eq.on;
        set({ eq: { on, bands: next, preset: eqPresetFor(next) } });
        writePrefs({ eq: { on, bands: next } });
        commitEq();
      }
      function setEqPreset(id) {
        if (!EQ_PRESETS[id]) return;
        setEqBands(EQ_PRESETS[id]);
      }

      function loadTrack(track, autoplay, opts) {
        if (!audio) return;
        deckFailed.delete(track.id); /* §3.9：预装时的失败不算数，轮到它当主角时走正常流程 */
        jobGen += 1; /* §3.8：要放歌了，后台量着的那一遍作废（结果不存，那首下次空闲再量） */
        flushLoudness();
        clearSkipTimer(); /* 只作废挂起的自动跳；streak 由 clearSkip 管（advance 链里不能抹掉） */
        if (fade) stopFade(true); /* §3.9：上一份还在淡出、这次不叠了（手点的歌立刻出声）→ 旧元素直接退场 */
        const seq = ++loadSeq;
        set({ track, error: null, errorCase: null, loading: true, position: 0, duration: track.duration || 0, resumable: false });
        artwork = [];
        const url = resolveMediaUrl(track.audioUrl);
        /* §3.9 曲间衔接：只有自动接播带 fadeMs（毫秒）——下一首正好装在备用元素里就叠着旧的那份淡入；手点的歌不叠 */
        const fadeMs = autoplay && opts && Number(opts.fadeMs) > 0 ? Math.round(Number(opts.fadeMs)) : 0;
        const start = (cross) => {
          if (seq !== loadSeq || !audio) return;
          if (takeDeck(track, url, cross, fadeMs)) {
            /* §3.9 换手：下一首早就装好了，直接出声——没有加载，也就没有那一下空当 */
            publishCard();
            set({ loading: false });
            wantPlay = !!autoplay;
            beginTrack();
            if (autoplay) {
              const p = audio.play();
              if (p && p.catch) p.catch((err) => { if (seq !== loadSeq) return; onPlayRejected(err); });
            }
            return true;
          }
          if (deck) dropDeck(deck.id === track.id ? 'not-ready' : 'replaced');
          /* 元素已被接管时，去掉 crossorigin 放跨源地址会被浏览器掐成哑的（均衡关掉了 / 这条路探不通 / 退回过，都会这样加载）：
           * 先换一个没接管的干净元素——这首歌不均衡，照常出声 */
          if (source && cross !== 'anonymous' && isCrossOriginUrl(url)) {
            swapElement(null);
            setLoud({ state: loudOn() ? 'unavailable' : 'idle', measuredDb: null, gainDb: 0, peakDb: null });
            if (eqActive()) setEqBypass(true, 'no-cors', mediaRoutePrefix(url));
            if (!audio) return;
          }
          const el = audio;
          const gen = revertGen;
          el.crossOrigin = cross;
          el.src = cross ? withCorsParam(url) : url;
          el.load();
          publishCard();
          if (opts && opts.resumeAt > 0) {
            const at = opts.resumeAt;
            const seek = () => { el.removeEventListener('loadedmetadata', seek); try { el.currentTime = at; } catch { /* 没赶上：从头放 */ } };
            try { el.currentTime = at; } catch { /* 元数据还没好：等 loadedmetadata */ }
            el.addEventListener('loadedmetadata', seek);
          }
          if (track.coverUrl && mediaSession()) {
            coverArt(track.coverUrl).then((art) => {
              if (snap().track && snap().track.id === track.id) { artwork = art; publishCard(); }
            });
          }
          wantPlay = !!autoplay;
          beginTrack();
          if (autoplay) {
            const p = el.play();
            if (p && p.catch) p.catch((err) => {
              if (seq !== loadSeq || gen !== revertGen) return; // 已被更新的加载顶掉 / 已因跨源失败退回重载
              onPlayRejected(err);
            });
          }
        };
        const cross = loudCrossOriginFor(url);
        if (cross && typeof cross.then === 'function') {
          /* 要现探：先停掉上一首（别让它多响一拍），探完再装 */
          if (!audio.paused) audio.pause();
          cross.then(start, start);
        } else {
          start(cross);
        }
      }

      /* §3.16 平台试听片段截止秒：clipStartMs 已知（网易云 freeTrialInfo 带 startMs）→
       * clipStartMs/1000 + 30s；否则整段就是 30s 试听。 */
      const PREVIEW_MS = 30;
      const previewEnd = (tr) => (tr.clipStartMs != null ? tr.clipStartMs / 1000 + PREVIEW_MS : PREVIEW_MS);

      function hostMode() {
        const s = snap();
        return s.shuffle ? 'shuffle' : s.repeat === 'one' ? 'single' : 'sequential';
      }

      /* light = 位置心跳：只报状态和位置，不带队列（队列没变，那一份又大） */
      function syncHost(extra, opts, light) {
        if (!api || !api.playback) return;
        const s = snap();
        const view = light ? null : resumeView(s.queue, s.queueIndex);

        const merged = {
          mode: hostMode(),
          trackId: s.track ? s.track.id : null,
          /* §3.2：模式记全（顺序循环 = repeat 'all'，只靠 mode 三态说不清）、队列整份与当前下标——重开之后据此摆回去 */
          repeat: s.repeat,
          ...(view ? {
            queue: hostQueueIds(s.queue, view),
            queueFull: view.queueFull,
            queueIndex: view.queueIndex,
          } : {}),
          ...extra,
        };
        /* 当前这首不是库里的（在线 / 试听）→ 报 null：主机只认曲库 id，带上去整份上报都会被退回 */
        const patch = { ...merged, trackId: merged.trackId && isLibraryId(merged.trackId) ? merged.trackId : null };
        api.playback(patch, opts).catch(() => { /* Host not installed yet — local playback still works */ });
      }

      function playTracks(tracks, startIndex, opts) {
        const list = (tracks || []).filter((tr) => tr && tr.audioUrl);
        if (!list.length) return;
        clearSkip(); /* 新队列 = 手动选歌：作废挂起的自动跳、连续失败计数归零 */
        const autoplay = opts?.autoplay !== false;
        if (autoplay && snap().track) report(snap().track, true);
        /* D1：播放全部必须跟随当前模式——随机态先打乱队列再随机起播，
         * 顺序/单曲态从首曲开始（单曲由 repeat=one 循环当前首）。
         * 十三期修复：点某一首（行 / 队列 / 歌手页）必须从**这一首**开始——随机态只打乱
         * 它后面的队列（这首排第一），绝不随机起播；只有 playAll 显式要 shuffleStart 才随机起播。 */
        const wantShuffle = opts && typeof opts.shuffle === 'boolean' ? opts.shuffle : snap().shuffle;
        const randomStart = !!(opts && opts.shuffleStart);
        let queue = list;
        /* 行点击的 startIndex 指向调用方给的列表（可能含无音频项），过滤后要用同一首重新定位 */
        const picked = tracks ? tracks[startIndex | 0] : null;
        let index = picked ? list.indexOf(picked) : -1;
        if (index < 0) index = Math.min(Math.max(0, startIndex | 0), list.length - 1);
        if (wantShuffle && queue.length > 1) {
          const shuffled = (arr) => {
            const out = [...arr];
            for (let i = out.length - 1; i > 0; i -= 1) {
              const j = Math.floor(Math.random() * (i + 1));
              const tmp = out[i];
              out[i] = out[j];
              out[j] = tmp;
            }
            return out;
          };
          if (randomStart) {
            queue = shuffled(list);
            index = Math.floor(Math.random() * queue.length);
          } else {
            queue = [list[index], ...shuffled(list.filter((_, i) => i !== index))];
            index = 0;
          }
        }
        set({ queue, queueIndex: index, shuffle: wantShuffle, source: (opts && opts.source) || null, upNext: [] });
        if (opts && typeof opts.shuffle === 'boolean') writePrefs({ shuffle: wantShuffle });
        if (!autoplay) {
          audio?.pause();
          set({ playing: false });
        }
        loadTrack(queue[index], autoplay);
        syncHost({ trackId: queue[index].id, queue: queueIds(queue, index) });
      }

      /* Append one ready track without interrupting what plays now (十期②：
       * 整栏逐首缓存，就绪一首追加一首，队列自然续播). */
      function appendTrack(tr) {
        if (!tr || !tr.audioUrl) return;
        const snapNow = snap();
        if (!snapNow.track) { playTracks([tr], 0); return; }
        const queue = [...snapNow.queue, tr];
        set({ queue });
        syncHost({ queue: queueIds(queue) });
      }

      /* §3.4「下一首播放」：挂起的条目记在 upNext 里（按对象认）。只认排在当前歌**后面**的那些——
       * 界面上它们就插在当前歌的下一行，播完这一首就轮到离得最近的那一行（后加的先播）；
       * 手动跳到更后面的歌，挂起的都落到前面去了，就地作废。
       * 顺序 / 随机模式都照插：随机的「下一首」也一定是它，不去问主机的下一首。 */
      function takeUpNext() {
        const { queue, queueIndex, upNext } = snap();
        if (!upNext || !upNext.length) return -1;
        /* 已经落到当前歌前面（含当前这首）的作废：放过的、被手动跳过去的，都不再算数 */
        const ahead = upNext.filter((x) => queue.indexOf(x) > queueIndex);
        if (ahead.length !== upNext.length) set({ upNext: ahead });
        if (!ahead.length) return -1;
        for (let i = queueIndex + 1; i < queue.length; i += 1) {
          if (ahead.includes(queue[i])) {
            const rest = ahead.filter((x) => queue.indexOf(x) > i);
            if (rest.length !== ahead.length) set({ upNext: rest });
            return i;
          }
        }
        return -1;
      }
      /* 报给主机的那份队列 id（§3.9）：库里的全带；没入库的（在线 / 试听）只要整份里有它的行内条目也带——
       * 主机那头「下一首」才点得准（本地歌放完先播紧挨着的在线那首，不再跳过它 / 原地重播） */
      function hostQueueIds(queue, view) {
        const ids = (Array.isArray(queue) ? queue : []).map((tr) => (tr && tr.id) || null).filter(Boolean);
        const full = view && Array.isArray(view.queueFull) ? view.queueFull : null;
        return full ? ids.filter((id) => isLibraryId(id) || full.some((e) => e && e.id === id)) : ids.filter(isLibraryId);
      }
      /* 带队列的上报都从这里拿 id（下标按这次上报的那份算，默认当前下标） */
      const queueIds = (queue, index) => hostQueueIds(queue, resumeView(queue, index === undefined ? snap().queueIndex : index));
      function noticeAdded(track) {
        if (hooks && typeof hooks.toast === 'function') hooks.toast(fmt(t('addedNext'), { title: (track && track.title) || t('untitled') }));
      }
      /* 队列外的一首：插到当前歌后面。没在放的歌就等于直接播它 */
      function playNext(track) {
        if (!track || !track.audioUrl) return false;
        const { queue, queueIndex, upNext } = snap();
        if (queueIndex < 0 || !queue.length) { playTracks([track], 0); return true; }
        const item = { ...track }; /* 新对象：和队列里已有的同一首区分得开 */
        const next = queueInsertAfter(queue, queueIndex, item);
        set({ queue: next, upNext: [...(upNext || []), item] });
        syncHost({ queue: queueIds(next) });
        noticeAdded(track);
        return true;
      }
      /* 队列里已有的一行挪到当前歌后面（顺序模式下已经紧挨着的不用挪，随机模式下照样点名它先播） */
      function playQueueNext(index) {
        const { queue, queueIndex } = snap();
        if (index < 0 || index >= queue.length || index === queueIndex) return false;
        const item = queue[index];
        if (index !== queueIndex + 1 && !moveInQueue(index, queueIndex + 1)) return false;
        set({ upNext: [...(snap().upNext || []).filter((x) => x !== item), item] });
        noticeAdded(item);
        return true;
      }
      /* 挪动一行：正在放的歌被挪走也只是下标跟着换，元素不动、不断播 */
      function moveInQueue(from, to) {
        const { queue, queueIndex } = snap();
        if (from < 0 || from >= queue.length) return false;
        const next = queueMove(queue, from, to);
        const at = Math.min(Math.max(to, 0), queue.length - 1); /* 挪完落在第几位 */
        let idx = queueIndex;
        if (from === queueIndex) idx = at;
        else {
          if (from < queueIndex) idx -= 1; /* 前面少了一行 */
          if (at <= idx) idx += 1; /* 又插到了自己前面 */
        }
        set({ queue: next, queueIndex: idx });
        syncHost({ queue: queueIds(next) });
        return true;
      }
      /* 从队列移除：移的正是正在放的这首 = 接着放它后面那首（原来在放就接着放）；
       * 移别的行，正在放的不受影响。整条队列都空了才算停。 */
      function removeFromQueue(index) {
        const { queue, queueIndex, upNext, playing } = snap();
        if (index < 0 || index >= queue.length) return false;
        const gone = queue[index];
        const next = queueRemove(queue, index);
        const restUp = (upNext || []).filter((x) => x !== gone);
        if (!next.length) { stop(); return true; }
        if (index === queueIndex) {
          report(snap().track, true);
          clearSkip();
          const at = Math.min(index, next.length - 1);
          set({ queue: next, queueIndex: at, upNext: restUp });
          loadTrack(next[at], playing);
          syncHost({ trackId: next[at].id, queue: queueIds(next) });
          return true;
        }
        set({ queue: next, queueIndex: index < queueIndex ? queueIndex - 1 : queueIndex, upNext: restUp });
        syncHost({ queue: queueIds(next) });
        return true;
      }

      function jumpTo(index) {
        const { queue } = snap();
        if (index < 0 || index >= queue.length) return;
        report(snap().track, true);
        clearSkip();
        set({ queueIndex: index });
        loadTrack(queue[index], true);
        syncHost({ trackId: queue[index].id });
      }

      /* manual=false 只给自然播完后的自动接播用：那是机器接着放，不算手动选歌，不动连续失败的计数。
       * opts.fadeMs：曲间衔接的毫秒数（§3.9，只有自动接播会带） */
      function playById(id, manual, opts) {
        const { queue } = snap();
        const idx = queue.findIndex((tr) => tr && tr.id === id);
        if (idx < 0) return false;
        if (manual !== false) clearSkip();
        set({ queueIndex: idx });
        loadTrack(queue[idx], true, opts);
        syncHost({ trackId: id });
        return true;
      }

      function advanceLocal(auto, fadeMs) {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue.length) return;
        if (!auto) clearSkip(); // 手动「下一首」
        if (auto && repeat === 'one') {
          if (audio) { audio.currentTime = 0; const p = audio.play(); if (p && p.catch) p.catch(() => {}); }
          return;
        }
        let next;
        if (shuffle && queue.length > 1) {
          do { next = Math.floor(Math.random() * queue.length); } while (next === queueIndex);
        } else {
          next = queueIndex + 1;
          if (next >= queue.length) {
            if (repeat === 'all' || !auto) next = 0;
            else { set({ playing: false }); return; }
          }
        }
        set({ queueIndex: next });
        loadTrack(queue[next], true, fadeMs ? { fadeMs } : undefined);
        syncHost({ trackId: queue[next].id });
      }

      /* 自动接播同一首只跑一份：曲末淡入已经接上了（或正在接），这一首随后播完就不再接第二次。
       * 只认「同一首」——上一首那次还挂在路上（主机迟迟不回话）不能拦住下一首自己的接播 */
      function advance(auto, fadeMs) {
        if (!auto) return runAdvance(auto, 0);
        const cur = snap().track;
        const key = cur ? cur.id : '';
        if (advancing && advancing.key === key) return advancing.run;
        const run = { key, run: null };
        run.run = runAdvance(auto, fadeMs);
        advancing = run;
        const done = () => { if (advancing === run) advancing = null; };
        run.run.then(done, done);
        return run.run;
      }
      async function runAdvance(auto, fadeMs) {
        const opts = fadeMs ? { fadeMs } : undefined;
        const cur = snap().track;
        if (cur) report(cur, !auto);
        /* §3.3「播完这首停」：这一首放完就停，不往下走（一次性；听歌记录照常报了） */
        if (auto && snap().sleepAfter) { wantPlay = false; clearSleep(); set({ playing: false }); return; }
        if (auto) {
          /* §3.4 挂着「下一首播放」：先放它（顺序 / 随机都照插，不去问主机的下一首） */
          const up = takeUpNext();
          if (up >= 0) {
            const tr = snap().queue[up];
            set({ queueIndex: up });
            loadTrack(tr, true, opts);
            syncHost({ trackId: tr.id });
            return;
          }
        }
        if (auto && cur && isLibraryId(cur.id) && api && api.playbackNext) {
          try {
            /* §3.9 快路：下一首已经装在备用元素里，而且和按队列顺序算出来的是同一首 → 不等主机回话（免得加载那一下漏出去） */
            const s = snap();
            const guess = predictNextIndex(s, hostQueueIds(s.queue, resumeView(s.queue, s.queueIndex)), { hostDecides: false });
            if (deck && deck.ready && deck.gen === deckGen && guess >= 0 && s.queue[guess] && deck.id === s.queue[guess].id) {
              const id = deck.id;
              set({ queueIndex: guess });
              loadTrack(s.queue[guess], true, opts);
              syncHost({ trackId: id });
              return;
            }
            const data = await api.playbackNext(cur.id);
            if (!data || !data.trackId) { set({ playing: false }); return; }
            if (data.reason === 'replay' || data.trackId === cur.id) {
              if (audio) { audio.currentTime = 0; const p = audio.play(); if (p && p.catch) p.catch(() => {}); }
              return;
            }
            if (playById(data.trackId, false, opts)) return;
          } catch { /* Host unavailable — local decision below */ }
        }
        advanceLocal(auto, fadeMs);
      }

      function prev() {
        const { queue, queueIndex, shuffle, position } = snap();
        if (!queue.length) return;
        clearSkip();
        if (position > 3 && audio) { audio.currentTime = 0; set({ position: 0 }); return; }
        report(snap().track, true);
        let index;
        if (shuffle && queue.length > 1) {
          do { index = Math.floor(Math.random() * queue.length); } while (index === queueIndex);
        } else {
          index = queueIndex - 1;
          if (index < 0) index = queue.length - 1;
        }
        set({ queueIndex: index });
        loadTrack(queue[index], true);
      }

      function toggle() {
        if (!audio || !snap().track) return;
        clearSkip();
        if (snap().playing) audio.pause();
        /* §3.2 重开之后摆回来的那一首：元素里还没有东西，按播放 = 从上次的位置接着装 */
        else if (snap().resumable) { const cur = snap(); loadTrack(cur.track, true, { resumeAt: cur.position }); }
        /* 上一次加载已经放坏了：再按播放 = 重新装一遍（不然 play() 立刻再拒绝一次，结论被去重吞掉） */
        else if (failedSeq === loadSeq) loadTrack(snap().track, true);
        else {
          const p = audio.play();
          if (p && p.catch) p.catch(onPlayRejected);
        }
      }

      function seek(seconds) {
        if (!audio || !snap().track) return;
        const dur = snap().duration;
        const target = Math.min(Math.max(0, seconds), dur > 0 ? dur : seconds);
        try { audio.currentTime = target; } catch { /* not seekable yet */ }
        set({ position: target, seekVersion: snap().seekVersion + 1 });
      }

      /* ================================================================
       * §3.6 说话 / 朗读时压低音量（思路来自 dsh-music-panel 的 audio-focus，代码自写）。
       * 两层各管各的：本窗口这一层（window.__dshMusicAudioFocus.begin / end——别的插件在同一个页面里调）
       * 和主机那一层（别的插件走 HTTP → 主机登记簿 → 经点歌队列广播给每一扇窗口）。生效倍率取两层里更低的那个，
       * 乘在元素音量上（audio.volume = 用户音量 × 倍率）：响度均衡是在音频图里另加增益，两者相乘、互不覆盖
       * （量响度时按元素音量归一，压着也照量）。按下按这一份的 fadeMs 渐变（30 毫秒一步）；每一份带有效期，
       * 到点自动回来——调用方忘了 end 也不会一直压着。 */
      const DUCK_STEP_MS = 30;
      const DUCK_LOCAL_TTL_MS = 60000;
      const DUCK_LOCAL_LEVEL = 0.3;
      const DUCK_LOCAL_FADE_MS = 300;
      const localDucks = new Map(); // reason → { level, fadeMs, expiresAt }（本窗口这一层）
      let hostDuck = { active: false, level: 1, fadeMs: 0, reasons: [] }; // 主机那一层
      let duckMul = 1; // 现在真的乘在元素上的倍率
      let duckTimer = null; // 渐变的一步，或本窗口那一层的到期
      const duckReason = (value) => {
        const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
        return /^[a-z0-9:_-]{1,64}$/.test(key) ? key : '';
      };
      const duckNum = (value) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
      function pruneLocal() {
        const at = Date.now();
        let fade = 0;
        for (const [reason, entry] of localDucks) {
          if (entry.expiresAt <= at) { localDucks.delete(reason); if (entry.fadeMs > fade) fade = entry.fadeMs; }
        }
        return fade;
      }
      /* 现在该压到多少：两层里更低的那个 */
      function duckTarget() {
        let level = 1;
        let fadeMs = 0;
        for (const entry of localDucks.values()) if (entry.expiresAt > Date.now() && entry.level < level) { level = entry.level; fadeMs = entry.fadeMs; }
        if (hostDuck.active && hostDuck.level < level) { level = hostDuck.level; fadeMs = hostDuck.fadeMs; }
        return { level, fadeMs };
      }
      const duckState = () => {
        const target = duckTarget();
        return {
          active: target.level < 1, level: target.level, fadeMs: target.fadeMs,
          reasons: [...localDucks.keys(), ...(hostDuck.active ? hostDuck.reasons : [])],
          mul: Math.round(duckMul * 1000) / 1000, // 现在真的乘着的倍率（渐变途中和 level 不一样）
        };
      };
      /* 元素上的音量 = 音量 × 压低倍率；§3.9 曲间淡入淡出途中，新主元素按正弦淡入、旧的那份按余弦淡出（两条平方和恒为 1） */
      function applyVolume() {
        const base = snap().volume * duckMul;
        const cur = audio;
        const f = fade;
        if (!cur) return;
        if (!f || f.el === cur) { cur.volume = base; return; }
        const k = Math.min(1, Math.max(0, (f.i + 0.5) / f.steps));
        cur.volume = base * Math.sin((k * Math.PI) / 2);
        f.el.volume = base * Math.cos((k * Math.PI) / 2);
      }
      /* 往目标倍率渐变：压下去按目标那一份的 fadeMs，松开按刚走掉的那一份的 fadeMs（releaseMs） */
      function duckApply(releaseMs) {
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        const from = duckMul;
        const to = duckTarget();
        set({ duck: duckState() });
        if (from === to.level) { armDuck(); return; }
        const ms = to.level < from ? to.fadeMs || 0 : releaseMs || 0;
        const steps = Math.max(1, Math.round(ms / DUCK_STEP_MS));
        let i = 0;
        const step = () => {
          i += 1;
          duckMul = i >= steps ? to.level : from + (to.level - from) * (i / steps);
          applyVolume();
          set({ duck: duckState() }); // 界面上「现在压着多少」跟着渐变走
          if (i < steps) duckTimer = setTimeout(step, DUCK_STEP_MS);
          else { duckTimer = null; armDuck(); }
        };
        duckTimer = setTimeout(step, steps > 1 ? DUCK_STEP_MS : 0);
      }
      /* 盯着本窗口那一层最早到期的一份：到点清掉、淡回来 */
      function armDuck() {
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        let first = 0;
        for (const entry of localDucks.values()) if (Number.isFinite(entry.expiresAt) && (!first || entry.expiresAt < first)) first = entry.expiresAt;
        if (!first) return;
        duckTimer = setTimeout(() => { duckTimer = null; duckApply(pruneLocal()); }, Math.max(0, first - Date.now()));
      }
      /* 本窗口这一层：{ reason, level?, fadeMs?, ttlMs? }；同一个理由重复调 = 续期 + 换参数 */
      function beginDuck(reason, opts) {
        const key = duckReason(reason);
        if (!key) return duckState();
        const o = opts && typeof opts === 'object' ? opts : {};
        pruneLocal();
        const level = duckNum(o.level);
        const fade = duckNum(o.fadeMs);
        const ttl = duckNum(o.ttlMs);
        localDucks.set(key, {
          level: level === null ? DUCK_LOCAL_LEVEL : Math.min(1, Math.max(0, level)),
          fadeMs: fade === null ? DUCK_LOCAL_FADE_MS : Math.min(5000, Math.max(0, Math.round(fade))),
          expiresAt: ttl !== null && ttl <= 0 ? Infinity : Date.now() + (ttl === null ? DUCK_LOCAL_TTL_MS : Math.min(300000, ttl)),
        });
        duckApply(0);
        return duckState();
      }
      function endDuck(reason) {
        const key = duckReason(reason);
        const gone = localDucks.get(key);
        if (!gone) return duckState();
        localDucks.delete(key);
        duckApply(gone.fadeMs);
        return duckState();
      }
      /* 主机那一层（经点歌队列广播来的状态）：压着 / 松开、压到多少变了才动 */
      function setHostDuck(next) {
        const clean = {
          active: !!(next && next.active),
          level: next && Number.isFinite(Number(next.level)) ? Math.min(1, Math.max(0, Number(next.level))) : 1,
          fadeMs: next && Number.isFinite(Number(next.fadeMs)) ? Math.min(5000, Math.max(0, Number(next.fadeMs))) : 0,
          reasons: next && Array.isArray(next.reasons) ? next.reasons.filter((r) => typeof r === 'string').slice(0, 32) : [],
        };
        const was = hostDuck;
        hostDuck = clean;
        if (was.active !== clean.active || (clean.active && was.level !== clean.level)) duckApply(was.fadeMs || 0);
        else set({ duck: duckState() });
        return duckState();
      }

      function setVolume(v) {
        const volume = Math.min(1, Math.max(0, v));
        if (audio && volume > 0 && audio.muted) { audio.muted = false; set({ muted: false }); }
        set({ volume });
        applyVolume();
        writePrefs({ volume });
      }

      function toggleMute() {
        const muted = !snap().muted;
        if (audio) audio.muted = muted;
        set({ muted });
        writePrefs({ muted });
      }

      /* ================================================================
       * §3.3 睡眠定时器（思路来自 dsh-music-panel 的 sleep-timer，代码自写）：一个倒计时，到点暂停。
       * - 存的是截止时间戳（墙钟），不是「还剩几分钟」：页面重载、面板折起、切到别的面板都不影响——
       *   它挂在 apply() 根上（createPlayer），不放在会卸载的槽位里；重开之后按时间戳对上还剩多久；
       * - sleepAfter 是「播完这首停」的一次性标记，在 advance(true) 里生效（自然放完 / 平台试听到点都算）；
       * - 定时和「播完这首停」二选一：设一个就清另一个。
       * ================================================================ */
      let sleepTimer = null;
      function stopSleepTick() { if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; } }
      function sleepLeftNow() { const at = snap().sleepAt; return at ? Math.max(0, at - Date.now()) : 0; }
      function sleepTick() {
        sleepTimer = null;
        if (!snap().sleepAt) return;
        const left = sleepLeftNow();
        if (left > 0) {
          set({ sleepLeftMs: left });
          sleepTimer = setTimeout(sleepTick, Math.min(1000, left));
          return;
        }
        /* 到点：暂停（曲目和位置都留着，按一下播放键能接着听），定时清掉 */
        if (audio && !audio.paused) audio.pause();
        set({ sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0 });
        writePrefs({ sleepAt: null, sleepMinutes: 0 });
      }
      function armSleep() {
        stopSleepTick();
        if (!snap().sleepAt) { set({ sleepLeftMs: 0 }); return; }
        set({ sleepLeftMs: sleepLeftNow() });
        sleepTimer = setTimeout(sleepTick, 1000);
      }
      function setSleep(minutes) {
        const mins = Number(minutes);
        if (!Number.isFinite(mins) || !(mins > 0)) return false;
        const sleepAt = Date.now() + mins * 60000;
        const sleepMinutes = SLEEP_CHOICES.includes(mins) ? mins : 0;
        set({ sleepAt, sleepMinutes, sleepLeftMs: mins * 60000, sleepAfter: false });
        writePrefs({ sleepAt, sleepMinutes, sleepAfter: false });
        armSleep();
        return true;
      }
      function setSleepAfter(on) {
        if (!on) { clearSleep(); return; }
        stopSleepTick();
        set({ sleepAfter: true, sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0 });
        writePrefs({ sleepAfter: true, sleepAt: null, sleepMinutes: 0 });
      }
      function clearSleep() {
        stopSleepTick();
        set({ sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0, sleepAfter: false });
        writePrefs({ sleepAt: null, sleepMinutes: 0, sleepAfter: false });
      }
      /* 播放栏上的定时按钮：点一下换一档（关 → 15 → 30 → 60 分钟 → 播完这首停 → 关），和播放模式按钮同一套「轮换」 */
      function cycleSleep() {
        const s = snap();
        if (s.sleepAfter) { clearSleep(); return 'off'; }
        const i = s.sleepAt ? SLEEP_CHOICES.indexOf(s.sleepMinutes) : -1;
        const next = i >= 0 ? SLEEP_CHOICES[i + 1] : SLEEP_CHOICES[0];
        if (next) { setSleep(next); return next; }
        setSleepAfter(true);
        return 'after';
      }
      if (snap().sleepAt) armSleep();

      /* ================================================================
       * §3.2 重启续播（思路来自 dsh-music-panel 的 session/persist，代码自写）
       * 位置每 5 秒 + 暂停 / 停 / 关页前报给主机（主机防抖落 playback.json，原子写 + .bak）；窗口一开读回来：
       * 队列、歌名、位置都摆回去，但不出声（浏览器也不许没有手势就播）——播放键变成「继续播放」，按一下从原位置接着放。
       * 已经不在曲库的条目跳过；正在放的那首不在了就不恢复（位置没有意义）。
       * ================================================================ */
      const PROGRESS_MS = 5000;
      let progressTimer = null;
      function reportProgress(status, opts) {
        const cur = snap();
        if (!cur.track || cur.resumable) return; /* 摆回来的还没出声，位置就是存档里那个，不用再报 */
        const at = audio && isFinite(audio.currentTime) ? audio.currentTime : cur.position;
        syncHost({ status, position: Math.max(0, at), duration: cur.duration > 0 ? cur.duration : null }, opts, true);
      }
      function startProgress() {
        if (progressTimer) return;
        progressTimer = setInterval(() => reportProgress(snap().playing ? 'playing' : 'paused'), PROGRESS_MS);
      }
      function stopProgress() {
        if (!progressTimer) return;
        clearInterval(progressTimer);
        progressTimer = null;
      }
      if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
        /* 关页 / 刷新前报一次（keepalive 的请求不随页面一起被取消）；这个监听不属于某个 <audio>，换元素时不该被摘掉 */
        const onHide = () => reportProgress(snap().playing ? 'playing' : 'paused', { keepalive: true });
        window.addEventListener('pagehide', onHide);
        cleanups.push(() => window.removeEventListener('pagehide', onHide));
      }
      let resumeTried = false;
      async function restoreSession() {
        if (resumeTried) return false;
        resumeTried = true;
        if (!api || typeof api.playbackState !== 'function') return false;
        const data = await api.playbackState().catch(() => null);
        if (!data || typeof data !== 'object') return false;
        const entries = Array.isArray(data.queueFull) && data.queueFull.length ? data.queueFull : Array.isArray(data.queue) ? data.queue : [];
        if (!entries.length) return false;
        const idOf = (e) => (typeof e === 'string' ? e : (e && e.id));
        let at = Number.isInteger(data.queueIndex) ? data.queueIndex : -1;
        if (!(at >= 0 && at < entries.length)) at = data.trackId ? entries.findIndex((e) => idOf(e) === data.trackId) : -1;
        if (at < 0) return false;
        /* 库里的 id 要等曲库列表到了才对得上（窗口一开首扫可能还没完） */
        const tracks = hooks && typeof hooks.libraryTracks === 'function' ? await hooks.libraryTracks() : null;
        const list = [];
        let index = -1;
        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          const tr = typeof e === 'string' ? (tracks || []).find((x) => x && x.id === e) || null : resumeTrack(e);
          if (!tr) continue; /* 已经不在曲库的条目跳过 */
          if (i === at) index = list.length;
          list.push(tr);
        }
        if (index < 0) return false; /* 正在放的那首已经不在了 */
        /* 等曲库的这会儿用户已经动手了：以用户为准 */
        if (snap().track || (snap().queue || []).length || loadSeq !== 0) return false;
        const duration = Number(data.duration) > 0 ? Number(data.duration) : (list[index].duration || 0);
        let position = Number(data.position) >= 0 ? Number(data.position) : 0;
        if (duration > 0 && position >= duration - 1) position = 0; /* 存的是「已经放完」的那一拍：从头听 */
        const mode = {};
        if (typeof data.shuffle === 'boolean') mode.shuffle = data.shuffle;
        if (data.repeat === 'off' || data.repeat === 'all' || data.repeat === 'one') mode.repeat = data.repeat;
        set({ queue: list, queueIndex: index, track: list[index], position, duration, playing: false, loading: false, resumable: true, error: null, errorCase: null, ...mode });
        publishCard();
        return true;
      }

      function setMode(mode) {
        const next = mode === 'one'
          ? { shuffle: false, repeat: 'one' }
          : mode === 'shuffle'
            ? { shuffle: true, repeat: 'all' }
            : { shuffle: false, repeat: 'all' };
        set(next);
        writePrefs(next);
        syncHost({ mode: mode === 'one' ? 'single' : mode === 'shuffle' ? 'shuffle' : 'sequential' });
      }

      function cycleMode() {
        const s = snap();
        const cur = s.shuffle ? 'shuffle' : s.repeat === 'one' ? 'one' : 'order';
        setMode(cur === 'order' ? 'shuffle' : cur === 'shuffle' ? 'one' : 'order');
      }

      function stop() {
        flushLoudness();
        clearSkip();
        if (fade) stopFade(false);
        dropDeck('stopped'); /* §3.9：停 = 备用元素里装着的也清掉 */
        if (spare) { unbind(spare); spare = null; }
        if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
        set({ track: null, playing: false, loading: false, position: 0, duration: 0, queue: [], queueIndex: -1, source: null, upNext: [], error: null, errorCase: null, rescanning: false, resumable: false });
        /* §3.2：停 = 上次的队列和位置一起清掉，重开之后不再摆回来 */
        stopProgress();
        syncHost({ status: 'stopped', position: 0, trackId: null, queue: [], queueFull: [], queueIndex: -1 });
        card = null;
        const ms = mediaSession();
        if (ms) ms.metadata = null; // 只有队列真空了才清卡片
      }

      /* 给一个 <audio> 元素装上全部监听与包装（创建时、逃生换元素后各一次）。 */
      function bindAudio(el) {
        el.preload = 'auto';
        el.volume = snap().volume * duckMul;
        el.muted = snap().muted;
        wrapElement(el);
        listen(el, 'timeupdate', () => {
          const patch = { position: audio.currentTime };
          if (isFinite(audio.duration) && audio.duration > 0 && audio.duration !== snap().duration) patch.duration = audio.duration;
          set(patch);
          /* §3.16 平台试听：只给 30s（或平台标了 clipStartMs 的片段）→ 到点自动切下一首 */
          const tr = snap().track;
          if (tr && tr.preview && audio.currentTime >= previewEnd(tr)) advance(true);
          /* §3.9 曲间衔接：曲末还剩几秒、下一首已经装在备用元素里 → 现在就接上，旧的那份淡出、新的淡入 */
          const fadeSec = snap().crossfade;
          if (tr && fadeSec > 0 && !fade && !advancing && deck && deck.ready && deck.id !== tr.id
            && isFinite(audio.duration) && audio.duration > 0 && audio.duration - audio.currentTime <= fadeSec) {
            advance(true, Math.round(fadeSec * 1000));
          }
        });
        for (const name of ['loadedmetadata', 'durationchange']) {
          listen(el, name, () => {
            if (isFinite(audio.duration) && audio.duration > 0) set({ duration: audio.duration });
            publishCard();
          });
        }
        listen(el, 'play', () => { set({ playing: true, error: null }); loudOnPlay(); });
        listen(el, 'pause', () => { wantPlay = false; if (fade) stopFade(true); set({ playing: false }); flushLoudness(); stopProgress(); reportProgress('paused'); scheduleArm(); /* §3.9：暂停了就不留装着歌的备用元素 */ });
        listen(el, 'playing', () => { failStreak = 0; set({ playing: true, loading: false, error: null, errorCase: null, soundSeq: (snap().soundSeq || 0) + 1 }); publishCard(); loudOnPlay(); startProgress(); reportProgress('playing'); }); /* 出声了：上一次的失败结论作废 */
        listen(el, 'waiting', () => set({ loading: true }));
        listen(el, 'canplay', () => set({ loading: false }));
        listen(el, 'ended', () => { wantPlay = false; flushLoudness(); advance(true); });
        listen(el, 'error', () => {
          if (el !== audio) return; // 早已换掉的旧元素
          if (!snap().track) return; // stop() clears src; ignore that teardown
          if (revertCors(el)) return; // 响度均衡的跨源加载失败：已退回不带 crossorigin 重载
          onElementError(el);
        });
      }
      if (audio) bindAudio(audio);

      const ms = mediaSession();
      if (ms) {
        const handlers = {
          play: () => toggle(),
          pause: () => { if (audio) audio.pause(); },
          previoustrack: () => prev(),
          nexttrack: () => advance(false),
          seekto: (d) => { if (d && typeof d.seekTime === 'number') seek(d.seekTime); },
        };
        for (const [name, fn] of Object.entries(handlers)) {
          try { ms.setActionHandler(name, fn); } catch { /* action unsupported */ }
          cleanups.push(() => { try { ms.setActionHandler(name, null); } catch { /* ignore */ } });
        }
      }

      function dispose() {
        disposed = true;
        jobGen += 1;
        if (jobTimer) { clearTimeout(jobTimer); jobTimer = null; }
        loudFacts.clear();
        jobTried.clear();
        flushLoudness();
        reportProgress(snap().playing ? 'playing' : 'paused', { keepalive: true }); /* §3.2：插件停用 / 重载前的最后一报 */
        stopProgress();
        stopSleepTick();
        stopMeter();
        if (armTimer) { clearTimeout(armTimer); armTimer = null; }
        if (fade && fade.timer) clearTimeout(fade.timer);
        fade = null;
        for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
        for (const el of [...elCleanups.keys()]) unbind(el); /* 主元素、备用元素、池里的：监听全摘 */
        if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
        if (actx) { try { const p = actx.close(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } actx = null; }
        detachGraph();
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        localDucks.clear();
      }

      return {
        source: store,
        playTracks,
        appendTrack,
        playNext,
        playQueueNext,
        moveInQueue,
        removeFromQueue,
        playAll: (tracks, opts) => playTracks(tracks, 0, { ...(opts || {}), shuffleStart: true }),
        jumpTo,
        toggle,
        next: () => advance(false),
        prev,
        seek,
        setVolume,
        toggleMute,
        setMode,
        cycleMode,
        setLoudness,
        setEqOn,
        setEqBands,
        setEqPreset,
        /* §3.9 曲间衔接：0 = 播完直接接着放；1 / 2 / 3 = 曲末交叉淡入几秒 */
        setCrossfade(sec) {
          const n = FADE_CHOICES.includes(Number(sec)) ? Number(sec) : 0;
          writePrefs({ crossfade: n });
          if (n === snap().crossfade) return;
          set({ crossfade: n });
          if (!n && fade) stopFade(true);
        },
        setAutoSkip(on) {
          const autoSkip = !!on;
          if (autoSkip === snap().autoSkip) return;
          set({ autoSkip });
          writePrefs({ autoSkip });
          if (!autoSkip) clearSkip();
        },
        rescanAndRetry,
        /* §3.2 重启续播（窗口一开由 apply() 调一次） */
        restoreSession,
        /* §3.3 睡眠定时器 */
        setSleep,
        setSleepAfter,
        clearSleep,
        cycleSleep,
        sleepChoices: SLEEP_CHOICES,
        /* §3.6 压低音量 */
        beginDuck,
        endDuck,
        setHostDuck,
        audioFocus: Object.freeze({ begin: beginDuck, end: endDuck, status: duckState }),
        /* §3.1 的规则表与常数（纯函数，给测试钉住） */
        /* §3.8：曲库到了登记事实（常驻宿主订阅曲库时调）；页面可见性 / 面板开关变化时踢一脚 */
        noteTracks,
        kickLoudnessJob,
        rules: Object.freeze({ loudSourceFor, tagToSource, RG_REF_DB, PREMEASURE_MAX_BYTES, afterFailure, classifyFailure, hasNextTrack, SKIP_DELAY_MS, MAX_CONSECUTIVE_SKIPS, queueInsertAfter, queueMove, queueRemove, resumeEntry, resumeView, resumeTrack, RESUME_MAX, PROGRESS_MS,
          EQ_FREQS, EQ_MAX_DB, EQ_PRESETS, EQ_CURVE_HZ, eqNormalizeBands, eqIsFlat, eqPresetFor, eqCoefficients, eqResponseDb, eqHeadroomDb,
          FADE_CHOICES, FADE_STEP_MS, canPreload, predictNextIndex }),
        stop,
        dispose,
      };
    }

    /* ================================================================
     * 8. Shared UI atoms
     * ================================================================ */
    /* §3.1：播放出错的那一行（正在播放页 / 播放栏 / 迷你条 / 唱片抽屉共用）。
     * 「文件不在了」带一颗「重新扫描」：扫完还在曲库里就原地重试，不在了就把话说死；
     * 别的原因只给文案。没按钮时文案是直接子节点（沿用各处原来的排法）。 */
    function PlayError({ t, player, usePlayer, className, icon }) {
      const error = usePlayer((s) => s.error);
      const errorCase = usePlayer((s) => s.errorCase);
      const rescanning = usePlayer((s) => s.rescanning);
      if (!error) return null;
      const rescan = errorCase === 'missing' && !!player && typeof player.rescanAndRetry === 'function';
      return h('span', { className: (className || 'dshm-errorline') + (rescan ? ' dshm-playerror-row' : ''), role: 'alert' },
        icon || null,
        rescan ? h('span', { className: 'dshm-ellipsis' }, error) : error,
        rescan ? h('button', { type: 'button', className: 'dshm-errorbtn', disabled: !!rescanning, onClick: () => player.rescanAndRetry() }, rescanning ? t('rescanning') : t('rescan')) : null);
    }
    function IconButton({ label, title, onClick, active, disabled, className, children, ...rest }) {
      return h('button', {
        type: 'button',
        className: cx('dshm-iconbtn', active && 'dshm-iconbtn-active', className),
        'aria-label': label, title: title || label, onClick, disabled,
        'aria-pressed': active === undefined ? undefined : !!active,
        ...rest,
      }, children);
    }

    /* 迷你条开关（面板内唯一的控制面，播放栏 / 唱片主题都在用）：面板内悬浮条本来就让位，切一下眼前什么都不会变——
     * 所以图标自己报状态（开 = 面板右下角浮着实心小条；关 = 虚线空框 + 斜杠），开着时按钮底色也亮（不只换文字色：
     * label-secondary → brand-text 在暗色主题下几乎看不出），标签与提示把「已开启 / 已关闭」说出口；切换后的结果另有轻提示（见 setMiniHidden）。 */
    function MiniToggle({ t, miniHidden, setMiniHidden, size = 16, className }) {
      const on = !miniHidden;
      return h(IconButton, {
        label: on ? t('miniToggleOn') : t('miniToggleOff'),
        title: on ? t('miniToggleHint') : t('miniToggleHintOff'),
        className: cx('dshm-minitoggle', on && 'dshm-minitoggle-on', className),
        active: on,
        onClick: () => setMiniHidden(on), /* 开着 → 收起（hidden=true）；关着 → 放出来（hidden=false） */
      }, h(on ? IconMini : IconMiniOff, { size }));
    }

    /* 行内确认弹窗：替代浏览器原生 window.confirm（它会把 DSH 的暗色主题
     * 撕开一道灰色系统对话框）。一次说清、一次决定 —— Spotify 曲目把两段
     * 警告合并成一句，不再连环追问。 */
    /* 十七期：音源候选选择弹窗——自动匹配没对上时，把 MusicBrainz 上最接近的录音列出来（歌手 / 首次发行 / 时长 / 发行数 / 专辑），
     * 用户选定后才入库（候选已核实留档，下载管线照常交叉比对）。 */
    function MatchPicker({ t, picker, busy, onPick, onCancel }) {
      const { item, candidates } = picker;
      const [chosen, setChosen] = useState(0);
      useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onCancel]);
      return h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget) onCancel(); },
      }, h('div', { className: 'dshm-modal dshm-picker', role: 'dialog', 'aria-modal': true, 'aria-label': fmt(t('matchPickTitle'), { title: item.title }) },
        h('h3', { className: 'dshm-modal-title' }, fmt(t('matchPickTitle'), { title: item.title })),
        h('p', { className: 'dshm-modal-body' }, fmt(t('matchPickSub'), { artist: item.artist || t('unknownArtist') })),
        h('div', { className: 'dshm-picker-list', role: 'radiogroup', 'aria-label': t('matchPickList') },
          candidates.map((c, i) => h('button', {
            key: c.id || i, type: 'button', role: 'radio', 'aria-checked': i === chosen,
            className: cx('dshm-pick', i === chosen ? 'dshm-pick-on' : ''), onClick: () => setChosen(i),
          },
            h('div', { className: 'dshm-pick-main' },
              h('span', { className: 'dshm-pick-title' }, c.title || ''),
              h('span', { className: 'dshm-pick-artist' }, c.artist || t('unknownArtist'))),
            h('div', { className: 'dshm-pick-meta' }, [
              c.artistOk === false ? h('span', { key: 'a', className: 'dshm-pick-flag' }, t('matchPickOtherArtist')) : null,
              c.live ? h('span', { key: 'l', className: 'dshm-pick-flag' }, t('matchPickLive')) : null,
              c.releases > 0 && !c.official ? h('span', { key: 'o', className: 'dshm-pick-flag' }, t('matchPickBootleg')) : null,
              c.firstReleaseDate ? h('span', { key: 'd' }, fmt(t('matchPickFirst'), { date: c.firstReleaseDate })) : null,
              Number.isFinite(c.durationMs) && c.durationMs > 0 ? h('span', { key: 't' }, formatTime(Math.round(c.durationMs / 1000))) : null,
              c.releases > 0 ? h('span', { key: 'r' }, fmt(t('matchPickReleases'), { n: c.releases })) : null,
              c.album ? h('span', { key: 'al', className: 'dshm-pick-album' }, c.album) : null,
            ].filter(Boolean))))),
        h('p', { className: 'dshm-pick-note' }, t('matchPickNote')),
        h('div', { className: 'dshm-modal-actions' },
          h('button', { type: 'button', className: 'dshm-wbtn', onClick: onCancel }, t('matchPickNone')),
          h('button', {
            type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy || !candidates.length,
            onClick: () => onPick(candidates[chosen]),
          }, busy ? t('matchPickQueueing') : t('matchPickConfirm')))));
    }

    function ConfirmDialog({ t, title, body, confirmLabel, danger, onConfirm, onCancel }) {
      const cancelRef = useRef(null);
      useEffect(() => {
        if (cancelRef.current && cancelRef.current.focus) cancelRef.current.focus();
        const onKey = (e) => {
          if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
          if (e.key === 'Tab') { /* 焦点锁在弹窗内：只有两个按钮，手动轮转 */ e.preventDefault(); }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onCancel]);
      return h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget) onCancel(); },
      }, h('div', { className: 'dshm-modal', role: 'alertdialog', 'aria-modal': true, 'aria-label': title },
        h('h3', { className: 'dshm-modal-title' }, title),
        h('p', { className: 'dshm-modal-body' }, body),
        h('div', { className: 'dshm-modal-actions' },
          h('button', { ref: cancelRef, type: 'button', className: 'dshm-wbtn', onClick: onCancel }, t('cancelBtn')),
          h('button', {
            type: 'button', className: cx('dshm-wbtn', danger ? 'dshm-wbtn-danger' : 'dshm-wbtn-primary'),
            onClick: onConfirm,
          }, confirmLabel))));
    }

    /* `const ask = useConfirm(t)` → `ask({...})` 返回 Promise<boolean>；
     * 组件树里渲染 `{dialog}` 即可。 */
    function useConfirm(t) {
      const [req, setReq] = useState(null);
      const resolveRef = useRef(null);
      const ask = useCallback((opts) => new Promise((resolve) => {
        resolveRef.current = resolve;
        setReq(opts);
      }), []);
      const close = useCallback((val) => {
        setReq(null);
        if (resolveRef.current) { resolveRef.current(val); resolveRef.current = null; }
      }, []);
      const dialog = req ? h(ConfirmDialog, {
        t, ...req,
        onCancel: () => close(false),
        onConfirm: () => close(true),
      }) : null;
      return [ask, dialog];
    }

    /* ================================================================
     * §3.7 歌词条 · 封面取色（createCoverAccent）
     * 把封面缩成 16×16 数一遍像素，按色相分 18 桶累计分量（越饱和、越不贴着黑白越有分量），取最重的一桶做强调色；
     * 饱和度夹到 35%–80%、亮度夹到 42%–62%——深浅两种主题上都看得清，也不会把整条染成一团黑 / 一团白。
     * 整张图都没有颜色（黑白封面、灰色占位）→ null，调用方用回主题品牌色。
     * 跨源封面读像素会污染画布：先按 CORS 取，取不到就不带 CORS 再读一次，还读不出来就放弃（回 null）——
     * 一个颜色绝不能把歌词条拖垮。采样器可替换（setSampler）：没有 canvas / Image 的环境（冒烟脚本、极简垫片）塞假像素。
     * ================================================================ */
    const ACCENT_SIDE = 16;
    const ACCENT_BUCKETS = 18;
    const ACCENT_CACHE_MAX = 100;
    function rgbToHsl(r, g, b) {
      const max = Math.max(r, g, b) / 255;
      const min = Math.min(r, g, b) / 255;
      const l = (max + min) / 2;
      const d = max - min;
      if (d === 0) return [0, 0, l];
      const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      let h;
      if (max === r / 255) h = ((g - b) / 255 / d + (g < b ? 6 : 0)) * 60;
      else if (max === g / 255) h = ((b - r) / 255 / d + 2) * 60;
      else h = ((r - g) / 255 / d + 4) * 60;
      return [h, s, l];
    }
    /* 纯函数：RGBA 像素（Uint8ClampedArray 或数组）→ 'hsl(h s% l%)' 或 null */
    function accentFromPixels(rgba) {
      const count = Math.floor(((rgba && rgba.length) || 0) / 4);
      if (!(count >= 1)) return null;
      const weight = new Array(ACCENT_BUCKETS).fill(0);
      const satSum = new Array(ACCENT_BUCKETS).fill(0);
      const ligSum = new Array(ACCENT_BUCKETS).fill(0);
      const tally = new Array(ACCENT_BUCKETS).fill(0);
      const cosSum = new Array(ACCENT_BUCKETS).fill(0);
      const sinSum = new Array(ACCENT_BUCKETS).fill(0);
      let used = 0;
      let satMax = 0;
      for (let p = 0; p < count; p++) {
        const o = p * 4;
        if (rgba[o + 3] < 128) continue; /* 透明的丢掉 */
        const [hue, sat, lig] = rgbToHsl(rgba[o], rgba[o + 1], rgba[o + 2]);
        if (lig < 0.06 || lig > 0.96) continue; /* 纯黑 / 纯白的底不算颜色 */
        const bucket = Math.min(ACCENT_BUCKETS - 1, Math.floor(hue / (360 / ACCENT_BUCKETS)));
        weight[bucket] += 0.2 + sat * (1 - Math.abs(lig - 0.5));
        satSum[bucket] += sat;
        ligSum[bucket] += lig;
        tally[bucket] += 1;
        const rad = (hue * Math.PI) / 180;
        cosSum[bucket] += Math.cos(rad);
        sinSum[bucket] += Math.sin(rad);
        used += 1;
        if (sat > satMax) satMax = sat;
      }
      if (!used || satMax < 0.18) return null; /* 黑白 / 灰封面：不染色 */
      let best = 0;
      for (let bucket = 1; bucket < ACCENT_BUCKETS; bucket++) if (weight[bucket] > weight[best]) best = bucket;
      /* 桶内取圆均值（cos / sin 各自求和再 atan2）：纯红落在 0°，不会被推到桶中心（10°） */
      const hue = Math.round(Math.atan2(sinSum[best], cosSum[best]) * (180 / Math.PI) + 360) % 360;
      const sat = Math.max(0.35, Math.min(0.8, (satSum[best] / tally[best]) * 1.15));
      const lig = Math.max(0.42, Math.min(0.62, ligSum[best] / tally[best]));
      return 'hsl(' + hue + ' ' + Math.round(sat * 100) + '% ' + Math.round(lig * 100) + '%)';
    }
    function createCoverAccent() {
      const cache = new Map(); /* url → Promise<string|null>；null（灰图 / 读不出来）也记着，不反复试 */
      const done = new Map(); /* url → 已经算出来的 string|null：同步可取，换回听过的歌不用再等一帧 */
      let sampler = null;
      const trim = () => {
        while (done.size > ACCENT_CACHE_MAX) done.delete(done.keys().next().value);
      };
      /* 默认采样器：Image → 16×16 canvas → getImageData。cors=true 先按跨源规范取（对方给了 CORS 头才读得出来） */
      function canvasSample(url, cors) {
        return new Promise((resolve, reject) => {
          const img = new Image();
          if (cors) img.crossOrigin = 'anonymous';
          img.onload = () => {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = ACCENT_SIDE;
              canvas.height = ACCENT_SIDE;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (!ctx) throw new Error('no 2d context');
              ctx.drawImage(img, 0, 0, ACCENT_SIDE, ACCENT_SIDE);
              resolve(ctx.getImageData(0, 0, ACCENT_SIDE, ACCENT_SIDE).data);
            } catch (error) { reject(error); }
          };
          img.onerror = () => reject(new Error('cover load failed'));
          img.src = url;
        });
      }
      async function sample(url) {
        if (sampler) return sampler(url);
        try { return await canvasSample(url, true); }
        catch (first) {
          /* 再来一次不带 CORS：同源封面本来就不需要；跨源的读像素会抛 SecurityError → 调用方转成 null */
          try { return await canvasSample(url, false); } catch { throw first; }
        }
      }
      function pick(url) {
        const key = String(url || '');
        if (!key) return Promise.resolve(null);
        if (done.has(key)) return Promise.resolve(done.get(key));
        if (cache.has(key)) return cache.get(key);
        const job = sample(key).then((pixels) => accentFromPixels(pixels)).catch(() => null)
          .then((color) => { done.set(key, color || null); cache.delete(key); trim(); return color || null; });
        cache.set(key, job);
        if (cache.size > ACCENT_CACHE_MAX) cache.delete(cache.keys().next().value);
        return job;
      }
      const peek = (url) => done.get(String(url || '')); /* 没算过 → undefined；算过 → string | null */
      return Object.freeze({ pick, peek, quantize: accentFromPixels, setSampler: (fn) => { sampler = typeof fn === 'function' ? fn : null; } });
    }
    /* 当前这张封面的强调色（歌词条 / 正在播放页 / 迷你条共用）：算过的当场就有（peek），没算过先返回空、算出来再重渲染。
     * 状态按封面地址记：换歌后旧颜色不跟着走；这张封面以前算过 → 当场就用，不闪一下主题色。 */
    function useCoverAccent(coverAccent, url) {
      const known = (u) => (u && coverAccent && typeof coverAccent.peek === 'function' ? (coverAccent.peek(u) ?? null) : null);
      /* 状态按封面地址记：换歌后旧颜色不跟着走；这张封面以前算过（peek 有）→ 当场就用，不闪一下主题色 */
      const [got, setGot] = useState(() => ({ url, color: known(url) }));
      useEffect(() => {
        let alive = true;
        if (!url || !coverAccent) return undefined;
        Promise.resolve().then(() => coverAccent.pick(url)).then(
          (color) => { if (alive) setGot({ url, color: color || null }); },
          () => { if (alive) setGot({ url, color: null }); },
        );
        return () => { alive = false; };
      }, [coverAccent, url]);
      return got.url === url ? got.color : known(url);
    }

    function Cover({ track, size, className }) {
      const [failed, setFailed] = useState(false);
      const id = track && track.id;
      useEffect(() => { setFailed(false); }, [id]);
      const url = track && track.coverUrl && !failed ? resolveUrl(track.coverUrl) : null;
      // With `size`, dimensions are inline; without it, a CSS class owns them
      // (the now-playing hero shrinks through a container query).
      const style = size ? { width: size, height: size } : undefined;
      const glyph = size ? Math.max(14, Math.round(size * 0.4)) : 64;
      return h('div', { className: cx('dshm-cover', className), style },
        url
          ? h('img', { src: url, alt: '', loading: 'lazy', draggable: false, onError: () => setFailed(true) })
          : h('span', { className: 'dshm-cover-fallback' }, h(IconNote, { size: glyph })));
    }

    function EqBars({ playing }) {
      return h('span', { className: cx('dshm-eq', playing && 'dshm-eq-on'), 'aria-hidden': true },
        h('i'), h('i'), h('i'));
    }

    /** One-cycle play-mode button meta: icon/label/hint for the current mode. */
    function modeMeta(t, shuffle, repeat) {
      if (shuffle) return { icon: IconShuffle, label: t('modeShuffle'), hint: t('modeHintShuffle') };
      if (repeat === 'one') return { icon: IconRepeatOne, label: t('modeOne'), hint: t('modeHintOne') };
      return { icon: IconRepeat, label: t('modeOrder'), hint: t('modeHintOrder') };
    }

    /** Token-styled slider with pointer + keyboard control, value 0..1. */
    /* ------------------------------------------------------------------
     * Welcome (v7): the blue big-fish-with-headphones mascot.
     * Drawn as inline SVG; every colour comes from theme tokens so the
     * illustration follows light/dark like the rest of the panel.
     * ------------------------------------------------------------------ */
    function FishLogo({ size }) {
      return h('svg', {
        viewBox: '0 0 200 200', width: size || 168, height: size || 168,
        className: 'dshm-fish', 'aria-hidden': 'true', focusable: 'false',
      },
        h('defs', null,
          h('linearGradient', { id: 'dshmFishBody', x1: '0.1', y1: '0', x2: '0.9', y2: '1' },
            h('stop', { offset: '0%', style: { stopColor: 'var(--dsw-alias-brand-primary)' } }),
            h('stop', { offset: '100%', style: { stopColor: 'var(--dsw-alias-brand-primary)', stopOpacity: '0.72' } }))),
        /* tail fin */
        h('path', {
          d: 'M44 104 C24 88 18 72 24 60 C42 72 52 83 60 96 L60 112 C52 125 42 136 24 148 C18 136 24 120 44 104 Z',
          fill: 'url(#dshmFishBody)',
        }),
        /* dorsal fin */
        h('path', {
          d: 'M92 58 C100 40 122 36 134 50 C126 60 110 66 98 68 Z',
          fill: 'url(#dshmFishBody)', opacity: '0.9',
        }),
        /* body */
        h('ellipse', { cx: 104, cy: 104, rx: 60, ry: 46, fill: 'url(#dshmFishBody)' }),
        /* belly highlight */
        h('ellipse', { cx: 110, cy: 122, rx: 38, ry: 20, fill: 'var(--dsw-alias-label-primary-inverted)', opacity: '0.18' }),
        /* headphone band */
        h('path', {
          d: 'M62 92 C62 44 144 44 144 92', fill: 'none',
          stroke: 'var(--dsw-alias-label-primary)', strokeWidth: 9, strokeLinecap: 'round',
        }),
        /* ear cups */
        h('rect', { x: 52, y: 84, width: 22, height: 38, rx: 10, fill: 'var(--dsw-alias-label-primary)' }),
        h('rect', { x: 132, y: 84, width: 22, height: 38, rx: 10, fill: 'var(--dsw-alias-label-primary)' }),
        h('rect', { x: 58, y: 91, width: 10, height: 24, rx: 5, fill: 'var(--dsw-alias-bg-layer-1)', opacity: '0.35' }),
        h('rect', { x: 138, y: 91, width: 10, height: 24, rx: 5, fill: 'var(--dsw-alias-bg-layer-1)', opacity: '0.35' }),
        /* eye + pupil */
        h('circle', { cx: 140, cy: 104, r: 10, fill: 'var(--dsw-alias-label-primary-inverted)' }),
        h('circle', { cx: 143, cy: 104, r: 4.6, fill: 'var(--dsw-alias-label-primary)' }),
        /* mouth */
        h('path', {
          d: 'M148 122 q9 7 17 1', fill: 'none',
          stroke: 'var(--dsw-alias-label-primary)', strokeWidth: 3, strokeLinecap: 'round', opacity: '0.7',
        }),
        /* musical note */
        h('g', { transform: 'translate(158 52) rotate(12)', fill: 'var(--dsw-alias-label-primary)', opacity: '0.85' },
          h('rect', { x: 2, y: 0, width: 3, height: 22, rx: 1.5 }),
          h('path', { d: 'M5 0 q9 3 9 10 q-4 -4 -9 -3 Z' }),
          h('circle', { cx: 1, cy: 23, r: 4.4 })));
    }

    /* First-run welcome flow: hero -> taste -> library choice -> starter progress.
     * The host owns starter provisioning; this view only reflects its status. */
    /* ================================================================
     * 11d. 设置页（首启欢迎流程的继任者）：一个页面收齐「喜欢列表同步 / 推荐口味 / 音乐库」。
     *      - 首启（onboarding 未完成）：顶部是真实 Logo 的欢迎区，底部「先随便看看 / 完成」；
     *        「完成」= 原欢迎流程的收尾（口味 + 曲库选择 → 选 starter 则展示进度 → 进入推荐）。
     *      - 老用户：右上角「设置」进来，改完「保存设置」；section 可让入口直接滚到某个区块。
     *      Logo 走主机 /dsh-music/icon.png（包内真实图标），取不到时退回内嵌 FishLogo。
     * ================================================================ */
    /* 尺寸由内联 style 驱动（旧 CSS 写死 56px，size 参数对 img 无效）；
     * drop-shadow 只给 ≥40px 的大图：侧栏/报头的小尺寸加阴影会糊掉轮廓。
     * 落点：首启欢迎区、侧栏入口、面板报头、四个空状态/冷启动、迷你 FAB 无封面兜底。 */
    function PluginLogo({ size = 160, alt = 'dsh-music' }) {
      const [failed, setFailed] = useState(false);
      if (failed) return h(FishLogo, { size });
      return h('img', {
        className: 'dshm-logo', src: resolveUrl('/dsh-music/icon.png'), width: size, height: size,
        style: { width: size, height: size, filter: size >= 40 ? 'drop-shadow(0 4px 10px var(--dsw-alias-bg-mask-2))' : 'none' },
        alt, draggable: false, decoding: 'async',
        onError: () => setFailed(true),
      });
    }

    /* 面板 / 迷你条共用背景预设：默认小蓝鱼水印，其余四套简约底纹。
     * 单一 ui.bg 存储 + prefs 持久化 → 面板、迷你条、悬浮球天然同步。 */
    const BG_PRESETS = [
      { id: 'logo', nameKey: 'bgLogo' },
      { id: 'mist', nameKey: 'bgMist' },
      { id: 'dune', nameKey: 'bgDune' },
      { id: 'vinyl', nameKey: 'bgVinyl' },
    ];
    const BG_IDS = BG_PRESETS.map((p) => p.id);

    /* The record stage shares the plugin's player, lists and navigation. */
    const THEMES = [
      { id: 'classic', label: 'themeClassic' },
      { id: 'record', label: 'themeRecord' },
    ];
    /* 三十期：「界面主题」分节暂不开放（用户 2026-12-04 要求先从设置里藏起来）。关着时设置页不渲染这一节；
     * 已存成唱片的偏好原样保留（唱片舞台照常可用），要重新开放把这里改成 true 即可（设置页组件也可用 themeSettingsOpen 覆盖，供测试走两种状态）。 */
    const THEME_SETTINGS_OPEN = false;

    function themeHome(theme) {
      return theme === 'record' ? 'record' : 'library';
    }

    function ThemeChoices({ t, theme, onTheme }) {
      return h('div', { className: 'dshm-theme-choices', role: 'radiogroup', 'aria-label': t('themeTitle') },
        THEMES.map(({ id, label }) => h('button', {
          key: id, type: 'button', className: 'dshm-bg-tilebtn dshm-theme-choice', 'data-theme-choice': id,
          'aria-checked': theme === id, role: 'radio', tabIndex: theme === id ? 0 : -1,
          onClick: () => onTheme(id),
          onKeyDown: (event) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? THEMES[0] : event.key === 'End' ? THEMES[1] : THEMES.find((option) => option.id !== id);
            onTheme(next.id);
            event.currentTarget.parentElement.querySelector('[data-theme-choice="' + next.id + '"]').focus();
          },
        }, h('span', { className: 'dshm-bg-tile dshm-theme-swatch', 'aria-hidden': true },
          id === 'classic' ? h(React.Fragment, null, h('i'), h('i'), h('i')) : h('i', { className: 'dshm-theme-record' }),
          h('span', { className: 'dshm-bg-tilecheck dshm-theme-check' }, h(IconCheck, { size: 10 }))),
        t(label))));
    }

    const RECORD_PREVIEW_COUNT = 5;
    const RECORD_ROW_STEP = 52;
    const RECORD_ORBIT_GUTTER = 48;

    function RecordArc({ rows, radius, side, label }) {
      return h('div', { className: 'dshm-record-arc', 'data-side': side, role: 'group', 'aria-label': label,
        style: { '--record-row-height': RECORD_ROW_STEP + 'px' } },
        rows.map((row, index) => {
          // Move each row horizontally to the disc's concentric circle.
          const y = (index - (rows.length - 1) / 2) * RECORD_ROW_STEP;
          const offset = radius - Math.sqrt(radius * radius - y * y);
          return h('div', { className: 'dshm-record-arc-row', key: row.key ?? index,
            style: { '--record-row-x': (side === 'left' ? offset : -offset) + 'px' } }, row);
        }));
    }

    function RecordSwitch({ t, options, selected, onSelect, label }) {
      return h('div', { className: 'dshm-record-switch', role: 'group', 'aria-label': t(label) },
        options.map(([value, labelKey]) => h('button', {
          key: value, type: 'button', 'aria-pressed': selected === value, onClick: () => onSelect(value),
        }, t(labelKey))));
    }

    function RecordRecent({ t, history, useHistory, useLibrary, player, openDetails }) {
      const status = useHistory((s) => s.status);
      const events = useHistory((s) => s.events);
      const tracks = useLibrary((s) => s.tracks);
      useEffect(() => { if (history.source.getSnapshot().status === 'idle') history.load(50); }, [history]);

      const recent = useMemo(() => {
        const indexed = new Map(tracks.map((track) => [track.id, track]));
        const seen = new Set();
        const entries = [];
        for (const event of events || []) {
          const key = event.trackId || likeKey(event);
          if (seen.has(key)) continue;
          seen.add(key);
          entries.push({ key, event, track: indexed.get(event.trackId) });
          if (entries.length === 6) break;
        }
        return entries;
      }, [events, tracks]);

      return h('section', { className: 'dshm-record-recent', 'aria-label': t('historyTitle') },
        h('button', { type: 'button', className: 'dshm-record-history', onClick: openDetails }, t('tabHistory')),
        recent.length > 0
          ? h('div', { className: 'dshm-record-albums' },
              recent.map(({ key, event, track }, index) => {
                const label = [event.title || t('untitled'), event.artist].filter(Boolean).join(' · ');
                const tilt = index - (recent.length - 1) / 2;
                return h('button', {
                  key, type: 'button', title: label, 'aria-label': label,
                  style: { '--record-album-angle': tilt * 5 + 'deg', '--record-album-y': tilt * tilt * 1.9 + 'px' },
                  onClick: () => {
                    if (!track) { openDetails(); return; }
                    const queue = recent.map((entry) => entry.track).filter(Boolean);
                    player.playTracks(queue, queue.indexOf(track));
                  },
                }, h(Thumb, { src: track?.coverUrl, size: 54 }));
              }))
          : h('span', { className: 'dshm-record-muted' }, t(status === 'idle' || status === 'loading' ? 'historyLoading' : status === 'error' ? 'historyError' : 'historyEmpty')));
    }

    function RecordSeek({ t, player, usePlayer }) {
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const svg = useRef(null);
      const [dragTime, setDragTime] = useState(null);
      const active = duration > 0;
      const displayed = dragTime ?? position;
      const fraction = active ? Math.min(1, Math.max(0, displayed / duration)) : 0;
      const path = 'M12 200 A188 188 0 0 1 388 200';
      const angle = Math.PI * fraction;

      function readPointer(event) {
        const box = svg.current.getBoundingClientRect();
        const x = (event.clientX - box.left) / box.width - 0.5;
        const y = (event.clientY - box.top) / box.height - 0.5;
        const part = y >= 0 ? (x > 0 ? 1 : 0) : 1 + Math.atan2(y, x) / Math.PI;
        return Math.max(0, Math.min(duration, part * duration));
      }

      return h(React.Fragment, null,
        h('svg', { ref: svg, className: 'dshm-record-progress', viewBox: '0 0 400 400' },
          h('path', { d: path, className: 'dshm-record-progress-track', 'aria-hidden': true }),
          h('path', { d: path, className: 'dshm-record-progress-fill', pathLength: 100,
            strokeDasharray: fraction * 100 + ' 100', 'aria-hidden': true }),
          active ? h('circle', { cx: 200 - 188 * Math.cos(angle), cy: 200 - 188 * Math.sin(angle), r: 3.8,
            className: 'dshm-record-progress-knob', 'aria-hidden': true }) : null,
          active ? h('path', { d: path, className: 'dshm-record-progress-input', role: 'slider',
            tabIndex: 0, 'aria-label': t('seekLabel'), 'aria-valuemin': 0, 'aria-valuemax': duration,
            'aria-valuenow': Math.min(duration, Math.max(0, displayed)),
            'aria-valuetext': formatTime(displayed) + ' / ' + formatTime(duration),
            onPointerDown: (event) => {
              if (event.button !== 0 || event.isPrimary === false) return;
              event.currentTarget.focus();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragTime(readPointer(event));
            },
            onPointerMove: (event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) setDragTime(readPointer(event));
            },
            onPointerUp: (event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              player.seek(readPointer(event));
              setDragTime(null);
            },
            onLostPointerCapture: () => setDragTime(null),
            onKeyDown: (event) => {
              const next = { Home: 0, End: duration, ArrowLeft: position - 5, ArrowDown: position - 5,
                ArrowRight: position + 5, ArrowUp: position + 5 }[event.key];
              if (next == null) return;
              event.preventDefault();
              event.stopPropagation();
              player.seek(Math.min(duration, Math.max(0, next)));
            },
          }) : null),
        h('span', { className: 'dshm-record-time', 'aria-hidden': true }, formatTime(displayed) + ' / ' + formatTime(duration)));
    }

    function RecordDisc({ t, player, lyrics, usePlayer, useLyrics, likes, useLikes, openArtistPage, openView, miniHidden, setMiniHidden }) {
      const track = usePlayer((s) => s.track);
      const playing = usePlayer((s) => s.playing);
      const volume = usePlayer((s) => s.volume);
      const muted = usePlayer((s) => s.muted);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const error = usePlayer((s) => s.error);
      const mode = modeMeta(t, shuffle, repeat);

      return h('section', { className: 'dshm-record-disc', 'data-playing': playing, 'aria-label': t('tabNow') },
        h('div', { className: 'dshm-record-sheen', 'aria-hidden': true }),
        h(RecordSeek, { key: track?.id, t, player, usePlayer }),
        track ? h('div', { className: 'dshm-record-label' },
          h('h2', { className: 'dshm-ellipsis', title: track.title }, track.title || t('untitled')),
          track.artist ? h('button', { type: 'button', className: 'dshm-ellipsis', onClick: () => openArtistPage(track.artist) }, track.artist) : null) : null,
        h('div', { className: 'dshm-record-lyrics' },
          error ? h(PlayError, { t, player, usePlayer, className: 'dshm-record-error' })
            : track ? h(LyricsPanel, { t, lyrics, player, useLyrics, usePlayer })
            : h('div', { className: 'dshm-record-idle' }, h(IconNote, { size: 28 }), t('noTrackTitle'))),
        h('div', { className: 'dshm-record-transport', role: 'group', 'aria-label': t('barLabel') },
          h(IconButton, { label: mode.label, title: mode.hint, active: shuffle || repeat === 'one', onClick: () => player.cycleMode() }, h(mode.icon, { size: 17 })),
          h(IconButton, { label: t('prev'), disabled: !track, onClick: () => player.prev() }, h(IconPrev, { size: 19 })),
          h(IconButton, {
            className: 'dshm-record-play', label: t(!track ? 'goLibrary' : playing ? 'pause' : 'play'),
            onClick: () => track ? player.toggle() : openView('library'),
          }, h(playing ? IconPause : IconPlay, { size: 24 })),
          h(IconButton, { label: t('next'), disabled: !track, onClick: () => player.next() }, h(IconNext, { size: 19 })),
          h(IconButton, { label: t('tabNowQueue'), disabled: !track, onClick: () => openView('now', { recordQueue: true }) }, h(IconQueue, { size: 17 }))),
        h('div', { className: 'dshm-record-utilities' },
          track && likes ? h(LikeButton, { t, item: track, likes, useLikes }) : null,
          track && likes ? h(DislikeButton, { t, item: track, likes, useLikes }) : null,
          h(IconButton, { label: t(muted ? 'unmute' : 'mute'), onClick: () => player.toggleMute() }, h(muted || !volume ? IconMute : IconVolume, { size: 15 })),
          h(Slider, { value: muted ? 0 : volume, label: t('volume'), onChange: (value) => player.setVolume(value) }),
          h(MiniToggle, { t, miniHidden, setMiniHidden, size: 15, className: 'dshm-record-minitoggle' })));
    }

    function RecordStage({ t, bg, blocked, libraryProps, recoProps, nowProps, history, useHistory, miniHidden, setMiniHidden, openSettings, openView }) {
      const measure = useRef(null);
      const [radius, setRadius] = useState(328);
      useEffect(() => {
        const element = measure.current;
        if (!element) return undefined;
        const update = () => setRadius(Math.max(170, element.clientWidth / 2 + RECORD_ORBIT_GUTTER));
        update();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
      }, []);

      return h('div', {
        className: 'dshm-record-stage', 'data-record-bg': bg,
        ref: (node) => { if (node) node.inert = blocked; },
        style: { '--record-orbit-gutter': RECORD_ORBIT_GUTTER + 'px' },
      },
        h('div', { className: 'dshm-record-landscape', 'aria-hidden': true }),
        h('header', { className: 'dshm-record-header' },
          h('h1', null, h(PluginLogo, { size: 26, alt: '' }), 'dsh-music'),
          h(IconButton, { label: t('settingsTitle'), onClick: () => openSettings() }, h(IconGear, { size: 19 }))),
        h('div', { className: 'dshm-record-room' },
          h(RecordRecent, { t, history, useHistory, useLibrary: libraryProps.useLibrary, player: nowProps.player, openDetails: () => openView('history') }),
          h('div', { className: 'dshm-record-center', ref: measure },
            h(RecordDisc, { ...nowProps, miniHidden, setMiniHidden })),
          h(LibraryView, { ...libraryProps, arcRadius: radius, openDetails: (tab, search) => openView('library', { libTabWish: tab, recordSearch: !!search }) }),
          h(RecoView, { ...recoProps, arcRadius: radius, openDetails: () => openView('reco') }),
          h('footer', { className: 'dshm-record-playground' },
            h('div', null, h(IconSparkles, { size: 15 }), h('strong', null, 'Playground'), h('span', null, t('playgroundComing'))),
            /* 三十三期：「AI 歌单」已落地（曲库内智能歌单）→ 真按钮，进曲库·歌单子页并直接弹生成表单；其余三项仍是占位 */
            h('ul', null, ['playgroundLab', 'playgroundPlaylist', 'playgroundBox', 'playgroundStory'].map((key) => h('li', { key },
              key === 'playgroundPlaylist'
                ? h('button', {
                    type: 'button', className: 'dshm-record-link', title: t('playgroundPlaylistHint'),
                    onClick: () => openView('library', { libTabWish: 'playlists', playlistGenWish: true }),
                  }, t(key), ' ›')
                : h('span', null, t(key))))))));
    }

    function RecordSheet({ t, label, children, onClose, settings, bar }) {
      const content = useRef(null);
      useEffect(() => {
        const previous = document.activeElement;
        if (!content.current?.contains(previous)) content.current?.focus();
        return () => { if (previous?.isConnected && !previous.closest('[inert]')) previous.focus(); };
      }, []);
      return h('div', { className: 'dshm-record-scrim', onClick: (event) => {
        if (event.target === event.currentTarget) onClose();
      } }, h('section', { className: 'dshm-record-sheet', role: 'dialog', 'aria-label': label },
        !settings ? h('header', null, h('h2', null, label), h(IconButton, {
          label: t('recordClose'), onClick: onClose,
        }, h(IconClose, { size: 18 }))) : null,
        h('div', { className: 'dshm-record-sheet-content', tabIndex: -1, ref: content }, children), bar));
    }


    /* 背景层：绝对定位铺满容器、pointer-events:none，内容在其上（见 CSS z-index 提升）。
     * kind 决定几何：panel 大鱼右下角 / mini 条内小鱼 / fab 只上底纹 / tile 设置页预览。 */
    function BgLayer({ bg, kind }) {
      const id = BG_IDS.includes(bg) ? bg : 'logo';
      return h('div', { className: 'dshm-bg', 'data-dshm-bg': id, 'data-dshm-bg-kind': kind || 'panel', 'aria-hidden': true },
        id === 'logo' && kind !== 'fab'
          ? h('img', {
              className: 'dshm-bg-logo', src: resolveUrl('/dsh-music/icon.png'), alt: '', draggable: false, decoding: 'async',
              onError: (e) => { e.currentTarget.style.display = 'none'; },
            })
          : null);
    }

    function SettingsView({ t, onboarding, useOnboarding, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, section, onExit, onRoute, onViewLikes, useUi, onBg, theme, onTheme, onComposerControls, onComposerLyrics, useLikes, likes, library, themeSettingsOpen = THEME_SETTINGS_OPEN, player, usePlayer, hostSettings, useSettings, updateCheck, useUpdate }) {
      const snap = useOnboarding((st) => st) || {}
      const firstRun = snap.completed !== true;
      /* 导入过的「我喜欢」里还没入库的数量：决定首启出口落到哪里（有 → 「我喜欢」列表，把「入库」摆到眼前；导入只标 ♥，新用户在这里最容易断线） */
      const likeItems = useLikes ? (useLikes((st) => st.items || []) || []) : [];
      const likedMissing = likeItems.filter((it) => !it.audioUrl && !it.inLibrary).length;
      const bg = useUi ? (useUi((s) => s.bg) || 'logo') : 'logo';
      const taste = snap.taste || {};
      const [genres, setGenres] = useState(() => (taste.genres || []).slice());
      const [langs, setLangs] = useState(() => (taste.languages || []).slice());
      const [mode, setMode] = useState(snap.mode === 'starter' || snap.mode === 'none' ? 'starter' : (snap.completed === true ? 'local' : 'starter'));
      const [dirPath, setDirPath] = useState(snap.libraryPath || '');
      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);
      const [savedAt, setSavedAt] = useState(0);
      const [starterPhase, setStarterPhase] = useState(false);
      const likedRef = useRef(null);
      const tasteRef = useRef(null);
      const libRef = useRef(null);
      /* 九期：两个名单的入口计数（取消喜欢名单 / 不喜欢名单），名单本体在弹窗里按需拉取 */
      const removedCount = useLikes ? (useLikes((st) => st.removedCount || 0) || 0) : 0;
      const dislikeCount = useLikes ? (useLikes((st) => st.dislikeCount || 0) || 0) : 0;
      const [listModal, setListModal] = useState(null);
      const listEntry = (kind, labelKey, hintKey, n) => h('button', {
        type: 'button', className: 'dshm-linkbtn dshm-set-listlink', title: t(hintKey), 'aria-label': fmt(t(labelKey), { n }),
        onClick: () => setListModal(kind),
      }, fmt(t(labelKey), { n }), h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }));

      /* 喜欢列表区块挂载期间保持登录态：首启自动展开网易云扫码；老用户仅静默加载状态，默认收起三家卡片、按需点击才取码。 */
      useEffect(() => {
        if (!likedSync) return undefined;
        if (firstRun) {
          if (!likedSync.source.getSnapshot().open) likedSync.open('netease');
        } else if (!likedSync.source.getSnapshot().loaded) {
          likedSync.load();
        }
        return () => likedSync.close();
      }, [likedSync, firstRun]);
      /* 入口可指定区块（「我喜欢」页的导入按钮 → 直接滚到喜欢列表同步） */
      useEffect(() => {
        const el = section === 'liked' ? likedRef.current : section === 'taste' ? tasteRef.current : section === 'lib' ? libRef.current : null;
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
      }, [section]);
      /* 首启选了 starter：进度由 onboarding 服务轮询，就绪后刷新曲库 */
      useEffect(() => {
        if (!starterPhase || !onboarding) return undefined;
        const st = onboarding.source.getSnapshot().starter;
        if (!st || st.status !== 'downloading') onboarding.pollStarter();
        return undefined;
      }, [starterPhase, onboarding]);

      const genreOptions = ['pop', 'rock', 'electronic', 'hip hop', 'jazz', 'classical', 'folk', 'blues', 'soul', 'funk', 'reggae', 'metal', 'punk', 'country', 'ambient'];
      const genreLabel = (g) => 'genre_' + g.replace(/[^a-z]/g, '');
      const langOptions = [
        { value: '中文', key: 'lang_zh' }, { value: '英语', key: 'lang_en' }, { value: '粤语', key: 'lang_yue' },
        { value: '日语', key: 'lang_ja' }, { value: '韩语', key: 'lang_ko' }, { value: '法语', key: 'lang_fr' },
        { value: '西班牙语', key: 'lang_es' }, { value: '葡萄牙语', key: 'lang_pt' }, { value: '意大利语', key: 'lang_it' },
      ];
      const toggle = (list, setList, value) =>
        setList(list.indexOf(value) >= 0 ? list.filter((x) => x !== value) : list.concat([value]));

      const starter = snap.starter;
      const starterTracks = (starter && starter.tracks) || [];
      const starterTotal = (starter && starter.total) || starterTracks.length;
      const starterDone = (starter && starter.done) || 0;
      const starterStatus = starter ? starter.status : 'idle';
      const starterPct = starterTotal > 0 ? Math.min(100, Math.round((starterDone / starterTotal) * 100)) : (starterStatus === 'ready' ? 100 : 0);

      function payloadFor(over) {
        const m = (over && over.mode) || mode;
        const payload = { taste: { genres, languages: langs }, libraryMode: m };
        if (m === 'starter') payload.useStarter = true;
        else if (dirPath.trim()) payload.libraryPath = dirPath.trim();
        return payload;
      }
      /* 首启「完成」：口味 + 曲库一起落盘；选 starter 则进入进度面板；导入了喜欢列表但还没入库 → 落到「我喜欢」而非通用曲库页 */
      async function finish() {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        try {
          await onboarding.complete(payloadFor());
        } catch (err) {
          setFailed(true);
          setBusy(false);
          return;
        }
        setBusy(false);
        if (mode === 'starter' && starterStatus !== 'ready') setStarterPhase(true);
        else onRoute(likedMissing > 0 ? 'likes' : 'library');
      }
      /* 老用户不再有「保存」按钮：口味 / 曲库改动 400ms 防抖自动落盘（主机对已就绪的 starter 不会重复下载）。
         保存中再改动 → 记一笔 dirty，上一笔完成后立刻补上；卸载时把还没落盘的那笔冲掉。 */
      const saveTimer = useRef(null);
      const savingRef = useRef(false);
      const dirtyRef = useRef(false);
      const payloadRef = useRef(payloadFor);
      payloadRef.current = payloadFor;
      const persistRef = useRef(null);
      persistRef.current = async (over) => {
        if (!onboarding) return;
        if (savingRef.current) { dirtyRef.current = true; return; }
        savingRef.current = true;
        try {
          await onboarding.complete(payloadRef.current(over));
          setFailed(false);
          setSavedAt(Date.now());
        } catch (err) {
          setFailed(true);
        }
        savingRef.current = false;
        if (dirtyRef.current) { dirtyRef.current = false; persistRef.current(); }
      };
      const scheduleSave = () => {
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => { saveTimer.current = null; persistRef.current(); }, 400);
      };
      const saveNow = (over) => {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
        persistRef.current(over);
      };
      useEffect(() => () => {
        if (saveTimer.current) { clearTimeout(saveTimer.current); persistRef.current(); }
      }, []);
      useEffect(() => {
        if (!savedAt) return undefined;
        const id = setTimeout(() => setSavedAt(0), 2400);
        return () => clearTimeout(id);
      }, [savedAt]);
      function skipAll() {
        onRoute('reco');
      }

      const tasteChip = (value, label, list, setList) => h('button', {
        key: value, type: 'button',
        className: cx('dshm-wchip', list.indexOf(value) >= 0 && 'dshm-wchip-on'),
        'aria-pressed': list.indexOf(value) >= 0,
        onClick: () => { toggle(list, setList, value); if (!firstRun) scheduleSave(); },
      }, label);

      const pickCard = (value, icon, title, body) => h('button', {
        key: value, type: 'button',
        className: cx('dshm-wcard', mode === value && 'dshm-wcard-on'),
        'aria-pressed': mode === value,
        onClick: () => setMode(value),
      },
        h('span', { className: 'dshm-wcard-icon' }, h(icon, { size: 20 })),
        h('span', { className: 'dshm-wcard-text' },
          h('span', { className: 'dshm-wcard-title' }, title),
          h('span', { className: 'dshm-wcard-body' }, body)));

      /* 区块头：首启 = 小标题 + 一句引导（新用户需要解释）；老用户 = 左列一个安静的标签，解释全部撤走 */
      const sectionHead = (id, title, sub) => firstRun
        ? h('div', { className: 'dshm-set-head' },
            h('h2', { className: 'dshm-wstep-title', id }, title),
            sub ? h('p', { className: 'dshm-wstep-sub' }, sub) : null)
        : h('h2', { className: 'dshm-set-label', id }, title);

      /* ── ① 喜欢列表同步：网易云 / QQ 音乐 / Spotify 各一行手风琴（新用户分步引导） ── */
      const likedSection = h('section', { className: 'dshm-set-section', ref: likedRef, 'aria-label': t('setLikedTitle') },
        sectionHead('dshm-set-liked', t('setLikedTitle'), t('setLikedSub')),
        h('div', { className: 'dshm-set-body' }, h(LikedProviders, {
          t, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, firstRun, onViewLikes,
          /* 同步结果里「已取消喜欢未加回」→ 打开取消喜欢名单弹窗 */
          onViewRemoved: likes ? () => setListModal('removed') : null }),
          /* 名单入口：同步先过这份名单，用户得能看见里面有什么、能恢复 */
          likes && !firstRun ? listEntry('removed', 'removedListEntry', 'removedListHint', removedCount) : null));

      /* ── ② 推荐口味 ── */
      const tasteSection = h('section', { className: 'dshm-set-section', ref: tasteRef, 'aria-label': t('setTasteTitle') },
        sectionHead('dshm-set-taste', t('setTasteTitle'), t('welcomeTasteSub')),
        h('div', { className: 'dshm-set-body' },
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel' }, t('welcomeGenres')),
            h('div', { className: 'dshm-wchips' }, genreOptions.map((g) => tasteChip(g, t(genreLabel(g)), genres, setGenres)))),
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel' }, t('welcomeLanguages')),
            h('div', { className: 'dshm-wchips' }, langOptions.map((o) => tasteChip(o.value, t(o.key), langs, setLangs)))),
          firstRun ? h('p', { className: 'dshm-whint' }, t('welcomeTasteNote')) : null,
          /* 不喜欢名单入口：推荐只避开这些歌本身（不屏蔽歌手），可随时撤销 */
          likes && !firstRun ? listEntry('dislikes', 'dislikesEntry', 'dislikesEntryHint', dislikeCount) : null));

      /* ── ③ 音乐库：首启两张说明卡（需要解释）；老用户一行单选标签 + 目录输入，改动即存 ── */
      const modeChip = (value, label) => h('button', {
        key: value, type: 'button', role: 'radio', 'aria-checked': mode === value,
        className: cx('dshm-wchip', mode === value && 'dshm-wchip-on'),
        onClick: () => { setMode(value); saveNow(payloadFor({ mode: value })); },
      }, label);
      const pathInput = h('div', { className: 'dshm-wpath' },
        firstRun ? h('label', { className: 'dshm-wlabel', htmlFor: 'dshm-wpath' }, t('welcomePathLabel')) : null,
        h('input', {
          id: 'dshm-wpath', type: 'text', className: 'dshm-winput', 'aria-label': t('welcomePathLabel'),
          placeholder: t('welcomePathPlaceholder'), value: dirPath,
          onChange: (e) => setDirPath(e.target.value),
          onBlur: () => { if (!firstRun) saveNow(); },
          onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur(); },
        }),
        h('p', { className: 'dshm-whint' }, t(firstRun ? 'welcomePathHint' : 'setPathHint')));
      /* §3.11「曲库文件夹有变化时自动重扫」：和响度均衡同一套 wchip 形态。只在本地文件夹模式下有意义（starter 曲库不走
       * 文件夹监听）；主机那边的开关还没读到（老版本 / 没读到）就不摆，免得摆一个按了没反应的开关、或先亮一下再翻过去 */
      const autoRescanSnap = useSettings ? useSettings((st) => st) : null;
      const autoRescanOn = autoRescanSnap && autoRescanSnap.loaded && typeof autoRescanSnap.autoRescan === 'boolean' ? autoRescanSnap.autoRescan : undefined;
      const autoRescanChip = !firstRun && mode !== 'starter' && hostSettings && typeof hostSettings.set === 'function' && autoRescanOn !== undefined
        ? h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-autorescan-label' }, t('setAutoRescanLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-autorescan-label' },
              [true, false].map((value) => h('button', {
                key: String(value), type: 'button', role: 'radio', 'aria-checked': autoRescanOn === value,
                className: cx('dshm-wchip', autoRescanOn === value && 'dshm-wchip-on'),
                onClick: () => { hostSettings.set({ autoRescan: value }); },
              }, value ? t('setLoudnessOn') : t('setLoudnessOff')))),
            h('p', { className: 'dshm-whint' }, t('setAutoRescanHint')))
        : null;

      /* §3.14「有新版本了」：主机每 24 小时查一次，面板进设置页时读它上次的结论（重启先给上次的）；真有更新才在顶部出一行。
       * 自动查失败是安静的（离线的机器不该被念叨）；只有人自己点了「现在检查」，成没成才说一声。 */
      const updateSnap = useUpdate ? useUpdate((st) => st) : null;
      const updateToggle = autoRescanSnap && autoRescanSnap.loaded && typeof autoRescanSnap.updateCheck === 'boolean' ? autoRescanSnap.updateCheck : undefined;
      const [updateNote, setUpdateNote] = useState('');
      const [updateCopied, setUpdateCopied] = useState(false);
      const updateNoteTimer = useRef(null);
      const updateCopyTimer = useRef(null);
      useEffect(() => () => { clearTimeout(updateNoteTimer.current); clearTimeout(updateCopyTimer.current); }, []);
      useEffect(() => {
        if (firstRun || !updateCheck || updateToggle === undefined) return undefined;
        updateCheck.load();
        return undefined;
      }, [updateCheck, firstRun, updateToggle]);
      const updateVersion = updateSnap && updateSnap.current ? updateSnap.current : null;
      const updateWanted = !!(updateSnap && updateSnap.hasUpdate && updateSnap.enabled !== false && updateSnap.latest);
      const updateBusy = !!(updateSnap && updateSnap.checking);
      const noteUpdate = (key) => {
        setUpdateNote(key);
        clearTimeout(updateNoteTimer.current);
        updateNoteTimer.current = setTimeout(() => setUpdateNote(''), 4000);
      };
      const runUpdateCheck = () => {
        if (!updateCheck || updateBusy) return;
        updateCheck.check().then((snap) => {
          if (snap && snap.enabled === false) return;
          if (snap && snap.ok && !snap.hasUpdate) noteUpdate('updateIsLatest');
          else if (!snap || !snap.ok) noteUpdate('updateCheckFailed');
        }, () => noteUpdate('updateCheckFailed'));
      };
      const copyUpdateLine = async (text) => {
        try {
          if (typeof navigator === 'undefined' || !navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
          await navigator.clipboard.writeText(text);
          setUpdateCopied(true);
          clearTimeout(updateCopyTimer.current);
          updateCopyTimer.current = setTimeout(() => setUpdateCopied(false), 2000);
        } catch { noteUpdate('updateCopyFailed'); }
      };
      const updateBanner = !firstRun && (updateWanted || updateNote)
        ? h('div', { className: 'dshm-set-update', 'data-dshm-update': updateWanted ? 'new' : 'note', role: 'status' },
            updateWanted
              ? h('div', { className: 'dshm-set-update-new' },
                  h(IconSparkles, { size: 16 }),
                  h('div', { className: 'dshm-set-update-text' },
                    h('strong', null, fmt(t('updateAvailable'), { version: updateSnap.latest, current: updateVersion || '?' })),
                    h('span', null, fmt(t('updateAsk'), { version: updateSnap.latest }))),
                  h('button', {
                    type: 'button', className: 'dshm-set-update-copy',
                    onClick: () => { copyUpdateLine(fmt(t('updateAsk'), { version: updateSnap.latest })); },
                  }, updateCopied ? t('updateCopied') : t('updateCopy')))
              : null,
            updateNote ? h('div', { className: 'dshm-set-update-note' }, t(updateNote)) : null)
        : null;

      /* 「关于」：当前版本 + 自动查新版本的开关 + 现在检查。开关存主机（<数据目录>/settings.json），关着 = 主机一个请求都不发。
       * 主机没这条路由（老版本）/ 还没读到开关就不摆，免得摆一个按了没反应的开关。 */
      const updateChip = !firstRun && hostSettings && typeof hostSettings.set === 'function' && updateToggle !== undefined
        ? h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-updatecheck-label' }, t('setUpdateCheckLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-updatecheck-label' },
              [true, false].map((value) => h('button', {
                key: String(value), type: 'button', role: 'radio', 'aria-checked': updateToggle === value,
                className: cx('dshm-wchip', updateToggle === value && 'dshm-wchip-on'),
                onClick: () => { hostSettings.set({ updateCheck: value }); },
              }, value ? t('setLoudnessOn') : t('setLoudnessOff')))))
        : null;
      const aboutSection = !firstRun
        ? h('section', { className: 'dshm-set-section', 'aria-label': t('setAboutTitle') },
            sectionHead('dshm-set-about', t('setAboutTitle'), null),
            h('div', { className: 'dshm-set-body' },
              updateVersion ? h('p', { className: 'dshm-set-about-version' }, fmt(t('setAboutVersion'), { version: updateVersion })) : null,
              updateChip,
              h('p', { className: 'dshm-whint' }, t('setUpdateCheckHint')),
              updateCheck
                ? h('button', {
                    type: 'button', className: 'dshm-wbtn', disabled: updateBusy || updateToggle === false || (updateSnap && updateSnap.enabled === false),
                    onClick: runUpdateCheck,
                  }, h(IconRefresh, { size: 14 }), t(updateBusy ? 'updateChecking' : 'updateCheckNow'))
                : null))
        : null;
      const libSection = h('section', { className: 'dshm-set-section', ref: libRef, 'aria-label': t('setLibTitle') },
        sectionHead('dshm-set-lib', t('setLibTitle'), firstRun ? t('welcomeLibSub') : null),
        h('div', { className: 'dshm-set-body' },
          firstRun
            ? h('div', { className: 'dshm-wcards' },
                pickCard('local', IconFolder, t('welcomeLocalTitle'), t('welcomeLocalBody')),
                pickCard('starter', IconSparkles, t('welcomeStarterTitle'), t('welcomeStarterBody')))
            : h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-label': t('setLibTitle') },
                modeChip('local', t('setLibLocalShort')), modeChip('starter', t('setLibStarterShort'))),
          mode === 'starter'
            ? h('p', { className: 'dshm-whint' }, t(firstRun ? 'welcomeStarterHint' : 'welcomeStarterBody'))
            : pathInput,
          autoRescanChip,
          /* 回收站入口：删掉的本地文件先挪到这里，可还原 / 彻底删除（不自动清理） */
          library && !firstRun ? listEntry('trash', 'trashEntry', 'trashHint', 0) : null));

      /* 「界面主题」：THEME_SETTINGS_OPEN 关着就不渲染这一节（三十期：暂不开放） */
      const themeSection = onTheme && themeSettingsOpen ? h('section', { className: 'dshm-set-section', 'aria-label': t('themeTitle') },
        sectionHead('dshm-set-theme', t('themeTitle')),
        h('div', { className: 'dshm-set-body' }, h(ThemeChoices, { t, theme, onTheme }))) : null;

      /* ── ④ 面板背景（老用户）：五套预设，点选立即生效并与迷你条/悬浮球同步；选中态 = 描边 + 角标，不只靠颜色 ── */
      const bgSection = !firstRun && useUi ? h('section', { className: 'dshm-set-section', 'aria-label': t('bgTitle') },
        sectionHead('dshm-set-bg', t('bgTitle')),
        h('div', { className: 'dshm-set-body' },
          h('div', { className: 'dshm-bg-tiles', role: 'radiogroup', 'aria-label': t('bgTitle') },
            BG_PRESETS.map((p) => h('button', {
              key: p.id, type: 'button', role: 'radio', 'aria-checked': bg === p.id,
              className: 'dshm-bg-tilebtn', onClick: () => onBg && onBg(p.id),
            },
              h('span', { className: 'dshm-bg-tile' },
                h(BgLayer, { bg: p.id, kind: 'tile' }),
                h('span', { className: 'dshm-bg-tilecheck', 'aria-hidden': true }, h(IconCheck, { size: 10 }))),
              t(p.nameKey)))))) : null;

      /* ── ⑤ 响度均衡（老用户）：边放边量，把每首歌往同一个响度水位上补——队列里不再有的响、有的轻；关掉就是原样输出。
       *    状态行只说人话：测到哪了 / 在等什么 / 为什么这首用不了（选择器各取一个原始值，不每次渲染都造新对象） ── */
      const loudOn = usePlayer((s) => s.loudnessEnabled);
      const loudState = usePlayer((s) => s.loudness.state);
      const loudDb = usePlayer((s) => (s.loudness.measuredDb == null ? null : Math.round(s.loudness.measuredDb)));
      const loudGain = usePlayer((s) => { const g = Math.round(s.loudness.gainDb * 10) / 10; return (g > 0 ? '+' : '') + g; });
      const loudFrom = usePlayer((s) => s.loudness.from);
      const loudStatus = !loudOn ? null
        : loudState === 'active' && loudFrom === 'tag' && loudDb != null ? fmt(t('setLoudnessTag'), { db: loudDb, gain: loudGain })
        : loudState === 'active' && loudDb != null ? fmt(t('setLoudnessActive'), { db: loudDb, gain: loudGain })
          : loudState === 'active' ? t('setLoudnessMeasuring')
            : loudState === 'waiting' ? t('setLoudnessWaiting')
              : loudState === 'unavailable' ? t('setLoudnessUnavailable')
                : null;
      const loudChip = (value, label) => h('button', {
        key: String(value), type: 'button', role: 'radio', 'aria-checked': loudOn === value,
        className: cx('dshm-wchip', loudOn === value && 'dshm-wchip-on'),
        onClick: () => { player.setLoudness(value); },
      }, label);
      /* §3.10 均衡器：开关 + 十段曲线存偏好（eq: { on, bands }），预设是从曲线推出来的（custom = 自己拧过）。
       * 选择器防守：老状态对象里可能还没有 eq。这首歌 / 这个环境接管不了（eqBypassed）→ 下面说一声。 */
      const eqOn = usePlayer((s) => !!(s.eq && s.eq.on));
      const eqBands = usePlayer((s) => (s.eq && Array.isArray(s.eq.bands) ? s.eq.bands : EQ_PRESETS.flat));
      const eqPreset = usePlayer((s) => (s.eq && s.eq.preset) || eqPresetFor(s.eq && Array.isArray(s.eq.bands) ? s.eq.bands : EQ_PRESETS.flat));
      const eqBypassed = usePlayer((s) => !!(s.eq && s.eq.on && s.eqBypassed));
      const eqChip = (value, label) => h('button', {
        key: 'eq' + String(value), type: 'button', role: 'radio', 'aria-checked': eqOn === value,
        className: cx('dshm-wchip', eqOn === value && 'dshm-wchip-on'),
        onClick: () => { player.setEqOn(value); },
      }, label);
      const eqPresetChip = (id, label) => h('button', {
        key: 'eqp' + id, type: 'button', role: 'radio', 'aria-checked': eqPreset === id,
        className: cx('dshm-wchip', eqPreset === id && 'dshm-wchip-on'),
        onClick: () => { player.setEqPreset(id); },
      }, label);
      /* §3.1 播放失败策略的开关（与响度均衡同一套 wchip 形态） */
      /* §3.9 曲间衔接的档位（秒；0 = 播完直接切） */
      const crossfade = usePlayer((s) => s.crossfade || 0);
      const autoSkip = usePlayer((s) => s.autoSkip);
      const autoSkipChip = (value, label) => h('button', {
        key: String(value), type: 'button', role: 'radio', 'aria-checked': autoSkip === value,
        className: cx('dshm-wchip', autoSkip === value && 'dshm-wchip-on'),
        onClick: () => { player.setAutoSkip(value); },
      }, label);
      const composerControls = useUi((s) => s.composerControls);
      const composerChip = (value, label) => h('button', {
        key: String(value), type: 'button', role: 'radio', 'aria-checked': composerControls === value,
        className: cx('dshm-wchip', composerControls === value && 'dshm-wchip-on'),
        onClick: () => { onComposerControls(value); },
      }, label);
      /* §3.7 歌词条开关 */
      const composerLyrics = useUi((s) => s.composerLyrics);
      const composerLyricsChip = (value, label) => h('button', {
        key: 'lyrics' + String(value), type: 'button', role: 'radio', 'aria-checked': composerLyrics === value,
        className: cx('dshm-wchip', composerLyrics === value && 'dshm-wchip-on'),
        onClick: () => { onComposerLyrics(value); },
      }, label);
      const playSection = !firstRun ? h('section', { className: 'dshm-set-section', 'aria-label': t('setPlayTitle') },
        sectionHead('dshm-set-play', t('setPlayTitle')),
        h('div', { className: 'dshm-set-body' },
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-autoskip-label' }, t('setPlayAutoSkipLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-autoskip-label' },
              autoSkipChip(true, t('setLoudnessOn')), autoSkipChip(false, t('setLoudnessOff')))),
          h('p', { className: 'dshm-whint' }, t('setPlayAutoSkipHint')),
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-loudness-label' }, t('setLoudnessLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-loudness-label' },
              loudChip(true, t('setLoudnessOn')), loudChip(false, t('setLoudnessOff')))),
          h('p', { className: 'dshm-whint' }, t('setLoudnessHint')),
          loudStatus ? h('p', { className: 'dshm-whint', role: 'status' }, loudStatus) : null,
          /* §3.9 曲间衔接：下一首提前装进备用元素，曲末交叉淡入；0 = 播完直接切 */
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-fade-label' }, t('setFadeLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-fade-label' },
              FADE_CHOICES.map((sec) => h('button', {
                key: 'fade' + sec, type: 'button', role: 'radio', 'aria-checked': crossfade === sec,
                className: cx('dshm-wchip', crossfade === sec && 'dshm-wchip-on'),
                onClick: () => { player.setCrossfade(sec); },
              }, sec ? fmt(t('setFadeSecs'), { n: sec }) : t('setFadeOff'))))),
          h('p', { className: 'dshm-whint' }, t('setFadeHint')),
          h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-eq-label' }, t('setEqLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-eq-label' },
              eqChip(true, t('setLoudnessOn')), eqChip(false, t('setLoudnessOff')))),
          h('p', { className: 'dshm-whint' }, t('setEqHint')),
          eqOn ? h('div', { className: 'dshm-eq' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-eqpreset-label' }, t('setEqPresetLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-eqpreset-label' },
              Object.keys(EQ_PRESETS).map((id) => eqPresetChip(id, t(EQ_PRESET_LABEL_KEY(id)))),
              eqPreset === 'custom' ? eqPresetChip('custom', t('setEqCustom')) : null),
            h(EqEditor, { t, bands: eqBands, onChange: (bands) => { player.setEqBands(bands); } }),
            eqBypassed ? h('p', { className: 'dshm-whint', role: 'status' }, t('setEqBypassed')) : null) : null,
          composerControls !== undefined ? h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-composer-label' }, t('setComposerLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-composer-label' },
              composerChip(true, t('setLoudnessOn')), composerChip(false, t('setLoudnessOff')))) : null,
          composerControls !== undefined ? h('p', { className: 'dshm-whint' }, t('setComposerHint')) : null,
          composerLyrics !== undefined ? h('div', { className: 'dshm-wgroup' },
            h('div', { className: 'dshm-wlabel', id: 'dshm-set-composerlyrics-label' }, t('setComposerLyricsLabel')),
            h('div', { className: 'dshm-wchips', role: 'radiogroup', 'aria-labelledby': 'dshm-set-composerlyrics-label' },
              composerLyricsChip(true, t('setLoudnessOn')), composerLyricsChip(false, t('setLoudnessOff')))) : null,
          composerLyrics !== undefined ? h('p', { className: 'dshm-whint' }, t('setComposerLyricsHint')) : null)) : null;

      /* ── 首启选 starter 后的进度面板（原欢迎流程第 4 步） ── */
      const starterPanel = h('div', { className: 'dshm-welcome-panel dshm-set-section' },
        h('h2', { className: 'dshm-wstep-title' }, t('welcomeStarterTitle')),
        h('p', { className: 'dshm-wstep-sub' },
          starterStatus === 'ready' ? t('welcomeStarterReady')
            : starterStatus === 'failed' || starterStatus === 'skipped' ? t('welcomeStarterSkipped')
              : t('welcomeStarterDownloading')),
        h('div', { className: 'dshm-wprogress' },
          h('div', { className: 'dshm-wprogress-track' },
            h('div', { className: 'dshm-wprogress-fill', style: { width: starterPct + '%' } })),
          h('span', { className: 'dshm-count' }, starterDone + ' / ' + starterTotal)),
        starterTracks.length
          ? h('div', { className: 'dshm-wtracks' },
              h('div', { className: 'dshm-wlabel' }, t('welcomeCredits')),
              starterTracks.slice(0, 6).map((tr, i) => h('div', { className: 'dshm-wtrack', key: i },
                h('span', { className: 'dshm-ellipsis' }, (tr.title || '') + (tr.artist ? ' · ' + tr.artist : '')),
                h('span', { className: 'dshm-wtrack-lic' }, tr.license || (typeof tr.source === 'string' ? tr.source : '') || ''))))
          : null,
        h('div', { className: 'dshm-welcome-actions' },
          h('button', {
            type: 'button', className: 'dshm-wbtn dshm-wbtn-primary',
            onClick: () => onRoute(likedMissing > 0 ? 'likes' : 'reco'),
          }, h(likedMissing > 0 ? IconHeart : IconSparkles, { size: 15 }), t(likedMissing > 0 ? 'importViewLikes' : 'welcomeEnter'))));

      if (firstRun && starterPhase) {
        return h('div', { className: 'dshm-settings' },
          h('div', { className: 'dshm-settings-inner dshm-settings-narrow' }, starterPanel));
      }

      const hero = firstRun
        /* 杂志式左对齐报头：小徽标 + 标题 + 一句不兜售的副文。没有光晕、没有漂浮、没有打勾卖点墙。 */
        ? h('header', { className: 'dshm-welcome-hero dshm-set-hero' },
            h('div', { className: 'dshm-set-masthead' },
              h('div', { className: 'dshm-welcome-fish' }, h(PluginLogo, { size: 56 })),
              h('div', { className: 'dshm-set-masthead-text' },
                h('h1', { className: 'dshm-welcome-title' }, t('welcomeTitle')),
                h('p', { className: 'dshm-welcome-sub' }, t('welcomeSub')))),
            /* 三条要点改成一行安静的脚注（用 · 分隔），不再是一列打勾 */
            h('p', { className: 'dshm-welcome-points' },
              [t('welcomePoint1'), t('welcomePoint2'), t('welcomePoint3')]
                .map((text, i) => h('span', { className: 'dshm-wpoint', key: i }, h('span', { className: 'dshm-wpoint-dot', 'aria-hidden': true }), text))),
            h('p', { className: 'dshm-set-first-note' }, t('settingsFirstRunNote')))
        : null;

      const statusLine = failed
        ? h('span', { className: 'dshm-whint dshm-whint-err', role: 'alert' }, t('welcomeSaveFail'))
        : savedAt
          ? h('span', { className: 'dshm-set-saved', role: 'status' }, h(IconCheck, { size: 13 }), t('settingsSaved'))
          : null;

      /* 首启才有底部操作条（跳过 / 完成）；老用户自动保存，页脚整个撤掉 */
      const foot = firstRun
        ? h('div', { className: 'dshm-set-foot' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: skipAll }, t('welcomeSkip')),
            h('button', {
              type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy,
              onClick: finish,
            }, h(IconCheck, { size: 15 }), t(likedMissing > 0 ? 'welcomeFinishLikes' : 'welcomeFinish')),
            h('span', { className: 'dshm-set-foot-hint' }, t('settingsFinishHint')))
        : null;

      /* 老用户顶栏：返回 + 标题 + 保存状态；粘顶，这样无论滚到哪个区块，「已保存 / 保存失败」都在视线里 */
      const top = firstRun ? null : h('header', { className: 'dshm-set-top' },
        h('button', {
          type: 'button', className: 'dshm-set-back', onClick: onExit,
          'aria-label': t('settingsBack'), title: t('settingsBack'),
        }, h(IconChevronLeft, { size: 16 })),
        h('h1', { className: 'dshm-set-title' }, t('settingsTitle')),
        statusLine);

      return h('div', { className: cx('dshm-settings', firstRun ? 'dshm-settings-first' : 'dshm-settings-returning') },
        h('div', { className: 'dshm-settings-inner' },
          hero,
          top,
          updateBanner,
          h('div', { className: 'dshm-set-sections' },
            likedSection,
            tasteSection,
            libSection,
            playSection,
            themeSection,
            bgSection,
            aboutSection),
          foot),
        listModal === 'trash'
          ? (library ? h(TrashModal, { key: 'trash', t, library, onClose: () => setListModal(null) }) : null)
          : listModal && likes ? h(SongListModal, { key: listModal, t, kind: listModal, likes, useLikes, library, onClose: () => setListModal(null) }) : null);
    }

    /* 九期：名单弹窗（取消喜欢名单 / 不喜欢名单）。复用 picker 行样式；每行给撤销动作，改完就地更新。
     * 二十五期：曲库行不再有 🗑——「删除本地文件」挪到这里（两份名单都给，只对还在曲库里的条目显示）：主动点 + 二次确认，
     * 红线不变：删文件只由用户亲手触发，取消喜欢 / 不喜欢本身永远不碰文件。 */
    function SongListModal({ t, kind, likes, useLikes, library, onClose }) {
      const removed = kind === 'removed';
      const [items, setItems] = useState(null);
      const [error, setError] = useState(null);
      const [askConfirm, confirmDialog] = useConfirm(t);
      const reload = () => {
        if (removed) {
          likes.listRemoved()
            .then((d) => setItems(Array.isArray(d && d.items) ? d.items : []))
            .catch((err) => setError((err && err.message) || String(err)));
        } else {
          likes.load().then(() => setItems(likes.source.getSnapshot().dislikeItems || [])).catch(() => {});
        }
      };
      useEffect(() => {
        let alive = true;
        setError(null);
        if (removed) {
          likes.listRemoved()
            .then((d) => { if (alive) setItems(Array.isArray(d && d.items) ? d.items : []); })
            .catch((err) => { if (alive) setError((err && err.message) || String(err)); });
        } else {
          const snap = likes.source.getSnapshot();
          if (Array.isArray(snap.dislikeItems) && snap.dislikeItems.length) setItems(snap.dislikeItems);
          /* 名单计数可能先于列表到达（load 先 set 计数再 set 列表）——照常重拉一次，拿到最新顺序 */
          likes.load().then(() => { if (alive) setItems(likes.source.getSnapshot().dislikeItems || []); }).catch(() => {});
        }
        return () => { alive = false; };
      }, [likes, removed]);
      const admit = (it) => {
        if (removed) {
          /* 恢复喜欢 = 重新 ♥（顺带移出名单） */
          likes.toggle({ id: it.trackId || null, artist: it.artist, title: it.title, album: it.album, durationMs: it.durationMs }, true)
            .then((res) => { if (res && res.error) throw new Error(res.error); return setItems((list) => (list || []).filter((x) => x !== it)); })
            .catch((err) => setError((err && err.message) || String(err)));
        } else {
          likes.setDislike({ id: it.trackId || null, artist: it.artist, title: it.title }, false)
            .then((res) => { if (res && res.error) throw new Error(res.error); return setItems((list) => (list || []).filter((x) => x !== it)); })
            .catch((err) => setError((err && err.message) || String(err)));
        }
      };
      const forget = (it) => {
        likes.forgetRemoved(it)
          .then(() => setItems((list) => (list || []).filter((x) => x !== it)))
          .catch((err) => setError((err && err.message) || String(err)));
      };
      /* 删除本地文件：只对还在曲库里的条目（decorate 给了 16 位 trackId）；confirm:true 由这里的二次确认兜底（Spotify 收藏曲主机也要求）。
       * 删完文件不动喜欢 / 不喜欢 / 名单标记——名单留着，同步才不会把它加回来；行就地变成「不在曲库」，删除按钮随之消失。 */
      const canDelete = (it) => Boolean(it && it.inLibrary && typeof it.trackId === 'string' && /^[0-9a-f]{16}$/i.test(it.trackId));
      async function removeFile(it) {
        const name = it.title || t('untitled');
        const ok = await askConfirm({
          title: t('confirmDeleteTitle'),
          body: fmt(t('deleteConfirm'), { title: name }),
          confirmLabel: t('confirmDeleteBtn'),
          danger: true,
        });
        if (!ok) return;
        try {
          setError('');
          if (!library) throw new Error(t('deleteFailed'));
          await library.remove(it.trackId, true);
          /* 曲库服务已重扫；名单条目按主机 decorate 的口径就地改成「不在曲库」 */
          setItems((list) => (list || []).map((x) => (x === it ? { ...x, inLibrary: false, trackId: null } : x)));
          reload();
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        }
      }
      const title = removed ? t('removedListTitle') : t('dislikesTitle');
      const hint = removed ? t('removedListHint') : t('dislikesEntryHint');
      const emptyKey = removed ? 'removedListEmpty' : 'dislikesEmpty';
      useEffect(() => {
        if (!onClose) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const day = (ts) => (ts ? new Date(ts).toLocaleDateString() : '');
      const row = (it) => h('div', { key: (it.key || '') + '|' + (it.trackId || ''), className: 'dshm-dislike-row', role: 'listitem' },
        h('span', { className: 'dshm-ellipsis dshm-dislike-name' },
          (it.title || '') + (it.artist ? ' · ' + it.artist : '')
          + (removed && it.sources && Object.keys(it.sources).length ? ' · ' + Object.keys(it.sources).map((k) => t('provider_' + k) === 'provider_' + k ? k : t('provider_' + k)).join(' / ') : '')),
        h('span', { className: 'dshm-count dshm-dislike-date' }, removed && it.removedAt ? day(it.removedAt) : (it.dislikedAt ? day(it.dislikedAt) : '')),
        h('div', { className: 'dshm-removed-actions' },
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-chipbtn-on', title: removed ? t('removedRestoreTitle') : t('undislikeBtn'),
            onClick: () => admit(it),
          }, removed ? t('removedRestore') : t('undislikeBtn')),
          canDelete(it)
            ? h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-removed-del', title: t('deleteLocalTitle'),
              'aria-label': t('deleteLocalBtn') + ': ' + (it.title || t('untitled')),
              onClick: () => removeFile(it),
            }, h(IconTrash, { size: 12 }), t('deleteLocalBtn'))
            : null,
          removed
            ? h('button', { type: 'button', className: 'dshm-chipbtn', title: t('removedForgetTitle'), onClick: () => forget(it) }, t('removedForget'))
            : null));
      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-modal-mask', role: 'presentation',
          onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
        }, h('div', { className: 'dshm-modal dshm-listmodal', role: 'dialog', 'aria-modal': true, 'aria-label': title },
          h('div', { className: 'dshm-modal-title' }, title),
          h('div', { className: 'dshm-modal-body' }, h('p', { className: 'dshm-whint' }, hint)),
          error ? h('div', { className: 'dshm-errorline', role: 'alert' }, error) : null,
          h('div', { className: 'dshm-picker-list', role: 'list' },
            items == null
              ? h('div', { className: 'dshm-lyrics-hint' }, t('listLoading'))
              : items.length === 0
                ? h('div', { className: 'dshm-lyrics-hint' }, t(emptyKey))
                : items.map(row)),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn'))))),
        /* 二次确认弹窗后渲染 → 同 z-index 下盖在名单弹窗之上 */
        confirmDialog);
    }

    /* 回收站弹窗：删掉的本地文件先挪进主机的 trash/，这里可还原 / 彻底删除（彻底删除走二次确认）。
     * 红线不变：只有用户亲手点才动文件；列表按需拉取；不自动清理。 */
    function TrashModal({ t, library, onClose }) {
      const [items, setItems] = useState(null);
      const [error, setError] = useState(null);
      const [notice, setNotice] = useState('');
      const [busyId, setBusyId] = useState(null);
      const [askConfirm, confirmDialog] = useConfirm(t);
      useEffect(() => {
        let alive = true;
        if (!library) { setItems([]); return undefined; }
        library.trashList()
          .then((list) => { if (alive) setItems(Array.isArray(list) ? list : []); })
          .catch((err) => { if (alive) setError((err && err.message) || String(err)); });
        return () => { alive = false; };
      }, [library]);
      useEffect(() => {
        if (!onClose) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      async function restore(it) {
        setBusyId(it.id); setError('');
        try {
          await library.trashRestore(it.id);
          setNotice(fmt(t('trashRestored'), { title: it.name || it.id }));
          setItems((list) => (list || []).filter((x) => x.id !== it.id));
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        } finally { setBusyId(null); }
      }
      async function purge(it) {
        const name = it.name || it.id;
        const ok = await askConfirm({
          title: t('trashPurgeTitle'),
          body: fmt(t('trashPurgeConfirm'), { title: name }),
          confirmLabel: t('trashPurge'),
          danger: true,
        });
        if (!ok) return;
        setBusyId(it.id); setError('');
        try {
          await library.trashPurge(it.id);
          setItems((list) => (list || []).filter((x) => x.id !== it.id));
        } catch (err) {
          setError((err && err.message) || t('deleteFailed'));
        } finally { setBusyId(null); }
      }
      const title = t('trashTitle');
      const day = (ts) => (ts ? new Date(ts).toLocaleString() : '');
      const size = (n) => (typeof n === 'number' && n >= 0 ? (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB') : '');
      /* 行：文件名（悬停看原位置）· 删除时间 · 大小 · 还原 / 彻底删除；没记原位置的只能彻底删除 */
      const row = (it) => h('div', { key: it.id, className: 'dshm-dislike-row', role: 'listitem' },
        h('span', {
          className: 'dshm-ellipsis dshm-dislike-name',
          title: it.originalPath ? t('trashOriginal') + ': ' + it.originalPath : t('trashUnknownPath'),
        }, it.name),
        h('span', { className: 'dshm-count dshm-dislike-date' }, [day(it.deletedAt), size(it.size)].filter(Boolean).join(' · ')),
        h('div', { className: 'dshm-removed-actions' },
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-chipbtn-on', title: it.originalPath ? t('trashRestoreTitle') : t('trashUnknownPath'),
            'aria-label': t('trashRestore') + ': ' + it.name, disabled: busyId === it.id || !it.originalPath,
            onClick: () => restore(it),
          }, t('trashRestore')),
          h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-removed-del', title: t('trashPurgeTitle'),
            'aria-label': t('trashPurge') + ': ' + it.name, disabled: busyId === it.id,
            onClick: () => purge(it),
          }, h(IconTrash, { size: 12 }), t('trashPurge'))));
      return h(React.Fragment, null,
        h('div', {
          className: 'dshm-modal-mask', role: 'presentation',
          onClick: (e) => { if (e.target === e.currentTarget && onClose) onClose(); },
        }, h('div', { className: 'dshm-modal dshm-listmodal', role: 'dialog', 'aria-modal': true, 'aria-label': title },
          h('div', { className: 'dshm-modal-title' }, title),
          h('div', { className: 'dshm-modal-body' }, h('p', { className: 'dshm-whint' }, t('trashHint'))),
          error ? h('div', { className: 'dshm-errorline', role: 'alert' }, error) : null,
          notice && !error ? h('div', { className: 'dshm-set-saved', role: 'status' }, h(IconCheck, { size: 13 }), notice) : null,
          h('div', { className: 'dshm-picker-list', role: 'list' },
            items == null
              ? h('div', { className: 'dshm-lyrics-hint' }, t('listLoading'))
              : items.length === 0
                ? h('div', { className: 'dshm-lyrics-hint' }, t('trashEmpty'))
                : items.map(row)),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', onClick: onClose }, t('closeBtn'))))),
        confirmDialog);
    }

    /* ── §3.10 均衡器的三个小件 ── */
    /* 曲线：画十段合起来的频响（固定 ±12 dB 的窗口，中线上方是抬、下方是挖）——所以某一段的曲线正好过它的滑条 */
    function EqCurve({ bands }) {
      const W = 240; const H = 64; const half = (H - 4) / 2;
      const yOf = (db) => H / 2 - db * half / EQ_MAX_DB;
      const pts = EQ_CURVE_HZ.map((hz, i) => [(i / (EQ_CURVE_HZ.length - 1)) * W, yOf(eqResponseDb(bands, hz))]);
      return h('svg', { className: 'dshm-eq-curve', viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': true, focusable: false },
        [-EQ_MAX_DB, -6, 0, 6, EQ_MAX_DB].map((db) => h('line', { key: 'g' + db, className: db === 0 ? 'dshm-eq-mid' : 'dshm-eq-grid', x1: 0, x2: W, y1: yOf(db), y2: yOf(db) })),
        h('polyline', { className: 'dshm-eq-line', points: pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(2)).join(' ') }));
    }
    /* 一段：竖向滑条——按住拖，或键盘（上下 1 dB、PageUp / PageDown 3 dB、Home / End 到头） */
    function EqFader({ hz, value, label, onChange }) {
      const ref = useRef(null);
      const dragging = useRef(false);
      const fromEvent = (e) => {
        const el = ref.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        const r = el.getBoundingClientRect();
        const bottom = r.bottom != null ? r.bottom : r.top + r.height;
        return bottom > r.top ? Math.min(1, Math.max(0, (bottom - e.clientY) / (bottom - r.top))) : null;
      };
      const put = (f) => { if (f != null) onChange(Math.round(f * EQ_MAX_DB * 2 - EQ_MAX_DB)); };
      const step = (d) => onChange(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, value + d)));
      return h('div', {
        ref, className: 'dshm-eq-fader', role: 'slider', tabIndex: 0, 'aria-label': label,
        'aria-orientation': 'vertical', 'aria-valuemin': -EQ_MAX_DB, 'aria-valuemax': EQ_MAX_DB,
        'aria-valuenow': value, 'aria-valuetext': (value > 0 ? '+' : '') + value + ' dB',
        onPointerDown: (e) => {
          if (e.button != null && e.button !== 0) return;
          e.preventDefault();
          dragging.current = true;
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { if (typeof window !== 'undefined') window.addEventListener('pointerup', () => { dragging.current = false; }, { once: true }); }
          put(fromEvent(e));
        },
        onPointerMove: (e) => { if (dragging.current) put(fromEvent(e)); },
        onPointerUp: () => { dragging.current = false; },
        onPointerCancel: () => { dragging.current = false; },
        onKeyDown: (e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { step(1); e.preventDefault(); }
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
          else if (e.key === 'PageUp') { step(3); e.preventDefault(); }
          else if (e.key === 'PageDown') { step(-3); e.preventDefault(); }
          else if (e.key === 'Home') { onChange(-EQ_MAX_DB); e.preventDefault(); }
          else if (e.key === 'End') { onChange(EQ_MAX_DB); e.preventDefault(); }
        },
      },
      h('div', { className: 'dshm-eq-fader-track', 'aria-hidden': true },
        h('span', { className: 'dshm-eq-fader-zero' }),
        h('span', { className: 'dshm-eq-fader-fill', style: value >= 0 ? { bottom: '50%', height: (value / EQ_MAX_DB * 50) + '%' } : { top: '50%', height: (-value / EQ_MAX_DB * 50) + '%' } }),
        h('span', { className: 'dshm-eq-fader-thumb', style: { bottom: ((value + EQ_MAX_DB) / (EQ_MAX_DB * 2) * 100) + '%' } })),
      h('span', { className: 'dshm-eq-hz', 'aria-hidden': true }, hz >= 1000 ? (hz / 1000) + 'k' : String(hz)));
    }
    /* 编辑区：曲线 + 一句让了多少余量 + 十段 */
    function EqEditor({ t, bands, onChange }) {
      const hzText = (hz) => (hz >= 1000 ? (hz / 1000) + ' kHz' : hz + ' Hz');
      const head = eqHeadroomDb(bands);
      return h('div', { className: 'dshm-eq-editor' },
        h(EqCurve, { bands }),
        head < 0 ? h('p', { className: 'dshm-eq-headroom' }, fmt(t('setEqHeadroom'), { db: Math.round(-head * 10) / 10 })) : null,
        h('div', { className: 'dshm-eq-bands', role: 'group', 'aria-label': t('setEqBandsLabel') },
          EQ_FREQS.map((hz, i) => h(EqFader, {
            key: hz, hz, value: bands[i], label: fmt(t('setEqBandAria'), { hz: hzText(hz) }),
            onChange: (db) => { const next = bands.slice(); next[i] = db; onChange(next); },
          }))));
    }

    function Slider({ value, onChange, label, disabled, className }) {
      const ref = useRef(null);
      const [drag, setDrag] = useState(null);
      const v = Math.min(1, Math.max(0, drag == null ? (value || 0) : drag));
      const fromEvent = (e) => {
        const el = ref.current;
        if (!el) return 0;
        const r = el.getBoundingClientRect();
        return r.width > 0 ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
      };
      return h('div', {
        ref,
        className: cx('dshm-slider', drag != null && 'dshm-slider-drag', disabled && 'dshm-slider-disabled', className),
        role: 'slider', tabIndex: disabled ? -1 : 0,
        'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100,
        'aria-valuenow': Math.round(v * 100), 'aria-disabled': disabled || undefined,
        onPointerDown: (e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const f = fromEvent(e); setDrag(f); onChange(f);
        },
        onPointerMove: (e) => {
          if (disabled || drag == null) return;
          const f = fromEvent(e); setDrag(f); onChange(f);
        },
        onPointerUp: () => { if (drag != null) setDrag(null); },
        onPointerCancel: () => { if (drag != null) setDrag(null); },
        onKeyDown: (e) => {
          if (disabled) return;
          const step = 0.05;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { onChange(Math.min(1, (value || 0) + step)); e.preventDefault(); }
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { onChange(Math.max(0, (value || 0) - step)); e.preventDefault(); }
          else if (e.key === 'Home') { onChange(0); e.preventDefault(); }
          else if (e.key === 'End') { onChange(1); e.preventDefault(); }
        },
      }, h('div', { className: 'dshm-slider-track' },
        h('div', { className: 'dshm-slider-fill', style: { width: (v * 100) + '%' } }),
        h('div', { className: 'dshm-slider-thumb', style: { left: (v * 100) + '%' } })));
    }

    function EmptyState({ icon, title, body, tone, children }) {
      return h('div', { className: 'dshm-state' },
        h('div', { className: cx('dshm-state-icon', tone === 'error' && 'dshm-state-error') }, icon),
        h('div', { className: cx('dshm-state-title', tone === 'error' && 'dshm-state-error') }, title),
        body ? h('div', { className: 'dshm-state-body' }, body) : null,
        children);
    }

    function SkeletonRows() {
      const rows = [];
      for (let i = 0; i < 9; i++) {
        rows.push(h('div', { key: i, className: 'dshm-skel-row' },
          h('div', { className: 'dshm-skel-box', style: { width: 40, height: 40 } }),
          h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', gap: 6 } },
            h('div', { className: 'dshm-skel-box', style: { height: 12, width: (38 + ((i * 17) % 40)) + '%' } }),
            h('div', { className: 'dshm-skel-box', style: { height: 9, width: (22 + ((i * 11) % 26)) + '%' } }))));
      }
      return h('div', { className: 'dshm-skel', 'aria-hidden': true }, rows);
    }

    /* 来源小标文案。注意：收藏列表（likes）里的曲目 `source` 不是字符串，而是后台音源
     * 扫描记录对象 { status, checkedAt, query, level, hit, candidates, v }——以前这里原样
     * `return source || ''`，把对象直接塞进 <span> 当文本渲染，React 抛 #31
     * "Objects are not valid as a React child"，整个 main 面板被壳层 SlotErrorBoundary
     * 兜成空白并永久 abdicate（0.8.13 首页「播放」把收藏曲目送进播放器后，一点「正在播放」
     * 就触发）。这里必须是全函数：任何输入都只返回字符串。 */
    function sourceLabel(source, t) {
      if (source && typeof source === 'object') return t('sourceSpotify');
      if (source === 'spotify-liked') return t('sourceSpotify');
      if (source === 'dsh-music') return t('sourceDsh');
      if (source === 'apple-music') return t('sourceApple');
      return typeof source === 'string' ? source : '';
    }

    /* 「正在播放」来源小标：来源文案 + 导入来源（网易云 / QQ 音乐）用「 · » 串起来，永远返回字符串 */
    function nowSourceLabel(track, t) {
      const names = [];
      if (track) {
        const own = sourceLabel(track.source, t);
        if (own) names.push(own);
        const sources = track.sources && typeof track.sources === 'object' ? track.sources : null;
        if (sources) {
          for (const p of Object.keys(sources)) {
            const label = p === 'netease' ? t('srcNetease') : p === 'qq' ? t('srcQq') : p === 'qishui' ? t('srcQishui') : String(p);
            if (label && !names.includes(label)) names.push(label);
          }
        }
      }
      return names.join(' · ');
    }

    function LikeButton({ t, item, likes, useLikes, size = 15, className }) {
      const liked = useLikes((st) => !!st.keys[likeKey(item)]);
      return h('button', {
        type: 'button',
        className: cx('dshm-like-btn', liked && 'dshm-like-btn-on', className),
        'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
        'aria-pressed': !!liked,
        title: liked ? t('likedBtn') : t('likeBtn'),
        onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
      }, h(IconHeart, { size, style: liked ? { fill: 'currentColor' } : undefined }));
    }

    function DislikeButton({ t, item, likes, useLikes, size = 15, className }) {
      const disliked = useLikes((st) => !!((st.dislikes || {})[likeKey(item)]));
      return h('button', {
        type: 'button',
        className: cx('dshm-like-btn', 'dshm-dislike-btn', disliked && 'dshm-dislike-btn-on', className),
        'aria-label': disliked ? t('undislikeBtn') : t('dislikeBtn'),
        'aria-pressed': !!disliked,
        title: disliked ? t('undislikedBtn') : t('dislikeBtn'),
        onClick: (e) => { e.stopPropagation(); likes.setDislike(item, !disliked); },
      }, h(IconThumbDown, { size, style: disliked ? { fill: 'currentColor' } : undefined }));
    }

    /* 十九期：行级动态状态——把四个状态源按喜欢条目 key 连起来，推出每行「入库」按钮此刻该长什么样：
     *   ingest.items（一键入库任务逐首核实）→ matching（客户端当场核实行）→ download.items（下载队列，条目带 key）。
     *   同一 key 多处出现时取最靠后的阶段（下载 > 当场核实 > 任务核实）。position = 在待下载里的位次（正在下载的那首算第 1 位）。
     * 返回 Map<key, { state, position?, progress?, stage?, note?, count? }>；state 取值见 TrackRow。 */
    function buildAddStates({ dl, ing, matching } = {}) {
      const map = new Map();
      const put = (key, st) => { if (!key) return; map.set(key, { ...(map.get(key) || {}), ...st }); };
      const dlRun = (dl && dl.runId) || null;
      for (const it of (Array.isArray(ing && ing.items) ? ing.items : [])) {
        if (!it || !it.key) continue;
        if (it.status === 'checking' || it.status === 'verifying') put(it.key, { state: 'checking' });
        /* 「已交给下载」只在那一批下载还在跑时算数：下载批次结束 / 被停止后，行态交还给下载结果或回到基本态 */
        else if (it.status === 'queued' && dlRun && it.runId === dlRun) put(it.key, { state: 'queued' });
        else if (it.status === 'error') put(it.key, { state: 'failed', note: it.note || null });
        else if (it.status === 'none' && (it.candidates || 0) > 0) put(it.key, { state: 'candidates', count: it.candidates || 0, note: null });
      }
      for (const r of (Array.isArray(matching) ? matching : [])) {
        if (!r || !r.key || r.status !== 'checking') continue;
        put(r.key, { state: 'checking' });
      }
      const items = Array.isArray(dl && dl.items) ? dl.items : [];
      const active = items.some((it) => it && it.status === 'downloading');
      let pendingSeen = 0;
      for (const it of items) {
        if (!it || !it.key) continue;
        if (it.status === 'pending') { pendingSeen += 1; put(it.key, { state: 'queued', position: pendingSeen + (active ? 1 : 0), note: null }); continue; }
        if (it.status === 'downloading') {
          put(it.key, { state: 'downloading', progress: Number.isFinite(it.progress) ? it.progress : null, stage: it.stage || 'downloading', note: it.note || null });
          continue;
        }
        if (it.status === 'cancelled') { map.delete(it.key); continue; } /* 用户停止的：行回到基本态，可以再点 */
        if (it.status === 'fail') { put(it.key, { state: 'failed', note: it.note || null }); continue; }
        if (it.status === 'mismatch') { put(it.key, { state: 'mismatch', note: it.note || null }); continue; }
        if (it.status === 'ok' || it.status === 'skip') put(it.key, { state: 'done', note: it.note || null });
      }
      return map;
    }

    /* 十九期：行尾「入库」的下载进度环（与图标同占 32px 槽位里的 16px；pct 为 null 时整体转圈） */
    function ProgressRing({ pct, size = 16 }) {
      const r = 6;
      const c = 2 * Math.PI * r;
      const p = Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : null;
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, className: p === null ? 'dshm-spin' : undefined, style: { display: 'block' } },
        h('circle', { cx: 8, cy: 8, r, fill: 'none', stroke: 'currentColor', strokeOpacity: 0.25, strokeWidth: 2 }),
        p === null ? null : h('circle', { cx: 8, cy: 8, r, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeDasharray: `${(c * p) / 100} ${c}`, transform: 'rotate(-90 8 8)' }));
    }

    /* 行的点击规则（与推荐页 SongRow 一致）：当前行 = 暂停 / 继续（onToggle 由父组件传入 player.toggle），
     * 其它行 = 从这首开始播。行尾 ▶ 对当前行常显并换成 ⏸ / ▶，这样不用 hover 整行也能一眼找到「正在播放的是哪首」。 */
    /* §3.17「在线歌单」：「我喜欢」页里按平台分组的一排歌单（只读）。哪个平台有这个能力、登没登录都按主机的声明出来；
     * 某个平台失败只坏它自己那一组（一句人话 + 重试），别的照常。点一张 → 整页换成这张歌单的曲目（OnlinePlaylistView）。 */
    function OnlinePlaylistsSection({ t, online, useOnline, onOpen }) {
      const providers = (useOnline((s) => s.providers)) || {};
      const on = Object.keys(providers).sort();
      if (!on.length) return null;
      return h('div', { className: 'dshm-onpl', role: 'region', 'aria-label': t('onlinePlTitle') },
        h('div', { className: 'dshm-onpl-head' }, h(IconQueue, { size: 13 }), h('span', null, t('onlinePlTitle'))),
        on.map((p) => {
          const st = providers[p] || {};
          const name = platformName(t, p);
          if (st.state === 'idle' || st.state === 'loading') {
            return h('div', { key: p, className: 'dshm-onpl-line' }, h('span', { className: 'dshm-onpl-src' }, name), t('onlinePlLoading'));
          }
          if (st.state === 'error') {
            return h('div', { key: p, className: 'dshm-onpl-line dshm-onpl-bad', role: 'alert' },
              h('span', { className: 'dshm-onpl-src' }, name),
              h('span', { className: 'dshm-ellipsis' }, fmt(t('onlinePlFail'), { platform: name }) + (st.error ? '：' + st.error : '')),
              h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.load(p) }, t('retry')));
          }
          const groups = Array.isArray(st.groups) ? st.groups : [];
          if (!groups.reduce((a, g) => a + (g.items ? g.items.length : 0), 0)) {
            return h('div', { key: p, className: 'dshm-onpl-line' }, h('span', { className: 'dshm-onpl-src' }, name), fmt(t('onlinePlNone'), { platform: name }));
          }
          return groups.map((g) => h('div', { key: p + ':' + g.kind, className: 'dshm-onpl-row' },
            h('span', { className: 'dshm-onpl-src' }, name, groups.length > 1 ? ' · ' + t(g.kind === 'collect' ? 'onlinePlCollect' : 'onlinePlOwn') : ''),
            h('div', { className: 'dshm-onpl-chips' },
              (g.items || []).map((pl) => h('button', {
                key: pl.id, type: 'button', className: 'dshm-onpl-chip', title: pl.name, 'aria-label': pl.name,
                onClick: () => onOpen(Object.assign({}, pl, { provider: p })),
              },
                pl.coverUrl ? h('img', { className: 'dshm-onpl-cover', src: imgUrl(pl.coverUrl), alt: '', loading: 'lazy' }) : h('span', { className: 'dshm-onpl-cover' }),
                h('span', { className: 'dshm-onpl-name dshm-ellipsis' }, pl.name),
                h('span', { className: 'dshm-onpl-count' }, fmt(t('onlinePlCount'), { n: pl.trackCount || 0 })))))));
        }));
    }
    /* §3.17 在线歌单详情：封面 + 名字 + 播放全部（正在播这张歌单 → 暂停 / 继续）；下面是曲目行，点一行从这行起播、
     * 取流直接播（不在曲库里、不入库、不进主机队列）。一页 100 首，滚到底再取下一页。 */
    function OnlinePlaylistView({ t, online, useOnline, player, usePlayer, likes, useLikes }) {
      const o = useOnline((s) => s.open);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      if (!o) return null;
      const list = online.tracksOf(o);
      const curIn = list.some((tr) => tr.id === currentId);
      const playFrom = (i) => player.playTracks(list, i, { source: { kind: 'online', provider: o.provider, id: o.id, title: o.name } });
      const sub = platformName(t, o.provider)
        + (o.kind === 'collect' ? ' · ' + t('onlinePlCollect') : '')
        + ' · ' + fmt(t('onlinePlCount'), { n: o.trackCount || o.tracks.length });
      return h('div', { className: 'dshm-onpl-view' },
        h('div', { className: 'dshm-onpl-view-head' },
          h(IconButton, { label: t('onlinePlBack'), title: t('onlinePlBack'), onClick: () => online.close() }, h(IconChevronLeft, { size: 16 })),
          o.coverUrl ? h('img', { className: 'dshm-onpl-view-cover', src: imgUrl(o.coverUrl), alt: '' }) : h('span', { className: 'dshm-onpl-view-cover' }),
          h('div', { className: 'dshm-onpl-view-meta' },
            h('h3', { className: 'dshm-onpl-view-title dshm-ellipsis' }, o.name || t('untitled')),
            h('p', { className: 'dshm-onpl-view-sub dshm-ellipsis' }, sub)),
          o.tracks.length
            ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
                onClick: () => (curIn ? player.toggle() : playFrom(0)) },
                h(curIn && playing ? IconPause : IconPlay, { size: 14 }), curIn ? (playing ? t('pause') : t('play')) : t('playAll'))
            : null),
        o.state === 'loading' ? h(SkeletonRows)
          : o.state === 'error'
            ? h(EmptyState, { icon: h(IconAlert, { size: 28 }), tone: 'error', title: t('onlinePlFailTracks'), body: o.error },
                h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.loadMore() }, t('retry')))
            : o.state === 'empty'
              ? h(EmptyState, { icon: h(IconQueue, { size: 28 }), title: t('onlinePlEmpty') })
              : h('div', { role: 'list' },
                  o.tracks.map((tr, i) => h(TrackRow, {
                    key: String(tr.platformId), track: list[i], index: i,
                    isCurrent: currentId === list[i].id, playing,
                    onPlay: () => playFrom(i), onToggle: player.toggle, likes, useLikes, t }))),
        o.busy ? h('div', { className: 'dshm-onpl-foot' }, t(o.tracks.length ? 'onlinePlLoadingMore' : 'onlinePlLoading'))
          : o.more ? h('div', { className: 'dshm-onpl-foot' },
              h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => online.loadMore() }, t('onlinePlLoadMore'))) : null);
    }

    function TrackRow({ track, index, isCurrent, playing, onPlay, onToggle, onReveal, onOpenArtist, likes, useLikes, t, muted, pending, onAdd, addSlot, add, onRemove, onPlayNext, queueCtl }) {
      const curCtl = isCurrent && onToggle && !pending;
      const playCur = () => { if (curCtl) onToggle(); else onPlay(track, index); };
      return h('div', {
        className: cx('dshm-row', isCurrent && 'dshm-row-current', muted && 'dshm-row-off'),
        role: 'listitem',
        onClick: playCur,
      },
        h(Cover, { track, size: 40 }),
        h('div', { className: 'dshm-row-info' },
          h('div', { className: 'dshm-row-title' },
            isCurrent ? h(EqBars, { playing }) : null,
            h('span', { className: 'dshm-ellipsis' }, track.title || t('untitled'))),
          h('div', { className: 'dshm-row-sub dshm-ellipsis' },
            onOpenArtist && track.artist
              ? h('button', {
                  type: 'button', className: 'dshm-row-sub-btn',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'),
                  onClick: (e) => { e.stopPropagation(); onOpenArtist(track.artist); },
                }, track.artist)
              : (track.artist || t('unknownArtist')),
            track.album ? ' · ' + track.album : '',
            /* 三十三期：歌单详情行带一句「为什么是它」（主机 sequence.js describeCandidate 生成，≤60 字） */
            track.reason ? h('span', { className: 'dshm-row-why', title: track.reason }, ' · ' + track.reason) : null,
            track.sources
              ? h('span', { className: 'dshm-src-chips' }, Object.keys(track.sources).map((p) => {
                const label = p === 'netease' ? t('srcNetease') : p === 'qq' ? t('srcQq') : p === 'qishui' ? t('srcQishui') : p;
                return h('span', { key: p, className: 'dshm-src-chip dshm-src-' + p, title: label }, label);
              }))
              : null)),
        h('span', { className: 'dshm-row-dur' }, formatTime(track.duration)),
        h('span', { className: 'dshm-row-tail' },
        likes ? h(LikeButton, { t, item: track, likes, useLikes }) : null,
        /* 二十五期：曲库行也常驻 👎，它取代了行尾的 🗑——曲库里一键删文件太容易误触；删文件挪到设置页
         * 「已取消喜欢的歌」名单里（主动点 + 二次确认）。👎 一首已 ♥ 的歌 = 同时取消 ♥（主机记进那份名单），
         * 所以曲库里"想删的歌"先 👎，再去名单里删。👎 的开态实底 + 实心图标，点了立刻看得见。 */
        likes ? h(DislikeButton, { t, item: track, likes, useLikes }) : null,
        /* 十三期：后台扫描结果决定样式——found → 实心圆图标钮；none → 虚线淡色（点了会再找一次）；未扫描 → 普通图标。
         * 只留图标、不带文字：三态都与行尾其它图标同占 32px，♥ / 👎 / 时长各列逐行垂直对齐；
         * 已在曲库的行由 addSlot 留一个同宽空位，入库完成后列也不跳动。
         * 十九期：点了之后同一枚按钮实时变化（add 由 LibraryView 按 key 连到 matching / ingest / download 推出）——
         *   核实中（转圈）→ 排队（角标显示位次）→ 下载中（进度环 + 百分比 / 搜索中 / 封装中）→ 已入库（✓，随后整行变为曲库行）
         *   或 失败 / 时长不符（红 / 黄，悬停看原因，点了重试）；进行中禁点，连点不会重复入库。 */
        onAdd && track.inLibrary === false
          ? (() => {
            const src = track.source && typeof track.source === 'object' ? track.source : null;
            const base = src
              ? (src.status === 'found' && src.hit ? 'ready' : (Array.isArray(src.candidates) && src.candidates.length ? 'candidates' : 'none'))
              : 'unknown';
            const live = add && add.state ? add : null;
            const st = live ? live.state : base;
            const candN = (src && Array.isArray(src.candidates) ? src.candidates.length : 0) || (live && live.count) || 0;
            const busy = st === 'checking' || st === 'queued' || st === 'downloading' || st === 'done';
            const label = st === 'checking' ? t('addChecking')
              : st === 'queued' ? fmt(t('addQueued'), { n: (live.position) || 1 })
                : st === 'downloading'
                  ? (live.stage === 'searching' ? t('addSearching')
                    : live.stage === 'muxing' ? t('addMuxing')
                      : fmt(t('addDownloading'), { pct: Number.isFinite(live.progress) ? live.progress : 0 }))
                  : st === 'failed' ? fmt(t('addFailed'), { note: live.note || t('downloadFail') })
                    : st === 'mismatch' ? t('addMismatch')
                      : st === 'done' ? t('addDone')
                        : st === 'candidates' ? fmt(t('addCandidates'), { n: candN })
                          : st === 'ready' ? t('addReady')
                            : st === 'none' ? t('addNone') : t('addMissing');
            const icon = st === 'checking' ? h(IconRefresh, { size: 14, className: 'dshm-spin' })
              : st === 'downloading' ? h(ProgressRing, { pct: live.progress })
                : st === 'done' ? h(IconCheck, { size: 14 })
                  : [
                    h(IconDownload, { key: 'dl', size: 14 }),
                    st === 'queued' && live.position ? h('span', { key: 'pos', className: 'dshm-row-add-pos', 'aria-hidden': true }, String(live.position)) : null,
                  ];
            return h(IconButton, {
              key: 'add', label, disabled: busy, 'aria-busy': busy || undefined,
              className: cx('dshm-row-add',
                (st === 'ready' || st === 'done') && 'dshm-row-add-ready',
                st === 'none' && 'dshm-row-add-none',
                st === 'candidates' && 'dshm-row-add-cands',
                busy && 'dshm-row-add-busy',
                st === 'failed' && 'dshm-row-add-fail',
                st === 'mismatch' && 'dshm-row-add-warn'),
              onClick: (e) => { e.stopPropagation(); onAdd(track); },
            }, icon);
          })()
          : (addSlot ? h('span', { key: 'add', className: 'dshm-row-add-slot', 'aria-hidden': true }) : null),
        /* §3.4：队列行悬停三颗（下一首播放 / 移到末尾 / 从队列移除），哪一颗不给就不出；
         * 别的列表里有可播地址的行给一颗「下一首播放」——插到正在放的那首后面 */
        queueCtl
          ? h('span', { className: 'dshm-row-actions dshm-row-queuectl', onClick: (e) => e.stopPropagation() },
              queueCtl.onNext ? h(IconButton, { key: 'next', label: t('queuePlayNext'), title: t('queuePlayNext'), onClick: (e) => { e.stopPropagation(); queueCtl.onNext(track, index); } }, h(IconPlayNext, { size: 15 })) : null,
              queueCtl.onEnd ? h(IconButton, { key: 'end', label: t('queueMoveEnd'), title: t('queueMoveEnd'), onClick: (e) => { e.stopPropagation(); queueCtl.onEnd(track, index); } }, h(IconMoveEnd, { size: 15 })) : null,
              queueCtl.onRemove ? h(IconButton, { key: 'rm', label: t('queueRemove'), title: t('queueRemove'), onClick: (e) => { e.stopPropagation(); queueCtl.onRemove(track, index); } }, h(IconClose, { size: 14 })) : null)
          : (onPlayNext && track.audioUrl
            ? h('span', { className: 'dshm-row-actions dshm-row-queuectl', onClick: (e) => e.stopPropagation() },
                h(IconButton, { label: t('queuePlayNext'), title: t('queuePlayNext'), onClick: (e) => { e.stopPropagation(); onPlayNext(track); } }, h(IconPlayNext, { size: 15 })))
            : null),
        onReveal ? h('span', { className: 'dshm-row-actions', onClick: (e) => e.stopPropagation() },
          h(IconButton, { label: t('revealTrack'), onClick: (e) => { e.stopPropagation(); onReveal(track); } }, h(IconFolder, { size: 15 }))) : null,
        /* 三十四期：歌单详情行（未封卷）的「从歌单移除」——和「定位文件」一样悬停才显，不占常驻宽度 */
        onRemove ? h('span', { className: 'dshm-row-actions', onClick: (e) => e.stopPropagation() },
          h(IconButton, { label: t('playlistRemoveTrack'), title: t('playlistRemoveTrack'), onClick: (e) => { e.stopPropagation(); onRemove(track); } }, h(IconClose, { size: 14 }))) : null,
        h('button', {
          type: 'button', className: cx('dshm-row-play', pending && 'dshm-playround-busy', curCtl && 'dshm-row-play-cur'),
          'aria-label': (curCtl ? (playing ? t('pause') : t('resume')) : t('playTrack')) + ': ' + (track.title || t('untitled')),
          title: curCtl ? (playing ? t('pause') : t('resume')) : t('playTrack'),
          onClick: (e) => { e.stopPropagation(); playCur(); },
        },
          pending ? h('span', { className: 'dshm-spin' })
            : curCtl ? (playing ? h(IconPause, { size: 15 }) : h(IconPlay, { size: 15 }))
              : h(IconPlay, { size: 15 }))),
      );
    }

    /* ================================================================
     * 9. Library view — search, grouping, play-all / shuffle
     * ================================================================ */
    /* 9a. ListBar — 曲库工具栏与「我喜欢」页头共用的那一条：
     *   [身份 leading] [搜索（占满中间，幽灵样式）] [工具 tools] [计数 count] [前置 before] [模式] [同步中…]
     *   主动作簇永远贴右缘；不折行，窄屏搜索收缩到 72px。三十五期②：工具条不再有播放键——四个 tab 的整表播放入口都在各自的页头横幅（歌曲 / 专辑 / 歌单 / 我喜欢），
     *   单首播放在封面正中的键；以前歌曲 tab 右端那枚「播放全部」其实是随机起播（player.playAll），和横幅的「随机播放」是同一件事。
     *   两页只差插槽：喜欢页给 leading（返回 + 标题 + 首数）与 before（入库 N 首）；曲库页给 tools（分组下拉）。
     *   上一首 / 下一首不在这里：迷你条常驻已有走带，列表头再放一组只是重复（Apple Music / Spotify 的列表头也都不放）。 */
    function ListBar({ t, query, setQuery, searchRef, leading, tools, count, before, mode, player, syncRunning, onSyncClick, listMode, onToggleListMode, now }) {
      return h('div', { className: 'dshm-listbar' },
        leading || null,
        h('label', { className: 'dshm-search' },
          h(IconSearch, { size: 15 }),
          h('input', {
            type: 'search', value: query, placeholder: t('searchPlaceholder'), ref: searchRef,
            'aria-label': t('searchPlaceholder'),
            onChange: (e) => setQuery(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } },
          })),
        /* 三十二期：曲目单 / 封面墙形态切换（曲库页与「我喜欢」页都有；记住上次的选择） */
        listMode ? h('button', {
          type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-listmode',
          title: t(listMode === 'wall' ? 'listModeList' : 'listModeWall') + ' · ' + t('listModeToggle'),
          'aria-label': t(listMode === 'wall' ? 'listModeList' : 'listModeWall'),
          onClick: () => onToggleListMode(listMode === 'wall' ? 'list' : 'wall'),
        }, h(listMode === 'wall' ? IconList : IconGrid, { size: 15 })) : null,
        tools || null,
        /* 搜索时右侧给「匹配 X / 总数」；「我喜欢」页不搜索时页头已有「N 首」，不再重复 */
        count ? h('span', { className: 'dshm-count dshm-listbar-count' }, count) : null,
        before || null,
        h('button', {
          type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-mode-cycle',
          'aria-label': mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
          onClick: () => player.cycleMode(),
        }, h(mode.icon, { size: 15 })),
        /* Spotify 同步 / 喜欢列表导入都收在「设置」里；同步进行中给一枚回到设置页的状态钮 */
        syncRunning
          ? h('button', {
              type: 'button', className: 'dshm-chipbtn', title: t('settingsHint'), 'aria-label': t('syncing'),
              onClick: onSyncClick,
            }, h(IconRefresh, { size: 13, className: 'dshm-spin' }), t('syncing'))
          : null,
        /* 三十三期⑤：右端「正在播放」入口（曲库各子页共用这一个工具条；没有在播时为 null） */
        now || null);
    }
    /* 9b. LibraryView：曲库（含首页「我喜欢」卡片架 + 工具栏 + 列表）与「我喜欢」子页（页头 + 列表） */
    /* ================================================================
     * 9c. 三十三期：歌单——曲库内智能歌单（主机 playlists.js 选歌 + sequence.js 编排），这里只做表单、列表与播放
     * ================================================================ */
    /* 生成表单的选项与主机 normalizeParams 的取值范围对齐（时长 10-240 / 探索 0-0.6 / 每歌手 1-10） */
    /* 三十三期⑥：历史服务没就绪时的空事件表（稳定引用，useMemo 依赖不乱跳） */
    const NO_EVENTS = [];
    const PLAYLIST_DURATIONS = [30, 60, 90, 120];
    const PLAYLIST_LANGS = [['', 'playlistGenLangAny'], ['华语', 'playlistLangZh'], ['日语', 'playlistLangJa'], ['韩语', 'playlistLangKo'], ['欧美', 'playlistLangEn']];
    const PLAYLIST_EXPLORE = [[0, '0%'], [0.25, '25%'], [0.5, '50%']];
    const PLAYLIST_PER_ARTIST = [2, 3, 5];

    /* 生成弹窗：一句话 + 四组胶囊；Enter = 生成；Escape / 点遮罩 = 关闭（生成中不许关，避免结果回来时弹窗已没了） */
    function PlaylistGenDialog({ t, playlists, usePlaylists, onClose, onDone }) {
      const generating = usePlaylists((s) => s.generating);
      const [query, setQuery] = useState('');
      const [durationMin, setDurationMin] = useState(60);
      const [language, setLanguage] = useState('');
      const [exploreRatio, setExploreRatio] = useState(0.25);
      const [maxPerArtist, setMaxPerArtist] = useState(3);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const chip = (on, label, onClick) => h('button', {
        type: 'button', className: cx('dshm-chipbtn', on && 'dshm-chipbtn-on'), 'aria-pressed': on, disabled: generating, onClick,
      }, label);
      const field = (label, ...chips) => h('div', { className: 'dshm-plgen-field' },
        h('span', { className: 'dshm-plgen-label' }, label),
        h('div', { className: 'dshm-plgen-chips', role: 'group', 'aria-label': label }, ...chips));
      const go = async () => {
        if (generating) return;
        setErr('');
        try {
          const p = await playlists.generate({ query: query.trim(), durationMin, language, exploreRatio, maxPerArtist });
          onDone(p);
        } catch (e) {
          setErr((e && e.message) || String(e));
        }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !generating) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-plgen', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistGenTitle') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconSparkles, { size: 14 }), ' ', t('playlistGenTitle')),
            h(IconButton, { label: t('closeNotice'), disabled: generating, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plgen-query' }, t('playlistGenQuery')),
            h('input', {
              id: 'dshm-plgen-query', ref: inputRef, className: 'dshm-lyricsfix-input', value: query,
              placeholder: t('playlistGenQueryPh'), maxLength: 200, disabled: generating,
              onChange: (e) => setQuery(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } },
            }),
            h('p', { className: 'dshm-whint' }, t('playlistGenHint')),
            field(t('playlistGenDuration'), ...PLAYLIST_DURATIONS.map((m) => chip(durationMin === m, fmt(t('playlistGenMinutes'), { n: m }), () => setDurationMin(m)))),
            field(t('playlistGenLang'), ...PLAYLIST_LANGS.map(([v, key]) => chip(language === v, t(key), () => setLanguage(v)))),
            field(t('playlistGenExplore'), ...PLAYLIST_EXPLORE.map(([v, label]) => chip(exploreRatio === v, label, () => setExploreRatio(v)))),
            h('p', { className: 'dshm-whint dshm-plgen-hint' }, t('playlistGenExploreHint')),
            field(t('playlistGenPerArtist'), ...PLAYLIST_PER_ARTIST.map((n) => chip(maxPerArtist === n, String(n), () => setMaxPerArtist(n)))),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', disabled: generating, onClick: onClose }, t('cancelBtn')),
            h('button', {
              type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: generating,
              'aria-busy': generating || undefined, onClick: go,
            }, h(IconSparkles, { size: 14, className: generating ? 'dshm-spin' : undefined }),
            generating ? t('playlistGenBusy') : t('playlistGenGo'))))));
    }


    /* 三十四期：手动建单——先起名字建一张空单，建好直接进详情（空态里有「添加歌曲」）。
     * 名字必填（≤60 字），简介可选（≤200 字）；Enter = 创建。 */
    function PlaylistNewDialog({ t, playlists, onClose, onDone }) {
      const [title, setTitle] = useState('');
      const [desc, setDesc] = useState('');
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const go = async () => {
        if (busy) return;
        const name = title.trim();
        if (!name) { setErr(t('playlistNamePh')); return; }
        setErr('');
        setBusy(true);
        try { onDone(await playlists.create(name, desc.trim())); }
        catch (e) { setErr((e && e.message) || String(e)); setBusy(false); }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-plgen', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistNew') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconPlus, { size: 14 }), ' ', t('playlistNew')),
            h(IconButton, { label: t('closeNotice'), disabled: busy, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plnew-title' }, t('playlistNameLabel')),
            h('input', {
              id: 'dshm-plnew-title', ref: inputRef, className: 'dshm-lyricsfix-input', value: title,
              placeholder: t('playlistNamePh'), maxLength: 60, disabled: busy, autoComplete: 'off',
              onChange: (e) => setTitle(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } },
            }),
            h('label', { className: 'dshm-plgen-label', htmlFor: 'dshm-plnew-desc' }, t('playlistDescLabel')),
            h('textarea', {
              id: 'dshm-plnew-desc', className: 'dshm-textarea', value: desc, rows: 3, maxLength: 200, disabled: busy,
              onChange: (e) => setDesc(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); go(); } },
            }),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions' },
            h('button', { type: 'button', className: 'dshm-wbtn', disabled: busy, onClick: onClose }, t('cancelBtn')),
            h('button', {
              type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy || !title.trim(),
              'aria-busy': busy || undefined, onClick: go,
            }, h(IconPlus, { size: 14, className: busy ? 'dshm-spin' : undefined }), t('playlistCreate'))))));
    }

    /* 三十四期：往歌单里加歌——曲库曲目按歌名/歌手搜，多选，底部「添加 N 首」。
     * 已在歌单里的行置灰并标「已在这张歌单里」；封卷的歌单不给入口（详情页不显示「添加歌曲」）。 */
    function PlaylistAddDialog({ t, tracks, playlist, playlists, onClose, onDone }) {
      const [query, setQuery] = useState('');
      const [picked, setPicked] = useState(() => new Set());
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const inputRef = useRef(null);
      const existing = useMemo(() => new Set(((playlist && playlist.items) || []).map((it) => it.trackId).filter(Boolean)), [playlist]);
      const q = query.trim().toLowerCase();
      const shown = useMemo(() => {
        const all = (tracks || []).filter((tr) => tr && tr.id);
        if (!q) return all;
        return all.filter((tr) => (tr.title || '').toLowerCase().includes(q) || (tr.artist || '').toLowerCase().includes(q));
      }, [tracks, q]);
      useEffect(() => {
        if (inputRef.current && inputRef.current.focus) inputRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [onClose]);
      const toggle = (id) => {
        if (existing.has(id) || busy) return;
        setPicked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
      };
      const go = async () => {
        if (busy || !picked.size) return;
        setErr('');
        setBusy(true);
        try { onDone(await playlists.addTracks(playlist.id, [...picked])); }
        catch (e) { setErr((e && e.message) || String(e)); setBusy(false); }
      };
      return portalToBody(h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget && !busy) onClose(); },
      },
        h('div', { className: 'dshm-modal dshm-pladd', role: 'dialog', 'aria-modal': true, 'aria-label': t('playlistAddSongs') },
          h('div', { className: 'dshm-plgen-head' },
            h('h3', { className: 'dshm-modal-title' }, h(IconPlus, { size: 14 }), ' ', fmt(t('playlistAddTitle'), { title: (playlist && playlist.title) || '' })),
            h(IconButton, { label: t('closeNotice'), disabled: busy, onClick: onClose }, h(IconClose, { size: 14 }))),
          h('div', { className: 'dshm-modal-body' },
            h('label', { className: 'dshm-search' },
              h(IconSearch, { size: 15 }),
              h('input', {
                type: 'search', ref: inputRef, value: query, placeholder: t('playlistAddSearchPh'), 'aria-label': t('playlistAddSearchPh'),
                onChange: (e) => setQuery(e.target.value),
              })),
            h('div', { className: 'dshm-pladd-list', role: 'group', 'aria-label': t('playlistAddSongs') },
              shown.length
                ? shown.map((tr) => {
                    const inPl = existing.has(tr.id);
                    return h('button', {
                      key: tr.id, type: 'button', className: 'dshm-pladd-row', role: 'checkbox',
                      'aria-checked': picked.has(tr.id), disabled: inPl || busy, onClick: () => toggle(tr.id),
                    },
                      h(Cover, { track: tr, size: 32 }),
                      h('span', { className: 'dshm-pladd-info' },
                        h('span', { className: 'dshm-pladd-title dshm-ellipsis' }, tr.title || t('untitled')),
                        h('span', { className: 'dshm-pladd-sub dshm-ellipsis' }, tr.artist || t('unknownArtist'))),
                      inPl ? h('span', { className: 'dshm-pladd-in' }, t('playlistInPlaylist')) : null,
                      h('span', { className: 'dshm-pladd-dur' }, formatTime(tr.duration)),
                      h('span', { className: 'dshm-pladd-check', 'aria-hidden': true }, h(IconCheck, { size: 12 })));
                  })
                : h('div', { className: 'dshm-pladd-none' }, t('playlistAddNone'))),
            err ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), err) : null),
          h('div', { className: 'dshm-modal-actions dshm-pladd-foot' },
            h('span', { className: 'dshm-pladd-count' }, fmt(t('playlistAddSelected'), { n: picked.size })),
            h('span', { style: { display: 'flex', gap: '8px' } },
              h('button', { type: 'button', className: 'dshm-wbtn', disabled: busy, onClick: onClose }, t('cancelBtn')),
              h('button', {
                type: 'button', className: 'dshm-wbtn dshm-wbtn-primary', disabled: busy || !picked.size,
                'aria-busy': busy || undefined, onClick: go,
              }, busy ? h(IconRefresh, { size: 14, className: 'dshm-spin' }) : null, fmt(t('playlistAddGo'), { n: picked.size })))))));
    }

    /* 歌单卡：左侧文字（标题 / 来源 · 首数 · 时长 / 描述），右侧 播放全部 + 删除；点文字进详情。
     * 三十三期：这张歌单在播 → 封面挂品牌色环 + 均衡器、播放键变「暂停」，暂停着变「继续」（点一下接着放） */
    function PlaylistCard({ t, p, curIn, playing, onToggle, onOpen, onPlay, onDelete }) {
      const mins = p.durationMs ? Math.round(p.durationMs / 60000) : 0;
      const playLabel = curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll');
      return h('div', { className: cx('dshm-plcard', curIn && 'dshm-plcard-on'), role: 'listitem', 'aria-current': curIn ? 'true' : undefined },
        h('button', { type: 'button', className: 'dshm-plcard-main', onClick: onOpen, title: p.desc || p.title },
          h('span', { className: 'dshm-plcard-cover', 'aria-hidden': true },
            p.coverUrl ? h(Thumb, { src: p.coverUrl, size: 88, glyph: IconQueue, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }) : h(IconQueue, { size: 20 }),
            curIn && playing ? h('span', { className: 'dshm-plcard-eq' }, h(EqBars, { playing: true })) : null),
          h('span', { className: 'dshm-plcard-text' },
            h('span', { className: 'dshm-plcard-title dshm-ellipsis' }, p.title),
            h('span', { className: 'dshm-plcard-meta' },
              curIn ? h('span', { className: 'dshm-plcard-now' }, playing ? t('nowPlaying') : t('paused')) : null,
              curIn ? ' · ' : null,
              p.source === 'manual' ? t('playlistSourceManual') : p.source === 'story' ? t('playlistSourceStory') : t('playlistSourceGenerate'),
              ' · ', fmt(t('playlistGenSongs'), { n: p.count || 0 }),
              mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : ''),
            p.desc ? h('span', { className: 'dshm-plcard-desc dshm-ellipsis' }, p.desc) : null)),
        h('div', { className: 'dshm-plcard-acts' },
          curIn
            ? h(IconButton, { label: playLabel, title: playLabel, className: 'dshm-plcard-toggle', onClick: onToggle }, h(playing ? IconPause : IconPlay, { size: 15 }))
            : h(IconButton, { label: playLabel, title: playLabel, onClick: onPlay }, h(IconPlay, { size: 15 })),
          h(IconButton, { label: t('playlistDelete'), title: t('playlistDelete'), onClick: onDelete }, h(IconTrash, { size: 15 }))));
    }

    /* 歌单 tile（封面墙形态）：与歌曲 tile 同一套外形（方形封面 / 播放键 / 在播品牌色环 + 均衡器）。
     * 三十三期③：歌单是「容器」，点封面或文字 = 进详情（用户反馈：点了歌单进不了列表）；
     * 封面正中那枚键才是 播放全部 / 暂停 / 继续（常显，不靠 hover——触屏也能点） */
    function PlaylistTile({ t, p, isCurrent, playing, onPlay, onToggle, onOpen }) {
      const mins = p.durationMs ? Math.round(p.durationMs / 60000) : 0;
      const sub = fmt(t('playlistGenSongs'), { n: p.count || 0 }) + (mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : '');
      const playLabel = isCurrent ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll');
      const openLabel = t('playlistOpen') + ' · ' + p.title;
      const open = (e) => { flashRow(e); onOpen(); };
      const handlePlay = (e) => { e.stopPropagation(); if (isCurrent && onToggle) onToggle(); else onPlay(); };
      return h('div', {
        className: cx('dshm-song', 'dshm-pltile', isCurrent && 'dshm-song-current'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        h('div', {
          className: 'dshm-song-cover', role: 'button', tabIndex: 0, 'data-on': isCurrent && playing ? 'true' : undefined,
          'aria-label': openLabel, title: openLabel + ' · ' + sub,
          onClick: open, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
        },
          p.coverUrl
            ? h(Thumb, { src: p.coverUrl, size: 120, glyph: IconQueue, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } })
            : h('span', { className: 'dshm-pltile-cover', 'aria-hidden': true }, h(IconQueue, { size: 28 })),
          h('button', { type: 'button', className: 'dshm-song-ico dshm-pltile-play', 'aria-label': playLabel, title: playLabel, onClick: handlePlay },
            h(isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
          isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
        h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': p.title, onClick: open },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, p.title),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, sub)));
    }

    /* 三十五期：专辑墙 tile——与歌单 tile 同一形态（三十三期③）：专辑是「容器」，点封面或文字 = 进专辑页；
     * 封面正中那枚键才是 播放专辑 / 暂停 / 继续（常显，不靠 hover——触屏也能点）。
     * 在播判据 = 队列来源（player.source.kind === 'album' && key 相同），与歌单 tile 一致：从别处播到这张专辑里的歌，键不会误显示成暂停。 */
    function AlbumTile({ t, a, label, sub, isCurrent, playing, onPlay, onToggle, onOpen }) {
      const playLabel = isCurrent ? (playing ? t('pause') : t('resume')) : t('playAlbum');
      const openLabel = t('albumOpen') + ' · ' + label;
      const open = (e) => { flashRow(e); onOpen(); };
      const handlePlay = (e) => { e.stopPropagation(); if (isCurrent && onToggle) onToggle(); else onPlay(); };
      return h('div', {
        className: cx('dshm-song', 'dshm-pltile', 'dshm-albtile', isCurrent && 'dshm-song-current'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        h('div', {
          className: 'dshm-song-cover', role: 'button', tabIndex: 0, 'data-on': isCurrent && playing ? 'true' : undefined,
          'aria-label': openLabel, title: openLabel + ' · ' + sub,
          onClick: open, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } },
        },
          h(Thumb, { src: a.coverUrl, size: 120, glyph: h(IconDisc, { size: 28 }), style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }),
          h('button', { type: 'button', className: 'dshm-song-ico dshm-pltile-play', 'aria-label': playLabel, title: playLabel, onClick: handlePlay },
            h(isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
          isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
        h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': label, onClick: open },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, label),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, sub)));
    }

    /* 歌单区：列表 ⇄ 详情；详情里的行 = 曲库行（trackId 回查曲库拿 audioUrl，文件没了的行置灰）+ 每行一句「为什么是它」
     * 播放用 playTracks(…, { shuffle:false })：歌单的价值就在编排顺序，不跟随随机模式 */
    function PlaylistsSection({ t, playlists, usePlaylists, player, usePlayer, tracks, likes, useLikes, openArtistPage, genWish, onGenWishDone, listMode, openWish, onOpenWishDone, onOpenIdChange }) {
      const status = usePlaylists((s) => s.status);
      const list = usePlaylists((s) => s.playlists);
      const loadError = usePlaylists((s) => s.error);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      /* 三十三期③：卡 / tile 的「在播」看队列来源（player.source），不看成员资格——两张智能歌单常有很多共同的歌，
         按「当前曲 ∈ 歌单」判会把两张同时标成在播。行高亮（isCurrent = currentId === r.id）仍是成员资格。 */
      const playSource = usePlayer((s) => (s.source && s.source.kind === 'playlist' ? s.source : null));
      const playingP = playSource ? (list.find((p) => p.id === playSource.id) || null) : null; // 在播的那张（若还在列表里）
      const playingPos = playingP && Array.isArray(playingP.trackIds) ? playingP.trackIds.indexOf(currentId) + 1 : 0; // 第几首（0 = 当前曲不在这张歌单里）
      const [open, setOpen] = useState(null); // { id, data }
      const [detailError, setDetailError] = useState('');
      const [rowError, setRowError] = useState('');
      const [gen, setGen] = useState(false);
      const [creating, setCreating] = useState(false); // 三十四期：手动建单弹窗
      const [adding, setAdding] = useState(false); // 三十四期：往当前歌单加歌的弹窗
      const [editing, setEditing] = useState(false);
      const [draft, setDraft] = useState('');
      const [saveError, setSaveError] = useState('');
      const [askConfirm, confirmDialog] = useConfirm(t);
      useEffect(() => { playlists.load(); }, [playlists]);
      /* 外部入口（唱片主题页脚「AI 歌单」）：进来就把生成弹窗打开，用完即清 */
      useEffect(() => {
        if (!genWish) return;
        setGen(true);
        if (onGenWishDone) onGenWishDone();
      }, [genWish]);
      /* 三十六期：详情开 / 合都告诉曲库一层（导航层据此记住「正在看这张歌单」，Esc / 返回时能回到这一层） */
      useEffect(() => {
        if (onOpenIdChange) onOpenIdChange(open ? open.id : null);
      }, [open && open.id]);
      /* 三十六期：Esc 分层——全局快捷键在歌单详情上先退这一层（事件由 MusicPanel 的 Esc 处理派发，按 ui.libLoc 判断） */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onClosePlaylist = () => { setOpen(null); setRowError(''); setSaveError(''); setAdding(false); };
        window.addEventListener('dshm:close-playlist', onClosePlaylist);
        return () => window.removeEventListener('dshm:close-playlist', onClosePlaylist);
      }, []);
      const byId = useMemo(() => {
        const m = new Map();
        for (const tr of tracks) if (tr.id) m.set(tr.id, tr);
        return m;
      }, [tracks]);
      const rowsOf = useCallback((data) => ((data && Array.isArray(data.items)) ? data.items : []).map((it, i) => {
        const tr = it.trackId ? byId.get(it.trackId) : null;
        return {
          id: it.trackId || ('pl::' + i), title: it.title || '', artist: it.artist || '', album: it.album || '',
          duration: it.durationMs ? Math.round(it.durationMs / 1000) : (tr ? tr.duration : 0),
          audioUrl: tr ? tr.audioUrl : null, coverUrl: tr ? tr.coverUrl : null,
          muted: !tr || !tr.audioUrl,
          reason: it.reason || '', affinity: it.affinity || null, position: i,
        };
      }), [byId]);
      /* 播放时给队列打上 source:{kind:'playlist'}：卡片 / 首页页头据此知道「这张歌单在播」 */
      const start = (rows, row, meta) => {
        const playable = rows.filter((r) => r.audioUrl);
        if (!playable.length) { setRowError(t('playlistNonePlayable')); return; }
        const idx = row && row.audioUrl ? playable.indexOf(row) : 0;
        const first = playable[idx];
        player.playTracks(playable, idx, { shuffle: false, source: { kind: 'playlist', id: meta ? meta.id : null, title: meta ? meta.title : (first ? first.title : '') } });
      };
      const openDetail = async (id) => {
        setDetailError('');
        setEditing(false);
        try {
          const data = await playlists.get(id);
          setOpen({ id, data });
        } catch (e) {
          setDetailError((e && e.message) || String(e));
        }
      };
      const playPlaylist = async (id) => {
        try { const d = await playlists.get(id); start(rowsOf(d), null, d); }
        catch (e) { setRowError((e && e.message) || String(e)); }
      };
      const remove = async (p) => {
        const ok = await askConfirm({ title: t('playlistDelete'), body: fmt(t('playlistDeleteConfirm'), { title: p.title }), confirmLabel: t('deleteTrack'), danger: true });
        if (!ok) return;
        try {
          await playlists.remove(p.id);
          if (open && open.id === p.id) setOpen(null);
        } catch (e) {
          setRowError((e && e.message) || String(e));
        }
      };
      const saveRename = async () => {
        const title = draft.trim();
        if (!title) { setEditing(false); return; }
        try {
          const p = await playlists.rename(open.id, title);
          setOpen({ id: p.id, data: { ...open.data, ...p } });
          setEditing(false);
        } catch (e) {
          setSaveError((e && e.message) || String(e));
        }
      };
      /* 三十四期：详情行「从歌单移除」——主机返回更新后的歌单，就地刷新（不重拉详情、不丢滚动位置） */
      const removeRow = async (r) => {
        setRowError('');
        try {
          const p = await playlists.removeTrack(open.id, r.id);
          setOpen({ id: p.id, data: p });
        } catch (e) {
          setRowError((e && e.message) || String(e));
        }
      };
      const rows = useMemo(() => rowsOf(open && open.data), [open, rowsOf]);
      /* 外部入口（首页页头「正在播放 · 歌单名」/ 返回曲库时恢复打开的详情）：进来就展开那张歌单，用完即清。
       * 放在 openDetail 之后：它引用 openDetail，而冒烟里的 useEffect 是同步执行的 */
      useEffect(() => {
        if (!openWish) return;
        openDetail(openWish);
        if (onOpenWishDone) onOpenWishDone();
      }, [openWish]);
      /* 三十四期：手动建单 / 往歌单加歌两个弹窗——列表视图和详情视图都要挂着（加歌的入口在详情页页头） */
      const dialogs = [
        creating ? h(PlaylistNewDialog, {
          t, playlists, onClose: () => setCreating(false),
          onDone: (p) => { setCreating(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
        adding && open && open.data ? h(PlaylistAddDialog, {
          t, tracks, playlist: open.data, playlists, onClose: () => setAdding(false),
          onDone: (p) => { setAdding(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
      ];

      if (open && open.data) {
        const d = open.data;
        const playable = rows.filter((r) => r.audioUrl);
        const curIn = !!(playSource && playSource.id === d.id); // 「正在播放 / 继续 / 播放全部」也按来源：只有正在播这张歌单时才是暂停 / 继续
        const mins = d.durationMs ? Math.round(d.durationMs / 60000) : 0;
        const coverStyle = { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' };
        const close = () => { setOpen(null); setRowError(''); setSaveError(''); setAdding(false); };
        /* 三十四期：未封卷的歌单可以往里加歌；行尾「从歌单移除」只给有 trackId 的行（原声歌单里没入库的条目没有可移的 id） */
        const canEdit = !d.frozen;
        const addSongsBtn = h('button', {
          type: 'button', className: 'dshm-chipbtn', title: t('playlistAddSongs'), 'aria-label': t('playlistAddSongs'),
          onClick: () => setAdding(true),
        }, h(IconPlus, { size: 13 }), t('playlistAddSongs'));
        /* 三十三期④：详情和专辑页同一套——工具条不动，内容区就地换成「‹ 返回 · 封面 / 来源 · N 首 · 分钟 / 标题 / 简介 · 播放全部 · 改名 · 删除 · 歌曲」，
         * 不再是换了页头的另一页。歌曲跟随形态键：曲目单 = 带「为什么选这首」的行，封面墙 = tile。 */
        const tracksNode = rows.length
          ? (listMode === 'wall'
            ? h('div', { className: 'dshm-wall', role: 'list' },
                rows.map((r) => h(SongTile, {
                  key: r.id, t, item: r, likes, useLikes, noActs: true,
                  off: !!r.muted, offTitle: t('playlistNonePlayable'),
                  isCurrent: currentId === r.id, playing,
                  onPlay: () => start(rows, r, d), onToggle: player.toggle, onOpenArtist: openArtistPage,
                })))
            : h('div', { role: 'list' },
                rows.map((r, i) => h(TrackRow, {
                  key: r.id, track: r, index: i, t, isCurrent: currentId === r.id, playing, muted: r.muted,
                  onPlay: (tr) => start(rows, tr, d), onToggle: player.toggle, onOpenArtist: openArtistPage, likes, useLikes,
                  /* §3.4：整表都能直接播才给「下一首播放」——每行都多一格，行尾各列才对得齐 */
                  onPlayNext: rows.every((r) => !!r.audioUrl) ? (tr) => player.playNext(tr) : null,
                  onRemove: canEdit && !String(r.id).startsWith('pl::') ? removeRow : undefined,
                }))))
          : h(EmptyState, {
              icon: h(IconQueue, { size: 28 }), title: t('playlistEmptyTitle'),
              body: d.source === 'manual' && canEdit ? t('playlistEmptyManualBody') : t('playlistEmptyBody'),
            },
            h('div', { className: 'dshm-state-actions' },
              canEdit ? addSongsBtn : null,
              h('button', { type: 'button', className: 'dshm-chipbtn', onClick: close }, t('playlistBack'))));
        return h(React.Fragment, null,
          rowError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, rowError) : null,
          h('div', { className: 'dshm-list dshm-list-albums dshm-plpage' },
            h('div', { className: 'dshm-albpage' },
              h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-alb-back', title: t('playlistBack'), 'aria-label': t('playlistBack'),
                onClick: close,
              }, h(IconChevronLeft, { size: 14 }), t('playlistBack')),
              h('div', { className: 'dshm-alb-hero' },
                /* 三十五期：大封面 = 播放键（页里唯一的播放入口，中心键常显）：队列来自这张歌单 → 暂停 / 继续；否则 播放全部（可播行 ≥ 1 才可用） */
                h('button', {
                  type: 'button', className: cx('dshm-alb-cover dshm-alb-cover-lg dshm-plpage-cover dshm-alb-hero-play', curIn && 'dshm-song-current'),
                  'data-on': curIn && playing ? 'true' : undefined,
                  'aria-label': curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll'),
                  title: (curIn ? (playing ? t('pause') : t('resume')) : t('playlistPlayAll')) + ' · ' + (d.title || t('untitled')),
                  disabled: !curIn && playable.length === 0,
                  onClick: () => { if (curIn) player.toggle(); else start(rows, null, d); },
                },
                  d.coverUrl
                    ? h(Thumb, { src: d.coverUrl, size: 120, glyph: h(IconQueue, { size: 36 }), style: coverStyle })
                    : h(IconQueue, { size: 36 }),
                  h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(curIn && playing ? IconPause : IconPlay, { size: 22 })),
                  curIn && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
                h('div', { className: 'dshm-alb-text' },
                  h('span', { className: 'dshm-alb-kicker' },
                    d.source === 'manual' ? t('playlistSourceManual') : d.source === 'story' ? t('playlistSourceStory') : t('playlistSourceGenerate'),
                    ' · ', fmt(t('playlistGenSongs'), { n: rows.length }),
                    mins ? ' · ' + fmt(t('playlistGenMinutes'), { n: mins }) : '',
                    d.frozen ? ' · ' + t('playlistFrozen') : ''),
                  editing
                    ? h('div', { className: 'dshm-pldetail-edit' },
                      h('input', {
                        className: 'dshm-lyricsfix-input', value: draft, maxLength: 60, 'aria-label': t('playlistRename'),
                        onChange: (e) => setDraft(e.target.value),
                        onKeyDown: (e) => {
                          if (e.key === 'Enter') { e.preventDefault(); saveRename(); }
                          if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); }
                        },
                      }),
                      h(IconButton, { label: t('lyricsFixSave'), onClick: saveRename }, h(IconCheck, { size: 15 })),
                      h(IconButton, { label: t('cancelBtn'), onClick: () => setEditing(false) }, h(IconClose, { size: 15 })))
                    : h('h2', { className: 'dshm-alb-name dshm-ellipsis', title: d.title }, d.title),
                  d.desc && !editing ? h('span', { className: 'dshm-alb-sub dshm-plpage-desc' }, d.desc) : null,
                  saveError ? h('div', { className: 'dshm-errorline', role: 'alert' }, saveError) : null,
                  /* 播放 / 暂停 / 继续 / 播放全部 都在封面上；这里只剩次级动作：加歌 · 改名 · 删除 */
                  !editing
                    ? h('div', { className: 'dshm-alb-acts' },
                      canEdit ? addSongsBtn : null,
                      !d.frozen
                        ? h('button', {
                          type: 'button', className: 'dshm-chipbtn', title: t('playlistRename'),
                          onClick: () => { setDraft(d.title || ''); setSaveError(''); setEditing(true); },
                        }, h(IconEdit, { size: 13 }), t('playlistRename'))
                      : null,
                    h('button', { type: 'button', className: 'dshm-chipbtn', title: t('playlistDelete'), onClick: () => remove(d) }, h(IconTrash, { size: 13 }), t('playlistDelete')))
                    : null),
              playable.length < rows.length
                ? h('p', { className: 'dshm-whint dshm-pldetail-hint' }, fmt(t('playlistMissingHint'), { n: rows.length - playable.length }))
                : null),
              tracksNode)),
          ...dialogs,
          confirmDialog);
      }

      /* 三十三期⑦：歌单 tab 横幅——四宫格 = 前 4 张有封面的歌单。
       * 三十六期：横幅右端的两枚键（主键「生成歌单」/ 幽灵键「随机播放一张歌单」）退场——封面即播放键（随机播放一张歌单；队列来自某张歌单 → 暂停 / 继续），
       * 「生成歌单」挪到工具条右端，和「＋ 新建歌单」并排（同一条件：列表视图且列表就绪；曲库空时禁用）。
       * 只在列表视图出（详情页有自己的页头）；空态不出（空态自带「生成歌单」）。 */
      const plHero = !open && status === 'ready' && list.length
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('libPlaylists'), covers: list.filter((p) => p.coverUrl).slice(0, 4).map((p) => ({ coverUrl: p.coverUrl })),
            title: fmt(t('playlistHeroTitle'), { n: list.length }),
            sub: fmt(t('playlistHeroSub'), { k: list.reduce((n, p) => n + (p.count || 0), 0), dur: heroDur(t, list.reduce((n, p) => n + (p.durationMs || 0), 0) / 1000) }),
            play: {
              active: !!playSource, playing, scope: t('tabHeroScopePlaylist'), onToggle: player.toggle,
              onPlay: () => { const p = list[Math.floor(Math.random() * list.length)]; if (p) playPlaylist(p.id); },
            },
          }))
        : null;
      let content;
      if (status === 'loading') {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (status === 'error') {
        content = h(EmptyState, {
          icon: h(IconAlert, { size: 28 }), tone: 'error', title: t('loadError'), body: (loadError || '') + ' ' + t('scanFailedHint'),
        }, h('div', { className: 'dshm-state-actions' },
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => playlists.load() }, t('retry')),
            /* 列表拉不到也还能生成（横幅这时不在，入口放这里） */
            h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', disabled: tracks.length === 0, onClick: () => setGen(true) },
              h(IconSparkles, { size: 14 }), t('playlistGen'))));
      } else if (!list.length) {
        content = h(EmptyState, {
          icon: h(IconSparkles, { size: 28 }),
          title: t('playlistsEmptyTitle'), body: t('playlistsEmptyBody'),
        }, h('div', { className: 'dshm-state-actions' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              onClick: () => setGen(true),
            }, h(IconSparkles, { size: 14 }), t('playlistGen')),
            /* 三十四期：不想靠 AI 也行——手动建一张空单，再从详情页挑歌 */
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => setCreating(true) }, h(IconPlus, { size: 14 }), t('playlistNew')),
            tracks.length === 0 ? h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => playlists.load(),
            }, h(IconRefresh, { size: 14 }), t('retry')) : null));
      } else if (listMode === 'wall') {
        /* 封面墙：一张歌单一块 tile（封面 = 第一首有封面的歌，没有就用歌单纹样），点封面播、点文字进详情。
         * 横幅必须放在墙外面（与歌曲 / 专辑 / 我喜欢 tab 同一结构：.dshm-list-wall > .dshm-tabhero + .dshm-wall）——
         * 之前把它当第一个子元素塞进 .dshm-wall 网格，整条横幅被当成一格压成 108px 宽的窄条，四宫格挤在中间 */
        content = h('div', { className: 'dshm-list dshm-list-wall' },
          plHero,
          h('div', { className: 'dshm-wall dshm-plwall', role: 'list' },
            list.map((p) => h(PlaylistTile, {
              key: p.id, t, p, isCurrent: !!(playSource && playSource.id === p.id), playing,
              onPlay: () => playPlaylist(p.id), onToggle: player.toggle, onOpen: () => openDetail(p.id),
            }))));
      } else {
        /* 曲目单：一行一张卡 */
        content = h('div', { className: 'dshm-list dshm-plgrid dshm-plgrid-list', role: 'list' },
          plHero,
          list.map((p) => h(PlaylistCard, {
            key: p.id, t, p, curIn: !!(playSource && playSource.id === p.id), playing, onToggle: player.toggle,
            onOpen: () => openDetail(p.id), onPlay: () => playPlaylist(p.id), onDelete: () => remove(p),
          })));
      }
      return h(React.Fragment, null,
        rowError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, rowError) : null,
        detailError ? h('div', { className: 'dshm-errorline', style: { margin: '8px 24px 0' }, role: 'alert' }, detailError) : null,
        h('div', { className: 'dshm-pltoolbar' },
          /* 三十三期④：正在播的是这里某张歌单时，工具条直接说清是哪张、第几首（卡片上的色环只说「这张在播」） */
          h('span', { className: cx('dshm-pltoolbar-hint', playingP && 'dshm-pltoolbar-hint-on') },
            playingP
              ? [h('span', { key: 'eq', className: 'dshm-pltoolbar-eq' }, h(EqBars, { playing })), fmt(t('playlistPlayingHint'), { title: playingP.title, i: playingPos, n: playingP.trackIds.length })]
              : t('playlistsHint')),
          /* 三十四期：工具条右端「＋ 新建歌单」（列表视图；详情页的动作在自己的页头里）。
           * 三十六期：「✨ 生成歌单」从横幅挪到这里，排在新建前面（主键样式）；曲库空时禁用 */
          !open && status === 'ready'
            ? h('div', { className: 'dshm-pltoolbar-acts' },
                h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', title: t('playlistGen'), 'aria-label': t('playlistGen'),
                  disabled: tracks.length === 0, onClick: () => setGen(true),
                }, h(IconSparkles, { size: 14 }), t('playlistGen')),
                h('button', {
                  type: 'button', className: 'dshm-chipbtn', title: t('playlistNew'), 'aria-label': t('playlistNew'),
                  onClick: () => setCreating(true),
                }, h(IconPlus, { size: 14 }), t('playlistNew')))
            : null),
        content,
        gen ? h(PlaylistGenDialog, {
          t, playlists, usePlaylists, onClose: () => setGen(false),
          onDone: (p) => { setGen(false); setRowError(''); setOpen({ id: p.id, data: p }); },
        }) : null,
        ...dialogs,
        confirmDialog);
    }

    /* 三十三期④：曲库 tab 名归一——歌曲 / 专辑 / 歌单 / 我喜欢；兼容老入口传的 'library'（= 歌曲）；不认识的值 → null */
    const normalizeTab = (v) => (v === 'albums' || v === 'playlists' || v === 'likes' ? v : (v === 'library' || v === 'songs') ? 'songs' : null);

    /* 三十六期：导航栈的一格 = 一个「能原样回到的位置」。纯函数（只看 ui 快照），MusicPanel 与导航层（openView / goBack / exitSettings）共用。
     * libLoc = LibraryView 上报的曲库位置 { tab, album, playlistId, query }；愿望 = LibraryView 挂载时消费的一次性值，只有对应 tab 上才有意义的那一层才给 */
    const NAV_VIEWS = ['settings', 'artist', 'now', 'reco', 'library', 'history', 'record'];
    const navEntry = (cur) => {
      const entry = { view: cur.view, artistName: cur.artistName || null };
      if (cur.view === 'library' && cur.libLoc) entry.lib = cur.libLoc;
      if (cur.view === 'settings') entry.settingsSection = cur.settingsSection || null;
      return entry;
    };
    const NO_WISH = { libTabWish: null, playlistOpenId: null, libAlbumWish: null, libQueryWish: null };
    const libWishOf = (loc) => {
      if (!loc || !(loc.tab || loc.album || loc.playlistId || loc.query)) return {};
      const tab = normalizeTab(loc.tab) || 'songs';
      return {
        libTabWish: tab,
        playlistOpenId: tab === 'playlists' && loc.playlistId ? loc.playlistId : null,
        libAlbumWish: tab === 'albums' && loc.album ? loc.album : null,
        libQueryWish: loc.query || '',
      };
    };
    const restoreEntry = (top) => ({
      view: top.view, artistName: top.artistName,
      settingsSection: top.view === 'settings' ? (top.settingsSection || null) : null,
      ...(top.view === 'library' ? libWishOf(top.lib) : NO_WISH),
    });

    /* 三十三期⑥：歌曲 tab 顶部的曲库横幅——骨架和「我喜欢」横幅同一套（.dshm-hero-compact），但封面是 2×2 四宫格：
     * 曲库不是一张专辑，拿一首歌当封面说不通；四张专辑封面是「资料库」的通用视觉惯用语（Apple Music 资料库图标 / Spotify Your Library）。
     * 四格 = 正在播放那首 + 最常听的几位歌手（history stats 的 topArtists）的封面，凑不齐按曲库顺序兜底（LibraryView 里算好传进来）。
     * 三十六期：封面右端不再挂按钮——封面本身就是播放键（见下面的 TabHero），点一下随机起点播整个曲库。 */
    /* 三十三期⑦：四个 tab 共用的封面横幅骨架——2×2 四宫格封面 + 两行字。
     * 每个 tab 只决定：封面取什么（covers ≤ 4，有 coverUrl 才占格）、字写什么、点封面播什么。
     * 位置统一在工具条下、列表上（外层 .dshm-tabhero）；搜索时让位给结果；空态不出（让空态自己说话）。
     * 三十六期：封面右端的两枚按钮（主键 / 幽灵键）整体退场，封面本身就是播放键——与专辑页 / 歌单页的大封面同一套
     * （.dshm-alb-hero-play：中心键常显；队列来自这个 tab 的集合 → 色环 + 压暗 + 均衡器 + 暂停键，点一下 toggle；否则 ▶，点一下随机播放）。
     * 文案一套：aria/title = 「随机播放{范围}」（四个 tab 只差范围一词），在播时 = 暂停 / 继续 · tab 名。
     * play = { active, playing, scope, disabled, onPlay, onToggle }。 */
    const heroDur = (t, sec) => {
      const hours = Math.floor((sec || 0) / 3600), mins = Math.round(((sec || 0) % 3600) / 60);
      return hours > 0 ? fmt(t('libHeroHours'), { h: hours }) : fmt(t('libHeroMinutes'), { m: mins });
    };
    function TabHero({ t, label, covers, title, sub, play }) {
      const cells = [0, 1, 2, 3].map((i) => (covers && covers[i]) || null);
      const p = play || {};
      const active = !!p.active;
      const on = active && !!p.playing;
      const name = active ? (on ? t('pause') : t('resume')) : fmt(t('tabHeroPlayTip'), { scope: p.scope || '' });
      return h('section', { className: 'dshm-hero dshm-hero-compact dshm-libhero', 'aria-label': label },
        h('div', { className: 'dshm-hero-bg', style: cells[0] && cells[0].coverUrl ? { backgroundImage: 'url("' + imgUrl(cells[0].coverUrl) + '")' } : undefined, 'aria-hidden': true }),
        h('div', { className: 'dshm-hero-in' },
          h('button', {
            type: 'button', className: cx('dshm-hero-cover dshm-libhero-cover dshm-alb-hero-play', active && 'dshm-song-current'),
            'data-on': on ? 'true' : undefined,
            'aria-label': active ? name + ' · ' + label : name, title: active ? name + ' · ' + label : name,
            disabled: !active && !!p.disabled,
            onClick: () => { if (active) { if (p.onToggle) p.onToggle(); } else if (p.onPlay) p.onPlay(); },
          },
            h('div', { className: 'dshm-libhero-grid' },
              cells.map((c, i) => h('div', { key: i, className: 'dshm-libhero-cell' },
                c && c.coverUrl
                  ? h(Thumb, { src: c.coverUrl, size: 56, glyph: IconNote, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } })
                  : h(IconNote, { size: 18 })))),
            h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(on ? IconPause : IconPlay, { size: 22 })),
            on ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
          h('div', { className: 'dshm-hero-text' },
            h('span', { className: 'dshm-hero-kicker' }, label),
            h('h2', { className: 'dshm-hero-title' }, title),
            sub ? h('span', { className: 'dshm-hero-sub' }, sub) : null)));
    }

    function LibraryView({ t, player, library, sync, download, preview, likes, openArtistPage, artistImages, likedSync, openSettings, ingest, warm, useSync, useDownload, useLibrary, usePlayer, useLikes, useArtistImages, useIngest, tabWish, onTabWishDone, arcRadius, openDetails, focusSearch, playlists, usePlaylists, genWish, onGenWishDone, openWish, onOpenWishDone, openNow, history, useHistory, albumWish, queryWish, onLocChange, online, useOnline }) {
      const status = useLibrary((s) => s.status);
      const tracks = useLibrary((s) => s.tracks);
      const error = useLibrary((s) => s.error);
      const currentId = usePlayer((s) => (s.track ? s.track.id : null));
      const playing = usePlayer((s) => s.playing);
      /* 三十五期：队列来源是专辑时的来源标（{kind:'album', key}）——专辑墙 / 专辑页的在播态都看它：从别处播到这张专辑里的歌，专辑 tile 不会误显示成暂停 */
      const albumSource = usePlayer((s) => (s.source && s.source.kind === 'album' ? s.source : null));
      /* 三十三期⑤：曲库工具条右端的「正在播放」入口——封面缩略键 + 在播均衡器，悬停给「歌名 · 歌手 · 来自哪张列表」；队列为空时不显示。
       * 顶部页签和底部播放栏都在曲库「外面」，曲库里操作时得有个就地入口。 */
      const nowTrack = usePlayer((s) => (s.track || null));
      const nowSrc = usePlayer((s) => s.source || null);
      const nowTip = nowTrack
        ? t('openNow') + ' · ' + (nowTrack.title || t('untitled')) + ' · ' + (nowTrack.artist || t('unknownArtist'))
          + (nowSrc && (nowSrc.kind === 'playlist' || nowSrc.kind === 'online') ? ' · ' + fmt(t('nowFromPlaylist'), { title: nowSrc.title || '' })
            : nowSrc && nowSrc.kind === 'likes' ? ' · ' + t('nowFromLikes')
            : nowSrc && nowSrc.kind === 'album' ? ' · ' + fmt(t('nowFromAlbum'), { title: nowSrc.name || '' }) : '')
        : '';
      /* 三十三期⑥：曲库横幅的取材——四格封面（正在播放那首 + 最常听的歌手）。
       * 历史服务平时只有历史页在拉，这里进歌曲 tab 顺手拉一次（50 条 + stats，很轻），拿不到就只用正在播放那首，不影响别的。
       * （三十六期：「继续上次」随横幅按钮一起退场，这里只留 stats 给四宫格取材。） */
      const histStatus = useHistory ? useHistory((s) => s.status) : 'idle';
      const histStats = useHistory ? useHistory((s) => (s.status === 'ready' ? s.stats : null)) : null;
      useEffect(() => {
        if (history && typeof history.load === 'function' && histStatus === 'idle') history.load(50);
      }, [history, histStatus]);
      const libStats = useMemo(() => {
        let sec = 0;
        const artists = new Set(), albums = new Set();
        for (const tr of tracks) {
          sec += Number(tr.duration) || 0;
          if (tr.artist) artists.add(String(tr.artist).toLowerCase());
          if (tr.album) albums.add(String(tr.artist || '').toLowerCase() + '::' + String(tr.album).toLowerCase());
        }
        return { sec, artists: artists.size, albums: albums.size };
      }, [tracks]);
      const libCovers = useMemo(() => {
        const byArtist = new Map();
        for (const tr of tracks) {
          const k = String(tr.artist || '').toLowerCase();
          if (tr.coverUrl && !byArtist.has(k)) byArtist.set(k, tr);
        }
        const picked = [];
        const seen = new Set();
        const push = (tr) => {
          if (!tr || !tr.coverUrl || picked.length >= 4) return;
          const k = String(tr.artist || '').toLowerCase();
          if (seen.has(k)) return;
          seen.add(k);
          picked.push(tr);
        };
        if (nowTrack && nowTrack.coverUrl && tracks.some((tr) => tr.id === nowTrack.id)) push(nowTrack);
        const top = histStats && Array.isArray(histStats.topArtists) ? histStats.topArtists : [];
        for (const a of top) push(byArtist.get(String((a && a.name) || '').toLowerCase()));
        for (const tr of tracks) push(tr);
        return picked;
      }, [tracks, nowTrack, histStats]);
      const nowKey = nowTrack
        ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon dshm-nowkey', title: nowTip, 'aria-label': t('openNow'), onClick: () => openNow() },
          h(Thumb, { src: nowTrack.coverUrl, size: 24, glyph: IconNote }),
          playing ? h('span', { className: 'dshm-nowkey-eq' }, h(EqBars, { playing: true })) : null)
        : null;
      /* 三十三期④：首页「我喜欢」页头那枚键只认「队列来自喜欢列表」——按来源，不按成员资格（曲库几乎全是喜欢的，按成员资格会把任何在播都说成喜欢列表在播）。
       * 「正在播的是哪张歌单」放到它该在的地方：正在播放页的「来自歌单」胶囊 + 歌单页工具条（见 PlaylistsSection / NowPlayingView）。 */
      const currentTrack = usePlayer((s) => s.track || null);
      const [query, setQuery] = useState(queryWish || ''); // 三十六期：返回曲库时恢复离开前的搜索词
      const [searchState, setSearchState] = useState({ status: 'idle', local: [], remote: [] });
      /* 三十二期：列表形态——曲目单（默认）/ 封面墙，记在 prefs 里下次打开还是这个形态 */
      const [listMode, setListModeState] = useState(() => (readPrefs().listMode === 'wall' ? 'wall' : 'list'));
      const setListMode = (m) => { setListModeState(m); writePrefs({ listMode: m }); };
      /* 三十三期④：曲库四个平级 tab —— 歌曲 / 专辑 / 歌单 / 我喜欢，一个 libTab 记到底（替代原来 libView 歌曲/专辑 + libTab 子页两套状态）。
       * 歌曲 / 专辑顺手记进 prefs.libView（老键：升级前停在专辑的用户打开还在专辑）；专辑页（某张专辑里的歌）是曲库页内的一层，不进历史、不改 libTab */
      const [libTab, setLibTabState] = useState(() => normalizeTab(tabWish) || (readPrefs().libView === 'albums' ? 'albums' : 'songs'));
      const setLibTab = (v) => {
        const next = normalizeTab(v) || 'songs';
        setLibTabState(next);
        if (next === 'songs' || next === 'albums') writePrefs({ libView: next });
        if (next !== 'albums') setAlbumSel({ album: null });
      };
      /* 三十六期：返回曲库时带着离开前打开的那张专辑（albumWish，与 tabWish 一起由导航层下发） */
      const [albumSel, setAlbumSel] = useState({ album: albumWish || null });
      const albumOpen = albumSel.album;
      const setAlbumOpen = (key) => setAlbumSel({ album: key });
      /* 入口指定 tab（设置页「查看我喜欢」、正在播放页「来自歌单 / 来自我喜欢」）：挂载后或 wish 变化时切过去，用完即清 */
      useEffect(() => {
        if (!tabWish) return;
        setLibTab(tabWish);
        if (onTabWishDone) onTabWishDone();
      }, [tabWish]);
      const compact = arcRadius != null;
      const [rowError, setRowError] = useState('');
      const [playNotice, setPlayNotice] = useState('');
      const searchRef = useRef(null);
      useEffect(() => { if (focusSearch) searchRef.current?.focus(); }, [focusSearch]);
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onClear = () => setQuery('');
        window.addEventListener('dshm:clear-search', onClear);
        return () => window.removeEventListener('dshm:clear-search', onClear);
      }, []);
      /* 三十六期：Esc 分层——全局快捷键在专辑页上先退这一层（事件由 MusicPanel 的 Esc 处理派发，按 ui.libLoc 判断） */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onCloseAlbum = () => setAlbumOpen(null);
        window.addEventListener('dshm:close-album', onCloseAlbum);
        return () => window.removeEventListener('dshm:close-album', onCloseAlbum);
      }, []);
      /* 三十六期：把「曲库现在在哪」报给导航层（tab / 打开的专辑 / 打开的歌单 / 搜索词）：离开曲库时压栈，返回时原样恢复。
       * 每次渲染先记进 ref，歌单区的开合从子组件回调进来时也能拿到最新的一组；只有面板里的完整曲库上报（紧凑态不传 onLocChange） */
      const locRef = useRef(null);
      locRef.current = { tab: libTab, album: libTab === 'albums' ? albumOpen : null, query };
      const playlistIdRef = useRef(null);
      const reportLoc = () => {
        if (!onLocChange) return;
        const loc = locRef.current;
        onLocChange({ ...loc, playlistId: loc.tab === 'playlists' ? playlistIdRef.current : null });
      };
      useEffect(() => { reportLoc(); }, [libTab, albumOpen, query]);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const syncState = useSync ? useSync((st) => st.phase) : 'idle';
      const likeItems = useLikes((st) => st.items || []);
      /* Liked rows reuse the library row layout; host resolves trackId/audioUrl
       * for everything inside the library, and we also cross-match live library
       * tracks so freshly downloaded songs become playable immediately. */
      const likedTracks = useMemo(() => {
        const byId = new Map();
        const byKey = new Map();
        for (const tr of tracks) {
          if (tr.id) byId.set(tr.id, tr);
          const k = likeKey(tr);
          if (k && k !== '::' && !byKey.has(k)) byKey.set(k, tr);
        }
        return likeItems.map((it) => {
          const src = it.source && typeof it.source === 'object' ? it.source : null;
          let local = null;
          if (!it.audioUrl) {
            local = (it.trackId && byId.get(it.trackId))
              || byKey.get(likeKey(it))
              || (src && src.hit ? byKey.get(likeKey(src.hit)) : null)
              || null;
          }
          const audioUrl = it.audioUrl || (local ? local.audioUrl : null);
          const coverUrl = it.coverUrl || (local ? local.coverUrl : null);
          const resolvedId = it.trackId || (local ? local.id : null);
          const inLib = !!audioUrl || (it.inLibrary == null ? false : !!it.inLibrary);
          return {
            id: resolvedId || ('liked::' + it.key),
            key: it.key,
            title: it.title, artist: it.artist, album: it.album || (local ? local.album : ''),
            duration: (local && local.duration) || (it.durationMs ? Math.round(it.durationMs / 1000) : (it.duration || 0)),
            audioUrl, coverUrl,
            muted: !audioUrl,
            inLibrary: inLib,
            /* 十七期：平台的时长 / ISRC 是找「原版录音」最硬的佐证，交给主机匹配用 */
            durationMs: Number.isFinite(it.durationMs) && it.durationMs > 0 ? it.durationMs : null,
            isrc: it.isrc || null,
            /* 来自网易云 / QQ 音乐导入的条目带 sources，行内显示来源小标 */
            sources: it.sources && Object.keys(it.sources).length ? it.sources : null,
            /* 后台音源扫描结果：{ status: 'found'|'none', hit } */
            source: src,
          };
        });
      }, [likeItems, tracks]);
      const likesScan = useLikes((st) => st.scan) || null;
      /* 扫描进行中每 5 s 刷一次列表（本地读，便宜），让实心入库图标陆续亮起来 */
      const scanTimer = useRef(null);
      const scanRunning = !!(likesScan && likesScan.running);
      useEffect(() => {
        if (compact || libTab !== 'likes' || !scanRunning || typeof setTimeout !== 'function') return undefined;
        const tickScan = () => { scanTimer.current = null; likes.load(); };
        scanTimer.current = setTimeout(tickScan, 5000);
        return () => { if (scanTimer.current) clearTimeout(scanTimer.current); scanTimer.current = null; };
      }, [compact, libTab, scanRunning, likes]);
      const likedPlayable = useMemo(() => likedTracks.filter((tr) => !!tr.audioUrl), [likedTracks]);
      /* 导入但还没入库的数量（行尾给「入库」按钮） */
      const likedMissing = useMemo(() => likedTracks.filter((tr) => !tr.inLibrary).length, [likedTracks]);
      /* 十八期：一键入库任务（主机 ingest.js）：进行中 → 页头进度 chip、按钮转圈；任务自己轮询刷新，这里只读状态 */
      const ingestSt = useIngest ? (useIngest((st) => st) || {}) : (ingest && ingest.source ? ingest.source.getSnapshot() : {});
      const ingestRunning = !!ingestSt.running;
      /* 十九期：行级动态状态——订阅下载队列（只在有任务轮询时才变化），把 matching / ingest / download 按 key 连到「我喜欢」各行 */
      const dlSt = useDownload ? (useDownload((st) => st) || {}) : (download && download.source ? download.source.getSnapshot() : {});
      const addMap = useMemo(() => buildAddStates({ dl: dlSt, ing: ingestSt, matching: dlSt.matching }), [dlSt, ingestSt]);
      const addBusy = (item) => { const st = item && item.key ? addMap.get(item.key) : null; return !!(st && (st.state === 'checking' || st.state === 'queued' || st.state === 'downloading')); };

      /* Backend search (local filter + MusicBrainz completion), debounced.
       * Empty query keeps the pure client-side browse below. */
      useEffect(() => {
        const q = query.trim();
        if (!q) { setSearchState({ status: 'idle', local: [], remote: [] }); return; }
        setSearchState((s0) => ({ ...s0, status: 'loading' }));
        const timer = setTimeout(() => {
          let dead = false;
          library.searchRemote
            ? library.searchRemote(q)
              .then((data) => { if (!dead) setSearchState({ status: 'ready', local: (data && data.local) || [], remote: (data && data.remote) || [] }); })
              .catch((err) => { if (!dead) setSearchState({ status: 'error', local: [], remote: [], error: (err && err.message) || String(err) }); })
            : null;
          return () => { dead = true; };
        }, 350);
        return () => clearTimeout(timer);
      }, [query]);

      /* Remote match = preview (temporary cache, never added to the library);
       * only ♥ puts a song into the library. Same flow as recommendations. */
      function playRemote(item) {
        setPlayNotice('');
        /* 二十七期：走 warm → 右下角浮层里有「试听缓存」行（与推荐页同一套反馈） */
        playSong(item, player, tracks, preview, setPlayNotice, t, warm);
      }

      const filtered = useMemo(() => {
        const q = normalizeZh(query.trim());
        if (!q) return tracks;
        return tracks.filter((tr) =>
          normalizeZh(tr.title).includes(q) ||
          normalizeZh(tr.artist).includes(q) ||
          normalizeZh(tr.album).includes(q));
      }, [tracks, query]);
      /* 专辑视图：按专辑名归组（同名不同歌手算同一张——合辑 / 群星专辑不会被打散成 N 张「单曲专辑」）；
       * 没专辑名的进「未归专辑」一组；封面取组里第一张有的。排序按专辑名（中文拼音序），没名字的垫底 */
      const albums = useMemo(() => {
        const map = new Map();
        for (const tr of tracks) {
          const name = (tr.album || '').trim();
          const key = name ? name.toLowerCase() : '\u0000none';
          let a = map.get(key);
          if (!a) { a = { key, name, artists: new Map(), tracks: [], coverUrl: null }; map.set(key, a); }
          a.tracks.push(tr);
          const ar = (tr.artist || '').trim();
          if (ar && !a.artists.has(ar.toLowerCase())) a.artists.set(ar.toLowerCase(), ar);
          if (!a.coverUrl && tr.coverUrl) a.coverUrl = tr.coverUrl;
        }
        return [...map.values()]
          .map((a) => ({ key: a.key, name: a.name, none: !a.name, artists: [...a.artists.values()], tracks: a.tracks, coverUrl: a.coverUrl }))
          .sort((a, b) => (a.none !== b.none ? (a.none ? 1 : -1) : a.name.localeCompare(b.name, 'zh')));
      }, [tracks]);
      const albumLabel = (a) => a.none ? t('albumNone') : a.name;
      const albumSub = (a) => (a.artists.length === 1 ? a.artists[0] : a.artists.length > 1 ? fmt(t('albumVarious'), { n: a.artists.length }) : albumLabel(a))
        + ' · ' + fmt(t('albumTracks'), { n: a.tracks.length });
      const albumsShown = useMemo(() => {
        const q = normalizeZh(query.trim());
        if (!q) return albums;
        return albums.filter((a) => normalizeZh(a.name).includes(q)
          || a.tracks.some((tr) => normalizeZh(tr.title).includes(q) || normalizeZh(tr.artist).includes(q)));
      }, [albums, query]);
      /* 专辑 tab 的四宫格：最常听的歌手的专辑封面（每张专辑一次）→ 按曲目数兜底；「随机播放一张专辑」= 真专辑（有名字）里随手点一张从头播 */
      const albumCovers = useMemo(() => {
        const real = albums.filter((a) => !a.none && a.coverUrl);
        const picked = [];
        const seen = new Set();
        const push = (a) => { if (!a || seen.has(a.key) || picked.length >= 4) return; seen.add(a.key); picked.push({ key: a.key, coverUrl: a.coverUrl }); };
        const top = histStats && Array.isArray(histStats.topArtists) ? histStats.topArtists : [];
        for (const a of top) {
          const k = String((a && a.name) || '').toLowerCase();
          push(real.find((x) => x.artists.some((ar) => ar.toLowerCase() === k)));
        }
        for (const a of [...real].sort((x, y) => y.tracks.length - x.tracks.length)) push(a);
        return picked;
      }, [albums, histStats]);
      const realAlbums = useMemo(() => albums.filter((a) => !a.none), [albums]);
      /* 三十六期：专辑横幅的播放键是否可用——至少一张专辑有音源才亮；否则禁用（点了也播不出） */
      const albumsPlayable = useMemo(() => realAlbums.some((a) => a.tracks.some((tr) => tr.audioUrl)), [realAlbums]);
      /* 三十五期：专辑的来源标——playTracks 的 opts.source；播放器原样存进 state.source，专辑墙 tile / 专辑页大封面用它判断「队列是不是从这张专辑来的」 */
      const albumSourceOf = (a) => ({ kind: 'album', key: a.key, name: a.name, artists: a.artists, count: a.tracks.length });
      const playAlbumFrom = (a, idx) => player.playTracks(a.tracks, idx, { source: albumSourceOf(a) });
      const playRandomAlbum = () => {
        const pool = realAlbums.filter((a) => a.tracks.some((tr) => tr.audioUrl));
        if (!pool.length) return;
        const a = pool[Math.floor(Math.random() * pool.length)];
        playAlbumFrom(a, 0);
      };
      const openAlbum = libTab === 'albums' && albumOpen ? albums.find((a) => a.key === albumOpen) || null : null;
      /* While the backend search is ready, its local list wins (it shares the
       * same normalization); otherwise fall back to instant client filtering. */
      const likedFiltered = useMemo(() => {
        const q = normalizeZh(query.trim());
        if (!q) return likedTracks;
        return likedTracks.filter((tr) =>
          normalizeZh(tr.title).includes(q) ||
          normalizeZh(tr.artist).includes(q) ||
          normalizeZh(tr.album).includes(q));
      }, [likedTracks, query]);
      const searching = !!query.trim();
      const shownList = searching && searchState.status === 'ready' ? searchState.local : filtered;
      /* 「正在播的那首在这个列表里吗」——页头 / 工具栏 / 首页的播放按钮据此变成 暂停 / 继续，而不是从头重播。
       * 判据与行高亮完全一致（当前曲 ∈ 列表），不要求「队列 == 列表」：队列会因随机重排、追加、列表刷新而对不上，
       * 那样会出现「正在播这个列表里的歌，按钮却还是『播放』」。 */
      const curInLikes = useMemo(() => listHasCurrent(likedPlayable, currentId), [likedPlayable, currentId]);
      /* 当前曲是否在当前列表里（含搜索过滤）：决定当前行高亮、「定位」胶囊与首页卡片角标 */
      const curInList = useMemo(() => {
        if (!currentId) return false;
        const list = libTab === 'likes' ? likedFiltered : shownList;
        return list.some((tr) => tr && tr.id === currentId);
      }, [libTab, currentId, likedFiltered, shownList]);
      const curTrack = currentId ? currentTrack : null;

      // The queue is always the flat shown list, so grouped rows map back
      // to their flat index and next/prev keep walking the visible results.
      const playFromFiltered = useCallback((track) => {
        const index = shownList.indexOf(track);
        player.playTracks(shownList, index >= 0 ? index : 0);
      }, [shownList, player]);

      /* ---- 定位当前曲（列表页） ----
       * 规则一：只在「进入列表」时找一次当前行（切子页 / 首页「我喜欢」按钮 / 设置页「查看我喜欢」），
       *        滚到列表中间并闪一下；首次挂载不动（否则每次打开面板首页都被拉走）。
       * 规则二：切歌不跟随——用户正在浏览时列表自己跳走很烦。
       * 规则三：当前行滚出视野时，列表底部居中浮出「♪ 歌名 · 定位」胶囊，点一下滚回去。 */
      const listRef = useRef(null);
      const entryPending = useRef(false);
      const mountedRef = useRef(false);
      const onlineOpen = useOnline ? useOnline((s) => s.open) : null; /* §3.17：点开的在线歌单 */
      const [curRowVisible, setCurRowVisible] = useState(true);
      /* 三十二期④：定位 / 可见性观察同时认曲目单的当前行和封面墙的当前 tile（.dshm-song-current）
       * 三十六期：页头横幅的封面键也渲染在 .dshm-list 里、在播时同样带 .dshm-song-current，且排在所有行之前——
       * 必须排除，否则「定位当前曲」滚到的是横幅、可见性观察盯的也是横幅（当前行滚出视野时胶囊反而不出） */
      const CUR_SEL = '.dshm-row-current, .dshm-song-current:not(.dshm-libhero-cover)';
      const locateRow = useCallback((smooth) => {
        const listEl = listRef.current;
        if (!listEl || typeof listEl.querySelector !== 'function') return;
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) return;
        scrollRowIntoView(listEl, rowEl, smooth);
        if (!rowEl.classList || reducedMotion()) return;
        rowEl.classList.remove('dshm-row-flash');
        /* 强制回流，让同名动画能重新播放 */
        void rowEl.offsetWidth;
        rowEl.classList.add('dshm-row-flash');
        const done = () => rowEl.classList.remove('dshm-row-flash');
        if (typeof rowEl.addEventListener === 'function') rowEl.addEventListener('animationend', done, { once: true });
        if (typeof setTimeout === 'function') setTimeout(done, 1600);
      }, []);
      useEffect(() => {
        if (!mountedRef.current) { mountedRef.current = true; return; }
        entryPending.current = true;
      }, [libTab]);
      useEffect(() => {
        if (!entryPending.current) return;
        const listEl = listRef.current;
        if (!listEl || typeof listEl.querySelector !== 'function') return;
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) { entryPending.current = false; return; }
        entryPending.current = false;
        locateRow(false);
      }, [libTab, curInList, likedFiltered, shownList, locateRow]);
      /* §3.17：进了「我喜欢」就对一次登录态——哪些平台要出「在线歌单」入口跟着变；已经拿过的平台不重拉 */
      useEffect(() => {
        if (libTab === 'likes' && online && typeof online.sync === 'function') online.sync();
      }, [libTab, online]);
      /* 胶囊显隐：当前行是否完整在列表可视区内（IntersectionObserver 以列表为 root；顶部扣掉吸顶分组头的高度） */
      useEffect(() => {
        const listEl = listRef.current;
        if (!curInList || !listEl || typeof listEl.querySelector !== 'function' || typeof IntersectionObserver === 'undefined') {
          setCurRowVisible(true);
          return undefined;
        }
        const rowEl = listEl.querySelector(CUR_SEL);
        if (!rowEl) { setCurRowVisible(true); return undefined; }
        const io = new IntersectionObserver((entries) => {
          for (const en of entries) setCurRowVisible(en.isIntersecting);
        }, { root: listEl, threshold: 1, rootMargin: '-32px 0px 0px 0px' });
        io.observe(rowEl);
        return () => io.disconnect();
      }, [libTab, curInList, currentId, likedFiltered, shownList, listMode]);
      const locatePill = curInList && currentTrack && !curRowVisible
        ? h('button', {
            type: 'button', className: 'dshm-locate-pill',
            title: t('locateTitle'), 'aria-label': t('locateTitle'),
            onClick: () => locateRow(true),
          },
            h(EqBars, { playing }),
            h('span', { className: 'dshm-ellipsis dshm-locate-title' }, currentTrack.title || t('untitled')),
            h('span', { className: 'dshm-ellipsis dshm-locate-sub' }, '· ' + (currentTrack.artist || t('unknownArtist'))),
            h('span', { className: 'dshm-locate-go' }, t('locate')))
        : null;

      /* 二十五期：行上不再删文件（onDelete + 🗑 已撤）——删文件在设置页「已取消喜欢的歌 / 不喜欢的歌」名单里，见 SongListModal */
      async function onReveal(track) {
        try { setRowError(''); await library.reveal(track.id); }
        catch (err) { setRowError((err && err.message) || t('deleteFailed')); }
      }
      /* 导入的 ♥ 还没有本地音频：点一下 = 先入库（走核实下载管线），而不是只报「无法播放」 */
      const knownHit = (item) => (item && item.source && item.source.status === 'found' && item.source.hit ? item.source.hit : null);
      function playLiked(track) {
        if (!track.audioUrl) {
          /* §3.16 在线歌直接播（先取流后入库）：有条目 / 搜得到就开播平台流（30s 试听，到点自动切），
           * 取不到再回既有入库 / 提示流程；inLibrary 为 true 的照旧直接播。 */
          if (warm && typeof warm.streamFirst === 'function' && track.inLibrary !== true) {
            setPlayNotice('');
            let why = ''; // 平台为什么给不出整首（§3.16 第 4 步）：回退入库 / 提示时先说这一句
            warm.streamFirst(track, (r) => { why = streamWhyText(t, r); }).then((stream) => {
              if (stream) {
                setPlayNotice('');
                player.playTracks([{
                  id: 'preview:' + likeKey(track),
                  title: track.title, artist: track.artist, album: track.album,
                  coverUrl: track.coverUrl || null, audioUrl: stream.audioUrl, duration: null,
                  preview: !!stream.preview,
                  clipStartMs: stream.clipStartMs == null ? null : stream.clipStartMs,
                }], 0, { source: { kind: 'likes' } });
              } else {
                playLikedFallback(track, why);
              }
            }).catch(() => playLikedFallback(track));
            return;
          }
          if (track.inLibrary === false && download) {
            playLikedFallback(track);
            return;
          }
        }
        setPlayNotice('');
        const idx = likedPlayable.indexOf(track);
        player.playTracks(likedPlayable, idx >= 0 ? idx : 0, { source: { kind: 'likes' } });
      }
      /* 无平台流（或未启用取流）：走既有入库 / 提示流程 */
      function playLikedFallback(track, why) {
        const head = !why ? '' : (/[。！？…]$/.test(why) ? why : (/[.!?]$/.test(why) ? why + ' ' : why + '。')); // 先说平台为什么给不出整首，再说接下来怎么办
        if (track.inLibrary === false && download) {
          /* 后台已找到可靠音源 → 直接置顶入库，不再当场搜（也就不会"没找到"） */
          if (!knownHit(track)) setPlayNotice(head + fmt(t('addMissingSearching'), { title: track.title }));
          else if (head) setPlayNotice(head);
          addMissing(track, { front: true });
          return;
        }
        setPlayNotice(head + t('topUnplayable'));
      }
      /* 「入库」：导入的喜欢条目还不在本地 → 主机 match 接口按「歌手 + 歌名（+ 时长/专辑/ISRC）」去 MusicBrainz 找原版录音
       * （结构化查询链 + 偏好原版评分 + 核实留档，规则只在主机端维护一份），命中交给既有下载管线
       * （每批 ≤20、串行、先核实再下载，只写 ~/Music/dsh-music）。
       * 自动没对上、但 MusicBrainz 上有接近的录音 → 弹候选让用户拍板：歌名相同的地翻唱太多，「正宗」由人确认最可靠。 */
      const [picker, setPicker] = useState(null);
      const matchBody = (item, extra) => ({
        artist: item.artist, title: item.title,
        album: item.album || null, durationMs: item.durationMs || null, isrc: item.isrc || null,
        key: item.key || null, ...(extra || {}),
      });
      async function addMissing(item, opts) {
        /* 十九期：这一行已在核实 / 排队 / 下载中 → 连点忽略（按钮此时已禁用，这里兜底双击 / 键盘重复触发） */
        if (addBusy(item)) return null;
        /* 十八期：当场核实的每一首都在右下角浮层里占一行（核实中… → 已交给下载 / 没找到 / 出错），点了立刻看得见 */
        const mid = download && download.matchBegin ? download.matchBegin(item, opts) : null;
        const done = (st, note) => { if (mid && download.matchEnd) download.matchEnd(mid, st, note) };
        try {
          /* 后台扫描已命中的直接用（不联网）；否则当场走完整匹配链（none/未扫描的条目） */
          const hit = knownHit(item);
          if (hit) { done('queued'); return enqueueHit(item, hit, opts); }
          if (!library.matchTrack) { done('none'); setPlayNotice(fmt(t('addMissingNone'), { title: item.title })); return null }
          const r = await library.matchTrack(matchBody(item));
          const found = r && r.hit && r.hit.verification ? r.hit : null;
          if (found) { likes.load(); done('queued'); return enqueueHit(item, found, opts) }
          const candidates = (r && Array.isArray(r.candidates) ? r.candidates : []).filter((c) => c && c.id && c.verification);
          if (candidates.length) { done('candidates'); setPicker({ item, candidates, opts: opts || {} }); return null }
          done('none');
          setPlayNotice(fmt(t('addMissingNone'), { title: item.title }));
          return null;
        } catch (err) {
          done('error', (err && err.message) || '');
          setPlayNotice((err && err.message) || t('downloadError'));
          return null;
        }
      }
      /* 弹窗里选定一个候选 → 主机从上次写回的候选里取、核实留档、写回 found → 置顶入库 */
      const [picking, setPicking] = useState(false);
      async function pickCandidate(cand) {
        const cur = picker;
        if (!cur || !cand || picking) return;
        setPicker(null);
        setPicking(true);
        try {
          const r = await library.matchTrack(matchBody(cur.item, { pick: cand.id }));
          if (!r || !r.hit) throw new Error(t('downloadError'));
          likes.load();
          await enqueueHit(cur.item, r.hit, cur.opts);
        } catch (err) {
          setPlayNotice((err && err.message) || t('downloadError'));
        } finally {
          setPicking(false);
        }
      }
      /* 单首点击 → front：置顶到待下载列表（正在下载的那首相让不了）；批量 → 排队尾 */
      async function enqueueHit(item, hit, opts) {
        /* 十九期：hit 附上喜欢条目 key → 下载状态按行回显（排队位次 / 下载百分比 / 失败原因）；主机 validate 只看 artist/title/verification */
        const payload = item && item.key ? { ...hit, key: item.key } : hit;
        const ok = await download.start([payload], opts);
        setPlayNotice(ok
          ? (opts && opts.front ? fmt(t('addMissingQueuedFront'), { title: item.title }) : t('addMissingQueued'))
          : (download.source.getSnapshot().error || t('downloadError')));
        return ok ? hit : null;
      }
      /* 「入库 N 首」（十八期）：整批交给主机入库任务（ingest.js）——逐首核实音源（已找到的直接用、近 7 天没找到的不重查），
       * 核实过的每凑 20 首交给下载管线串行下载；任务在主机端跑，面板切走也不中断，进度在右下角浮层里实时可见，可随时停止。
       * 以前是客户端当场浅层搜 30 首凑一批 20 首，用户得反复点；现在一次点完全部。 */
      /* 整条入库管线是否在跑 = 核实任务（ingest.js，几秒到几分钟）或下载队列（几小时）。
       * 0.8.12 之前只看核实任务：歌都核实过时任务几秒就结束、下载却要跑很久，按钮过早回到「一键入库 N 首」——
       * 用户以为没在跑、再点一下，第二次点击正好落在核实任务的几秒窗口里变成「停止入库」，把整批下载都取消了（2026-12-01 实际发生两次）。 */
      const dlRunning = !!dlSt.running;
      const pipelineRunning = ingestRunning || dlRunning;
      const pipelineBusy = pipelineRunning || (ingestSt.pending || 0) > 0;
      const ingestClickedAt = useRef(0);
      async function addMissingBatch() {
        if (!ingest || pipelineBusy || !likedMissing) return false;
        setPlayNotice(t('ingestStarted'));
        ingestClickedAt.current = Date.now();
        return ingest.start({ all: true });
      }
      /* 停止：核实阶段 → ingest.cancel()（停核实 + 取消本任务还没下载的）；下载阶段 → 按队列里还没下载完的 key 取消。
       * 刚点下「一键入库」的 1.5 s 内忽略点击：双击的第二下不该变成停止。 */
      function stopPipeline() {
        if (Date.now() - ingestClickedAt.current < 1500) return;
        if (ingestRunning && typeof ingest.cancel === 'function') { ingest.cancel(); return; }
        if (download && typeof download.cancel === 'function') {
          const keys = (dlSt.items || []).filter((it) => it && it.key && (it.status === 'pending' || it.status === 'downloading')).map((it) => it.key);
          download.cancel(keys.length ? { keys } : { all: true });
        }
      }
      /* 十九期·停止 → 0.8.12·合一：页头只留这一枚按钮——
       *   空闲：「⬇ 入库 N 首」，N 就是还没入库的数量（不再另挂"N 首还没入库"胶囊）；首页页头不放这枚（那里是「播放」），入口在喜欢页页头与空态；
       *   核实中：「■ 停止入库 · 已处理/总数」；下载中：「■ 停止入库 · 下载 已处理/总数」——进度都在按钮里（明细在右下角浮层），
       *               点它 = 停止核实 / 取消还没下载的歌（已下载的保留），误操作有回头路；
       *   其它在途（已交给核实、队列还没接）：转圈禁用。
       * 两处入口（我喜欢页头 / 空态主按钮）共用；0.8.13 起曲库首页头部改为「播放」直达喜欢列表。 */
      const ingestCta = ({ size = 12, primary = false, quiet = false } = {}) => {
        const idleLabel = fmt(t('addMissingBatch'), { n: likedMissing });
        const runningLabel = ingestRunning
          ? fmt(t('ingestStopProgress'), { done: ingestSt.done || 0, total: ingestSt.total || 0 })
          : fmt(t('ingestStopDownloading'), { done: dlSt.done || 0, total: dlSt.total || 0 });
        return (pipelineRunning && ingest)
          ? h('button', {
              type: 'button',
              className: quiet ? 'dshm-chipbtn dshm-chipbtn-stop dshm-listbar-quiet' : 'dshm-chipbtn dshm-chipbtn-stop',
              title: t('ingestStopHint'), 'aria-label': t('ingestStopAll'), onClick: stopPipeline,
            }, h(IconSquare, { size }), runningLabel)
          : h('button', {
              type: 'button',
              className: primary ? 'dshm-chipbtn dshm-chipbtn-primary' : quiet ? 'dshm-chipbtn dshm-listbar-quiet' : 'dshm-chipbtn',
              disabled: pipelineBusy,
              title: t('addMissingBatchHint'), 'aria-label': idleLabel,
              onClick: () => addMissingBatch(),
            }, pipelineBusy ? h(IconRefresh, { size, className: 'dshm-spin' }) : h(IconDownload, { size }),
              idleLabel);
      };

      const renderRow = (tr, i) => h(TrackRow, {
        key: tr.id || i, track: tr, index: i,
        isCurrent: currentId === tr.id, playing,
        onPlay: playFromFiltered, onToggle: player.toggle, onReveal, onOpenArtist: openArtistPage, likes, useLikes, t,
        onPlayNext: (tr) => player.playNext(tr), /* §3.4 */
      });
      /* 三十二期：封面墙形态——同一份 shownList / 分组，tile 点一下 = 从这首起播整个筛选结果 */
      const wallTracks = (list, onPlay) => h(SongWall, {
        items: list, isCurrent: (tr) => currentId === tr.id, playing, t, likes, useLikes,
        onPlay, onToggle: player.toggle, onOpenArtist: openArtistPage,
      });

      function RemoteRow(item, i) {
        const isArtist = item.kind === 'artist';
        const name = isArtist ? (item.name || item.artist || '') : (item.title || '');
        /* 歌手结果：整行就是入口（右侧只留一枚安静的 ›），不再每行一颗「查看歌手」按钮，也不再重复「歌手 · 歌手」 */
        const sub = isArtist
          ? (item.profile || t('searchTypeArtist'))
          : (item.artist || '') + (item.album ? ' · ' + item.album : '');
        const body = h(React.Fragment, null,
          isArtist
            ? h(ArtistAvatar, { name, size: 40, service: artistImages, useArtistImages })
            : h('div', { className: 'dshm-tile', style: { width: 40, height: 40 } }, h(IconNote, { size: 15 })),
          h('div', { className: 'dshm-row-info' },
            h('div', { className: 'dshm-row-title dshm-ellipsis' }, name),
            h('div', { className: 'dshm-row-sub dshm-ellipsis' },
              isArtist || !item.artist
                ? sub
                : h(React.Fragment, null,
                    h('button', {
                      type: 'button', className: 'dshm-row-sub-btn',
                      title: t('artistOpen'), 'aria-label': t('artistOpen'),
                      onClick: (e) => { e.stopPropagation(); openArtistPage(item.artist); },
                    }, item.artist),
                    item.album ? ' · ' + item.album : ''))),
          isArtist
            ? h('span', { className: 'dshm-row-tail dshm-row-chev', 'aria-hidden': true }, h(IconChevronUp, { size: 14, style: { transform: 'rotate(90deg)' } }))
            : h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-chipbtn-ghost',
                onClick: () => playRemote(item),
                title: t('previewLabel'), 'aria-label': t('previewLabel'),
              }, h(IconPlay, { size: 13 })));
        return isArtist
          ? h('div', {
              className: 'dshm-row dshm-row-click', key: 'r' + i, role: 'button', tabIndex: 0,
              title: t('artistOpen'),
              onClick: () => openArtistPage(name),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openArtistPage(name); } },
            }, body)
          : h('div', { className: 'dshm-row', key: 'r' + i, role: 'listitem' }, body);
      }

      const busy = status === 'loading';
      if (compact) {
        const loved = libTab === 'likes';
        const rows = (loved ? likedFiltered : shownList).slice(0, RECORD_PREVIEW_COUNT);
        /* 唱片主题的紧凑模式仍只有「曲库 / 我喜欢」两项：'library' 是老名，LibraryView 里归一成 歌曲 */
        const empty = loved ? t('likesEmptyTitle') : t(busy ? 'rescanning' : status === 'error' ? 'loadError' : 'emptyLibraryTitle');
        return h('section', { className: 'dshm-record-wing', 'data-side': 'left', 'aria-label': t('tabLibrary') },
          h('div', { className: 'dshm-record-wing-head' },
            h('h2', null, t('tabLibrary')),
            h(RecordSwitch, { t, options: [['library', 'recordLocal'], ['likes', 'libTabLikes']], selected: loved ? 'likes' : 'library',
              onSelect: (v) => setLibTab(v === 'likes' ? 'likes' : 'songs'), label: 'tabLibrary' })),
          rows.length
            ? h(RecordArc, { radius: arcRadius, side: 'left', label: t(loved ? 'libTabLikes' : 'recordLocal'),
                rows: rows.map((tr, index) => loved
                  ? h(TrackRow, {
                      key: tr.id || index, t, track: tr, index, isCurrent: currentId === tr.id, playing, muted: tr.muted,
                      onPlay: tr.audioUrl ? playLiked : () => openDetails('likes'), onToggle: player.toggle, onOpenArtist: openArtistPage, likes, useLikes,
                    })
                  : renderRow(tr, index)) })
            : h('p', { className: 'dshm-record-muted', role: 'status' }, empty),
          h('div', { className: 'dshm-record-wing-foot' },
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => openDetails(loved ? 'likes' : 'library') }, t('recordLibraryDetails')),
            h(IconButton, { label: t('emptySearchCta'), onClick: () => openDetails(loved ? 'likes' : 'library', true) }, h(IconSearch, { size: 15 })),
            h(IconButton, { label: t('rescan'), disabled: busy, onClick: () => library.rescan() }, h(IconRefresh, { size: 15 })),
            rowError ? h('span', { className: 'dshm-record-notice', role: 'alert' }, rowError) : null));
      }

      let content;
      const remoteList = searching && searchState.status === 'ready' ? searchState.remote : [];
      /* 三十三期⑥：歌曲 tab 顶部挂曲库横幅（和「我喜欢」tab 的横幅同一个位置、同一套骨架）；搜索时让位给结果。
       * 三十六期：封面即播放键——「随机播放整个曲库」（playAll 随机起点）；当前曲在列表里 → 暂停 / 继续 */
      const libHead = libTab === 'songs' && !searching && tracks.length > 0
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('tabLibrary'), covers: libCovers,
            title: fmt(t('libHeroTitle'), { songs: fmt(t('playlistGenSongs'), { n: tracks.length }), dur: heroDur(t, libStats.sec) }),
            sub: fmt(t('libHeroSub'), { a: libStats.artists, b: libStats.albums }),
            play: { active: curInList, playing, scope: t('tabHeroScopeLibrary'), onPlay: () => player.playAll(shownList), onToggle: player.toggle },
          }))
        : null;
      /* 三十三期⑦：专辑 tab 横幅——四宫格 = 最常听歌手的专辑封面。
       * 三十六期：封面即播放键——「随机播放一张专辑」（没有一张专辑有音源时禁用）；队列来自某张专辑 → 暂停 / 继续 */
      const albumHead = libTab === 'albums' && !searching && realAlbums.length > 0
        ? h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            t, label: t('libAlbums'), covers: albumCovers,
            title: fmt(t('albumHeroTitle'), { n: realAlbums.length }),
            sub: fmt(t('albumHeroSub'), { a: libStats.artists, k: tracks.length }),
            play: { active: !!albumSource, playing, scope: t('tabHeroScopeAlbum'), disabled: !albumsPlayable, onPlay: playRandomAlbum, onToggle: player.toggle },
          }))
        : null;
      /* 三十三期⑦：「我喜欢」tab 横幅——四宫格 = 最近添加的 4 首有封面的。
       * 三十六期：封面即播放键——「随机播放我喜欢」（队列 source 标 likes）；当前曲 ∈ 喜欢 → 暂停 / 继续 */
      const likesCovers = useMemo(() => likedTracks.filter((tr) => tr.coverUrl).slice(0, 4), [likedTracks]);
      const likesFirst = likedPlayable[0] || null;
      /* 三十三期④：曲库分段键——歌曲 / 专辑 / 歌单 / 我喜欢，四枚平级 */
      const segBtn = (key, label, icon) => h('button', {
        type: 'button', role: 'tab', className: cx('dshm-seg-btn', key !== 'songs' && key !== 'albums' && 'dshm-seg-btn-' + key, libTab === key && 'dshm-seg-btn-on'),
        'aria-selected': libTab === key, onClick: () => setLibTab(key),
      }, icon ? h(icon, { size: 12 }) : null, label);
      const coverStyle = { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' };
      if (libTab === 'playlists') {
        /* 三十三期：歌单子页（列表 ⇄ 详情都在 PlaylistsSection 内部）；三十六期：详情开合回报给曲库（导航层据此记住 / 退出这一层） */
        content = h(PlaylistsSection, { t, playlists, usePlaylists, player, usePlayer, tracks, likes, useLikes, openArtistPage, genWish, onGenWishDone, listMode, openWish, onOpenWishDone,
          onOpenIdChange: (id) => { playlistIdRef.current = id || null; reportLoc(); } });
      } else if (libTab === 'likes') {
        /* 三十三期④：「我喜欢」是第四个 tab——封面横幅 + 完整喜欢列表（曲目单 / 封面墙跟随形态键）。
         * 首数放工具条计数位（含后台找音源的旋转标），「入库 N 首」在横幅副标题里；搜索时只留结果列表。
         * 三十三期⑦：横幅换成四宫格骨架（最近添加的 4 首有封面的），不再依赖「前 3 首有封面」——以前前几首没入库/没封面时整条横幅会消失。 */
        const favsHead = searching || !likesFirst ? null : h('div', { className: 'dshm-tabhero' }, h(TabHero, {
            key: 'favs-hero', t, label: t('favsTitle'), covers: likesCovers,
            title: fmt(t('playlistGenSongs'), { n: likeItems.length }),
            sub: fmt(t('likesHeroSub'), { n: likedTracks.length }),
            play: { active: curInLikes, playing, scope: t('tabHeroScopeLikes'), onPlay: () => player.playAll(likedPlayable, { source: { kind: 'likes' } }), onToggle: player.toggle },
          }));
        /* §3.17：在线歌单——点开一张，整页换成这张歌单的曲目（滚到底自动取下一页）；
         * 没点开时在横幅下面给一排入口（搜索时不出现） */
        const onpl = searching || !online ? null : h(OnlinePlaylistsSection, { t, online, useOnline, onOpen: (pl) => online.openPlaylist(pl) });
        if (onlineOpen) {
          content = h('div', { className: 'dshm-list', ref: listRef, onScroll: (e) => {
            const el = (e && e.currentTarget) || null;
            if (el && online && typeof online.loadMore === 'function' && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) online.loadMore();
          } }, h(OnlinePlaylistView, { t, online, useOnline, player, usePlayer, likes, useLikes }));
        } else content = likeItems.length === 0
          ? h(EmptyState, {
              icon: h(IconHeart, { size: 28 }),
              title: t('likesEmptyTitle'), body: t('likesEmptyBody'),
            }, h('div', { className: 'dshm-state-actions' },
                likedSync ? h('button', {
                  type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
                  onClick: () => openSettings('liked'),
                }, h(IconImport, { size: 14 }), t('importBtn')) : null,
                h('button', {
                  type: 'button', className: cx('dshm-chipbtn', likedSync && 'dshm-chipbtn-plain'),
                  onClick: () => setLibTab('songs'),
                }, h(IconNote, { size: 14 }), t('goLibrary'))))
          : likedFiltered.length === 0
            ? h(EmptyState, {
                icon: h(IconSearch, { size: 28 }),
                title: '“' + query.trim() + '”', body: t('searchNoLocal'),
              })
            : listMode === 'wall'
              ? h('div', { className: 'dshm-list dshm-list-wall', ref: listRef },
                  favsHead, onpl,
                  h('div', { className: 'dshm-wall', role: 'list' },
                    likedFiltered.map((tr, i) => h(SongTile, {
                      key: tr.id || ('liked' + i), t, item: tr, likes, useLikes, noActs: true, heart: true,
                      off: !!tr.muted, offTitle: tr.muted ? t('favsCardMuted') : '',
                      isCurrent: currentId === tr.id, playing, onPlay: () => playLiked(tr), onToggle: player.toggle,
                    }))),
                  locatePill)
            : h('div', { className: 'dshm-list', ref: listRef },
                favsHead, onpl,
                likedFiltered.map((tr, i) => h(TrackRow, {
                  key: tr.id || ('liked' + i), track: tr, index: i,
                  isCurrent: currentId === tr.id, playing, muted: tr.muted,
                  onPlay: playLiked, onToggle: player.toggle, onOpenArtist: openArtistPage, likes, useLikes, t,
                  /* 行尾「入库」只给「导入且不在曲库」的条目（有 audioUrl 的已在曲库）；
                     已在曲库的行留同宽空位（addSlot），♥ / 👎 / 播放各列逐行对齐 */
                  addSlot: true,
                  add: tr.key ? addMap.get(tr.key) : null,
                  onAdd: download && !tr.inLibrary && !tr.audioUrl ? (tr2) => addMissing(tr2, { front: true }) : null,
                })),
                locatePill);
      } else if (status === 'loading' && tracks.length === 0) {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (status === 'error' && tracks.length === 0) {
        content = h(EmptyState, {
          icon: h(IconAlert, { size: 30 }), tone: 'error',
          title: t('loadError'),
          body: (error || '') + ' ' + t('scanFailedHint'),
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => library.load() }, t('retry')));
      } else if (status === 'ready' && tracks.length === 0 && likedMissing > 0) {
        /* 新用户主线：刚在设置里导入网易云 / QQ 音乐「我喜欢」→ 曲库仍是空的。导入只标 ♥，入库是独立动作，
         * 这里正是把下一步摆到正面的地方：主按钮直接入库一批（同「我喜欢」页头那条路），次按钮进完整列表逐首处理。 */
        content = h(EmptyState, {
          icon: h(IconHeart, { size: 30, style: { color: 'var(--dshm-love)' } }),
          title: t('emptyLikedTitle'), body: t('emptyLikedBody'),
        },
          h('div', { className: 'dshm-empty-ctas' },
            download ? ingestCta({ size: 14, primary: true }) : null,
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => setLibTab('likes'),
            }, h(IconQueue, { size: 14 }), t('libTabLikes')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => { if (searchRef.current) searchRef.current.focus(); },
            }, h(IconSearch, { size: 14 }), t('emptySearchCta'))));
      } else if (status === 'ready' && tracks.length === 0) {
        content = h(EmptyState, {
          icon: h(PluginLogo, { size: 44, alt: '' }),
          title: t('emptyLibraryTitle'), body: t('emptyLibraryBody'),
        },
          h('div', { className: 'dshm-empty-ctas' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              onClick: () => { if (searchRef.current) searchRef.current.focus(); },
            }, h(IconSearch, { size: 14 }), t('emptySearchCta')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn',
              onClick: () => library.rescan(),
            }, h(IconRefresh, { size: 14 }), t('emptyRescanCta')),
            /* Spotify 同步 / 导入喜欢列表 都在「设置」里 */
            h('button', {
              type: 'button', className: 'dshm-chipbtn', title: t('settingsHint'),
              onClick: () => openSettings('liked'),
            }, h(IconGear, { size: 14 }), t('settingsTitle'))),
          h('div', { className: 'dshm-empty-dirs' },
            h('div', { className: 'dshm-empty-dirs-head' }, t('emptyAddDirHint')),
            ['~/Music/dsh-music', '~/Music/spotify-liked', '~/Music/Music/Media.localized']
              .map((d) => h('code', { key: d, className: 'dshm-empty-dir' }, d)),
            h('div', { className: 'dshm-count' }, t('emptyDirNote'))));
      } else if (searching && searchState.status === 'loading') {
        content = h('div', { className: 'dshm-list' }, h(SkeletonRows));
      } else if (shownList.length === 0 && remoteList.length === 0) {
        content = h(EmptyState, {
          icon: h(IconSearch, { size: 28 }),
          title: query.trim() ? '“' + query.trim() + '”' : t('searchEmpty'),
          body: query.trim() ? t('searchNoLocal') : t('searchEmpty'),
        });
      } else if (libTab === 'albums' && openAlbum) {
        /* 专辑页：返回 · 大封面（= 播放 / 暂停 / 继续键）· 歌手 / 专辑名 / N 首 ·（单一歌手时）歌手名进歌手页 · 这张专辑的封面墙 */
        const at = openAlbum.tracks;
        const albumCur = !!(albumSource && albumSource.key === openAlbum.key); // 队列是不是从这张专辑来的
        content = h('div', { className: 'dshm-list dshm-list-albums', ref: listRef },
          h('div', { className: 'dshm-albpage' },
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-alb-back', title: t('albumBack'),
              onClick: () => setAlbumOpen(null),
            }, h(IconChevronLeft, { size: 14 }), t('albumBack')),
            h('div', { className: 'dshm-alb-hero' },
              /* 三十五期：大封面 = 播放键（页里唯一的播放入口，中心键常显）：队列来自这张专辑 → 暂停 / 继续；否则 从第一首播整张专辑，并打上专辑来源标 */
              h('button', {
                type: 'button', className: cx('dshm-alb-cover dshm-alb-cover-lg dshm-alb-hero-play', albumCur && 'dshm-song-current'),
                'data-on': albumCur && playing ? 'true' : undefined,
                'aria-label': albumCur ? (playing ? t('pause') : t('resume')) : t('playAlbum'),
                title: (albumCur ? (playing ? t('pause') : t('resume')) : t('playAlbum')) + ' · ' + albumLabel(openAlbum),
                disabled: !albumCur && at.length === 0,
                onClick: () => { if (albumCur) player.toggle(); else playAlbumFrom(openAlbum, 0); },
              },
                h(Thumb, { src: openAlbum.coverUrl, size: 120, glyph: h(IconDisc, { size: 36 }), style: coverStyle }),
                h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(albumCur && playing ? IconPause : IconPlay, { size: 22 })),
                albumCur && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
              h('div', { className: 'dshm-alb-text' },
                openAlbum.artists.length
                  ? h('span', { className: 'dshm-alb-kicker' }, openAlbum.artists.length === 1 ? openAlbum.artists[0] : fmt(t('albumVarious'), { n: openAlbum.artists.length }))
                  : null,
                h('h2', { className: 'dshm-alb-name' }, albumLabel(openAlbum)),
                h('span', { className: 'dshm-alb-sub' }, fmt(t('albumTracks'), { n: at.length })),
                /* 播放 / 暂停 / 继续 / 播放专辑 都在封面上；这里只剩次级动作：去歌手页 */
                openAlbum.artists.length === 1
                  ? h('div', { className: 'dshm-alb-acts' },
                      h('button', { type: 'button', className: 'dshm-chipbtn', title: t('artistOpen'), onClick: () => openArtistPage(openAlbum.artists[0]) },
                        h(IconNote, { size: 13 }), openAlbum.artists[0]))
                  : null)),
            wallTracks(at, (tr) => playAlbumFrom(openAlbum, Math.max(0, at.indexOf(tr)))),
          ),
          locatePill);
      } else if (libTab === 'albums') {
        content = h('div', { className: 'dshm-list dshm-list-albums', ref: listRef },
          albumHead,
          albumsShown.length
            ? h('div', { className: 'dshm-albums', role: 'list' },
                /* 三十五期：专辑 tile 与歌单 tile 同形态——封面 / 文字进专辑页，封面正中常显的键 = 播放专辑 / 暂停 / 继续（在播看队列来源标） */
                albumsShown.map((a) => h(AlbumTile, {
                  key: a.key, t, a, label: albumLabel(a), sub: albumSub(a),
                  isCurrent: !!(albumSource && albumSource.key === a.key), playing,
                  onPlay: () => playAlbumFrom(a, 0), onToggle: player.toggle, onOpen: () => setAlbumOpen(a.key),
                })))
            : h(EmptyState, { icon: h(IconDisc, { size: 28 }), title: '“' + query.trim() + '”', body: t('searchNoLocal') }),
          locatePill);
      } else if (listMode === 'wall') {
        content = h('div', { className: 'dshm-list dshm-list-wall', ref: listRef },
          libHead,
          wallTracks(shownList, playFromFiltered),
          remoteList.length > 0
            ? h('section', null,
                h('div', { className: 'dshm-group-head' },
                  h(IconSearch, { size: 14 }),
                  h('span', { className: 'dshm-ellipsis' }, t('searchWebTitle')),
                  h('span', { className: 'dshm-group-count' }, remoteList.length + ' ' + t('tracksUnit'))),
                remoteList.map((item, i) => RemoteRow(item, i)))
            : null,
          locatePill);
      } else {
        content = h('div', { className: 'dshm-list', ref: listRef },
          libHead,
          shownList.map((tr, i) => renderRow(tr, i)),
          remoteList.length > 0
            ? h('section', null,
                h('div', { className: 'dshm-group-head' },
                  h(IconSearch, { size: 14 }),
                  h('span', { className: 'dshm-ellipsis' }, t('searchWebTitle')),
                  h('span', { className: 'dshm-group-count' }, remoteList.length + ' ' + t('tracksUnit'))),
                remoteList.map((item, i) => RemoteRow(item, i)))
            : null,
          shownList.length === 0 && remoteList.length > 0 && searching
            ? h('div', { className: 'dshm-lyrics-hint', style: { padding: '4px 8px' } }, t('searchNoLocal'))
            : null,
          locatePill);
      }

      return h(React.Fragment, null,
        sync ? h(SyncPanel, { t, sync, useSync }) : null,
        rowError ? h('div', { className: 'dshm-errorline', role: 'alert', style: { margin: '8px 24px 0' } }, rowError) : null,
        /* 三十三期④：「我喜欢」卡片架不再是曲库首页的架子，整体搬进第四个 tab（见上面 libTab === 'likes' 分支） */
        /* 三十三期④：四个 tab 共用一条 ListBar：分段键 · 搜索 · 计数 · 入库 N 首（只在我喜欢）· 模式键 · 封面键。
         * 主动作簇贴右缘；歌单 tab 的首数在自己的内容区里（在播的是哪张说在工具条提示里），计数位留空。
         * 三十五期②：播放键整体退场——歌曲 tab 右端那枚「播放全部」与页头横幅「随机播放」是同一个 player.playAll（随机起播），且每个 tile 的封面正中已有播放键；三态（暂停 / 继续）由当前行 / 当前 tile 的键和迷你条承担。
         * 「喜欢列表同步」齿轮不在这里（与顶栏设置重复，从设置页「喜欢列表同步」一节进）。 */
        h(ListBar, {
          t, query, setQuery, searchRef, mode, player, now: nowKey, listMode: libTab === 'albums' ? undefined : listMode, onToggleListMode: setListMode,
          syncRunning: !!(sync && syncState === 'running'),
          onSyncClick: () => openSettings('liked'),
          count: libTab === 'playlists'
            ? null
            : libTab === 'likes'
              /* 「我喜欢」：N 首 + 后台找音源的旋转小图标（进度放进 tooltip），与原页头一致 */
              ? (query
                ? fmt(t('searchMatchedCount'), { shown: likedFiltered.length, total: likeItems.length })
                : h(React.Fragment, null,
                    likeItems.length + ' ' + t('tracksUnit'),
                    scanRunning
                      ? h('span', {
                        className: 'dshm-count-spin', role: 'status', 'aria-live': 'polite',
                        title: fmt(t('scanProgress'), { done: likesScan.done || 0, total: (likesScan.done || 0) + (likesScan.pending || 0), found: likesScan.found || 0 }) + ' · ' + t('scanHint'),
                      }, h(IconRefresh, { size: 11, className: 'dshm-spin' }))
                      : null))
              : (query || (busy && tracks.length === 0)
                ? (busy && tracks.length === 0 ? t('rescanning')
                  : fmt(t('searchMatchedCount'), { shown: shownList.length, total: tracks.length }))
                : tracks.length ? tracks.length + ' ' + t('tracksUnit') : null),
          leading: h('div', { className: 'dshm-seg', role: 'tablist', 'aria-label': t('tabLibrary') },
            segBtn('songs', t('libSongs')),
            segBtn('albums', t('libAlbums')),
            segBtn('playlists', t('libPlaylists'), IconSparkles),
            segBtn('likes', t('libTabLikes'), IconHeart)),
          before: libTab === 'likes' && (likedMissing > 0 || pipelineRunning) && download && ingest ? ingestCta({ size: 12, quiet: true }) : null,
        }),
        playNotice
          ? h('div', { className: 'dshm-mode-hint', style: { margin: '0 20px 6px', textAlign: 'right' }, role: 'status' }, playNotice)
          : null,
        content,
        picker ? h(MatchPicker, { t, picker, busy: picking, onPick: pickCandidate, onCancel: () => setPicker(null) }) : null);
    }

    /* ================================================================
     * 10. Now-playing view — hero + transport + queue
     * ================================================================ */
    function NowPlayingView({ t, player, lyrics, usePlayer, useLyrics, openView, openArtistPage, artistImages, useArtistImages, likes, useLikes, rightTabWish, fixWish, onFixWishDone, openSource, coverAccent }) {
      const track = usePlayer((s) => s.track);
      const playing = usePlayer((s) => s.playing);
      const resumable = usePlayer((s) => s.resumable); /* §3.2：摆回来的那一首，播放键叫「继续播放」 */
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const volume = usePlayer((s) => s.volume);
      const muted = usePlayer((s) => s.muted);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const error = usePlayer((s) => s.error);
      const queue = usePlayer((s) => s.queue);
      const queueIndex = usePlayer((s) => s.queueIndex);
      const src = usePlayer((s) => s.source || null); // 队列来自哪张列表：playlist | likes | null（曲库行 / 专辑 / 歌手页…）
      const trackId = track ? track.id : null;
      const lyrSnap = useLyrics((s) => (trackId && s.trackId === trackId ? s : null));
      /* §3.13：封面取到了主色 → 这一页的染色层和进度 / 音量条跟封面走；取不到回主题品牌色 */
      const coverAccentColor = useCoverAccent(coverAccent, track ? track.coverUrl : null);
      const [rightTab, setRightTab] = useState(null);
      const [fixOpen, setFixOpen] = useState(false);
      useEffect(() => { setRightTab(null); setFixOpen(false); }, [trackId]);
      /* 0.8.23：播放栏 / 迷你条 ··· 的「歌词不对」入口把人带到这里——愿望只消费一次，弹窗直接打开 */
      useEffect(() => {
        if (!fixWish || !trackId) return;
        setFixOpen(true);
        if (onFixWishDone) onFixWishDone();
      }, [fixWish, trackId]);
      useEffect(() => { if (trackId) lyrics.load(trackId); }, [trackId, lyrics]);

      if (!track) {
        return h(EmptyState, {
          icon: h(PluginLogo, { size: 44, alt: '' }),
          title: t('noTrackTitle'), body: t('noTrackBody'),
        }, h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: () => openView('library') }, h(IconNote, { size: 14 }), t('goLibrary')));
      }

      const frac = duration > 0 ? position / duration : 0;
      const RepeatIcon = repeat === 'one' ? IconRepeatOne : IconRepeat;
      const repeatLabel = repeat === 'one' ? t('repeatOne') : repeat === 'all' ? t('repeatAll') : t('repeatOff');
      const lyricsEmpty = !!(lyrSnap && lyrSnap.status === 'ready'
        && (!lyrSnap.data || lyrSnap.data.source === 'none' || lyrSnap.data.source === 'instrumental'
          || lyrSnap.data.instrumental || (!lyrSnap.data.synced && !lyrSnap.data.plain)));
      const lyricsInstrumental = !!(lyrSnap && lyrSnap.data && (lyrSnap.data.instrumental || lyrSnap.data.source === 'instrumental'));
      const activeRightTab = rightTab || rightTabWish || (lyricsEmpty ? 'queue' : 'lyrics');

      const sourceName = nowSourceLabel(track, t);
      return h('div', {
        className: 'dshm-now', 'data-dshm-ac': coverAccentColor ? 'on' : undefined,
        style: coverAccentColor ? { '--dshm-ac': coverAccentColor } : undefined,
      },
        h('div', { className: 'dshm-now-tint', 'aria-hidden': true }),
        track.coverUrl ? h('div', {
          className: 'dshm-now-glow', 'aria-hidden': true,
          style: { backgroundImage: 'url("' + imgUrl(track.coverUrl) + '")' },
        }) : null,
        h('div', { className: 'dshm-now-stage' },
          /* 左栏：封面 + 标题 + 控台。粘滞垂直居中，宽屏下像一台独立的唱机。 */
          h('div', { className: 'dshm-now-side' },
            h('div', { className: 'dshm-now-hero' },
              h(Cover, { track, className: 'dshm-now-cover' }),
              h('div', { className: 'dshm-now-meta' },
                /* 三十三期④：「正在播的是哪张列表」说在这里（标准位置），点一下回到那张列表；曲库行 / 专辑 / 歌手页来的队列没有这张「列表」，不显示 */
                sourceName || (src && (src.kind === 'playlist' || src.kind === 'online' || src.kind === 'likes' || src.kind === 'album'))
                  ? h('div', { className: 'dshm-now-chips' },
                    sourceName ? h('span', { className: 'dshm-source-chip' }, h(IconDisc, { size: 12 }), sourceName) : null,
                    /* 三十五期：从专辑墙 / 专辑页起的队列——专辑没有「从这里打开」的通路（专辑页由曲库内部状态打开），所以只说不跳 */
                    src && src.kind === 'album'
                      ? h('span', { className: 'dshm-source-chip' }, h(IconDisc, { size: 12 }), fmt(t('nowFromAlbum'), { title: src.name || t('albumNone') }))
                      : null,
                    src && (src.kind === 'playlist' || src.kind === 'online')
                      ? h('button', { type: 'button', className: 'dshm-source-chip dshm-source-chip-from', title: t('playlistOpen'), 'aria-label': t('playlistOpen') + ' · ' + (src.title || ''), onClick: () => openSource(src) },
                        h(IconQueue, { size: 12 }), fmt(t('nowFromPlaylist'), { title: src.title || t('untitled') }))
                      : src && src.kind === 'likes'
                        ? h('button', { type: 'button', className: 'dshm-source-chip dshm-source-chip-from', title: t('favsTitle'), 'aria-label': t('favsTitle'), onClick: () => openSource(src) },
                          h(IconHeart, { size: 12 }), t('nowFromLikes'))
                        : null)
                  : null,
                h('h2', { className: 'dshm-now-title' }, track.title || t('untitled')),
                h('p', { className: 'dshm-now-sub dshm-ellipsis' },
                  h('button', {
                    type: 'button', className: 'dshm-artist-btn',
                    title: t('artistOpen'), 'aria-label': t('artistOpen'),
                    onClick: () => openArtistPage(track.artist || ''),
                  },
                    h(ArtistAvatar, { name: track.artist || '', size: 18, service: artistImages, useArtistImages }),
                    h('span', null, track.artist || t('unknownArtist'))),
                  track.album ? ' · ' + track.album : ''),
                error ? h(PlayError, { t, player, usePlayer, icon: h(IconAlert, { size: 15 }) }) : null,
                h('div', { className: 'dshm-seekrow' },
                  h('span', { className: 'dshm-time' }, formatTime(position)),
                  h(Slider, {
                    value: frac, label: t('seekLabel'), disabled: !(duration > 0),
                    onChange: (f) => player.seek(f * duration),
                  }),
                  h('span', { className: 'dshm-time dshm-time-end' }, formatTime(duration))),
                /* ♥ / 👎 收进控制条右端：与播放键同属「对这首歌的态度」，不再单独悬一枚白药丸 */
                h('div', { className: 'dshm-transport' },
                  h(IconButton, {
                    label: mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
                    className: cx((shuffle || repeat === 'one') && 'dshm-iconbtn-active'),
                    onClick: () => player.cycleMode(),
                  }, h(mode.icon, { size: 17 })),
                  h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 20 })),
                  h('button', {
                    type: 'button', className: 'dshm-playbtn',
                    'aria-label': playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
                    onClick: () => player.toggle(),
                  }, h(playing ? IconPause : IconPlay, { size: 22 })),
                  h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 20 })),
                  likes ? h('div', { className: 'dshm-now-actions', role: 'group', 'aria-label': t('nowLikesLabel') },
                    h(LikeButton, { t, item: track, likes, useLikes, size: 17, className: 'dshm-now-like' }),
                    h(DislikeButton, { t, item: track, likes, useLikes, size: 17, className: 'dshm-now-like' })) : null),
                h('div', { className: 'dshm-volumerow' },
                  h(IconButton, { label: muted ? t('unmute') : t('mute'), onClick: () => player.toggleMute() },
                    h(muted || volume === 0 ? IconMute : IconVolume, { size: 17 })),
                  h(Slider, { value: muted ? 0 : volume, label: t('volume'), onChange: (f) => player.setVolume(f) }),
                  h('span', { className: 'dshm-volume-pct' }, Math.round((muted ? 0 : volume) * 100) + '%'))))),
          /* 右栏：轻量切换「歌词 / 接下来播放」，让歌词独占全高呼吸；无歌词时自动切到队列 */
          h('div', { className: 'dshm-now-main' },
            h('div', { className: 'dshm-now-tabs', role: 'tablist', 'aria-label': t('tabNow') },
              h('button', {
                type: 'button', role: 'tab', className: 'dshm-now-tab',
                'aria-selected': activeRightTab === 'lyrics',
                onClick: () => setRightTab('lyrics'),
              }, h(IconNote, { size: 13 }), t('lyricsTitle')),
              h('button', {
                type: 'button', role: 'tab', className: 'dshm-now-tab',
                'aria-selected': activeRightTab === 'queue',
                onClick: () => setRightTab('queue'),
              }, h(IconQueue, { size: 13 }), t('tabNowQueue'), h('span', { className: 'dshm-count' }, String(queue.length)))),
            activeRightTab === 'lyrics'
              ? h(LyricsPanel, { t, lyrics, player, useLyrics, usePlayer, bare: true })
              : h('div', { className: 'dshm-queue' },
                  /* 0.8.23：无歌词自动切到队列时，修正入口不能跟着藏起来——队列顶上留一条「没找到歌词 · 重新查找 / 手动贴歌词」 */
                  lyricsEmpty && lyrSnap.data
                    ? h('div', { className: 'dshm-lyrics-emptybar', role: 'note' },
                        h('span', { className: 'dshm-ellipsis' }, lyricsInstrumental ? t('lyricsInstrumental') : (lyrSnap.data.message || t('lyricsNotFound'))),
                        h('div', { className: 'dshm-lyricsfix-row' },
                          lyricsInstrumental ? null : h('button', {
                            type: 'button', className: 'dshm-chipbtn', onClick: () => lyrics.load(trackId, { force: true }),
                          }, t('lyricsSearchAgain')),
                          h('button', {
                            type: 'button', className: 'dshm-chipbtn', onClick: () => setFixOpen(true),
                          }, lyricsInstrumental ? t('lyricsFixNotInstrumental') : t('lyricsFixManualEntry'))))
                    : null,
                  queue.length === 0
                    ? h('div', { className: 'dshm-state-body', style: { padding: '12px 8px' } }, t('queueEmpty'))
                    : h('div', { className: 'dshm-queue-list' },
                        queue.map((tr, i) => h(TrackRow, {
                          key: (tr.id || '') + ':' + i, track: tr, index: i,
                          isCurrent: i === queueIndex, playing: playing && i === queueIndex,
                          onPlay: (_tr, idx) => player.jumpTo(idx), onToggle: player.toggle, onOpenArtist: openArtistPage, t,
                          /* §3.4：正在放的那行没有「下一首播放」，已经是末行的不出「移到末尾」 */
                          queueCtl: {
                            onNext: i !== queueIndex ? () => player.playQueueNext(i) : null,
                            onEnd: i !== queue.length - 1 ? () => player.moveInQueue(i, queue.length - 1) : null,
                            onRemove: () => player.removeFromQueue(i),
                          },
                        }))))),
          /* 同一首歌的歌词修正弹窗（队列顶上的入口也能打开） */
          fixOpen && track ? portalToBody(h(LyricsFixDialog, { t, track, lyrics, current: lyrSnap ? lyrSnap.data : null, onClose: () => setFixOpen(false) })) : null));
    }

    /* ================================================================
     * 11. Recommendations view (S3 live): batch cards + download queue
     * ================================================================ */
    /* V3 helpers: shared play-or-preview flow (preview never enters the
     * library; only ♥-like downloads it — the Host handles that on like). */
    function playSong(item, player, tracks, preview, setNotice, t, warm) {
      const local = (item.trackId && tracks.find((tr) => tr.id === item.trackId))
        || tracks.find((tr) =>
          normalizeZh(tr.artist) === normalizeZh(item.artist) &&
          normalizeZh(tr.title) === normalizeZh(item.title));
      if (local) {
        setNotice('');
        player.playTracks([local], 0);
        return;
      }
      /* 0.8.29 取流对齐：有平台导入 id 的条目 → warm.playOne 内部先问平台要临时地址
       * 直接开播（mark 同步、浮层立即可见）；平台无流 → 继续既有的核实 / 预热 / 试听流程。 */
      const hasSources = item && item.sources && typeof item.sources === 'object' && Object.keys(item.sources).length > 0;
      if (!item.verification && !hasSources) { setNotice(t('previewNoVerify')); return; }
      if (warm) {
        /* 十期②：该行 ▶ 变转圈直到缓存就绪；其他预热运行中则提示稍候。 */
        warm.playOne(item).then((res) => {
          if (res && res.busy) setNotice(t('previewBusy'));
          else if (res && res.error) setNotice(previewNotice(t, res.error));
        });
        return;
      }
      setNotice(t('previewLoading'));
      preview.start(item, (res) => {
        if (res.error) { setNotice(previewNotice(t, res.error)); return; }
        setNotice('');
        player.playTracks([{
          id: 'preview:' + likeKey(item),
          title: item.title, artist: item.artist, album: item.album,
          coverUrl: item.coverUrl || null, audioUrl: res.audioUrl, duration: null,
        }], 0);
      });
    }

    /* Image URL: external absolute URLs pass through; root-absolute Host paths
     * resolve against the document base. */
    function imgUrl(url) {
      return /^https?:\/\//i.test(String(url || '')) ? url : resolveUrl(url);
    }

    /* Square/round image with a graceful glyph fallback (no broken icons). */
    function Thumb({ src, size, round, glyph, style, className }) {
      const [failed, setFailed] = useState(false);
      const s = size || 38;
      const box = {
        width: s, height: s,
        borderRadius: round ? '50%' : 8,
        flex: 'none',
        ...style,
      };
      if (src && !failed) {
        return h('div', { className: cx('dshm-tile', className), style: box },
          h('img', {
            src: imgUrl(src), alt: '', loading: 'lazy', draggable: false,
            onError: () => setFailed(true),
          }));
      }
      /* 三十三期②：glyph 可以是图标组件，也可以是已建好的元素（专辑页传的是 h(IconDisc, …)）；
         元素不能再当 type 传给 h()——真 React 会报 #130（Element type invalid: got object）。 */
      const g = glyph || IconNote;
      return h('div', { className: cx('dshm-tile', className), style: box },
        typeof g === 'function' ? h(g, { size: Math.max(12, Math.round(s * 0.4)) }) : g);
    }

    /* Small round artist portrait: one shared batch lookup with a glyph fallback. */
    function ArtistAvatar({ name, size, service, useArtistImages }) {
      const key = normalizeZh(name).trim();
      const url = useArtistImages((s) => (key ? s.images[key] : null));
      useEffect(() => { if (name) service.request(name); }, [name]);
      return h(Thumb, { src: url || null, size: size || 20, round: true, glyph: IconNote });
    }

    /* 十期②：一行的缓存转圈态由 warm store 驱动（整栏播放时整栏一起转）。
     * 三十期：行自己也要把 warm 的状态说出来（不能只靠右下角浮层）——和浮层同一份数据：
     *   pending 里的行 → queued（整栏播放还没轮到）或 loading；rows 里留 12 秒的 error 行 → 这一行保持失败态。
     * 两个选择器都只返回字符串（原始值相等就不重渲染）；hooks 不做条件调用。
     * 三十二期：抽成 hook，推荐的行（SongRow）和封面墙的 tile（SongTile）共用。 */
    function useWarmState(item, warm, useWarm, t) {
      const key = item ? likeKey(item) : '';
      const warmState = warm && useWarm ? useWarm((st) => {
        const row = (st.rows || []).find((r) => r && r.key === key);
        if (st.pending && st.pending[key]) return row && row.status === 'queued' ? 'queued' : 'loading';
        return row ? row.status : null;
      }) : null;
      const failNote = warm && useWarm ? useWarm((st) => {
        const row = (st.rows || []).find((r) => r && r.key === key);
        return row && row.status === 'error' && row.note ? String(row.note) : '';
      }) : '';
      const pending = warmState === 'loading' || warmState === 'queued';
      const failed = warmState === 'error';
      const pendingLabel = warmState === 'queued' ? t('previewQueued') : t('previewLoading');
      const failLabel = previewNotice(t, failNote);
      /* 行里只有 ~100px 宽：准备中用短句（previewRowLoading），完整的「请稍候」留给按钮 title / 无障碍名。 */
      const statusText = pending ? (warmState === 'queued' ? t('previewQueued') : t('previewRowLoading')) : (failed ? failLabel : '');
      return { key, pending, failed, pendingLabel, failLabel, statusText };
    }

    function SongRow({ t, item, likes, useLikes, onPlay, onToggle, onOpenArtist, isCurrent, playing, showReason, warm, useWarm }) {
      const liked = useLikes((st) => !!st.keys[likeKey(item)]);
      /* 十期② / 三十期：这一行的缓存状态（转圈、排队、失败提示）来自 warm store，见 useWarmState。 */
      const { pending, failed, pendingLabel, failLabel, statusText } = useWarmState(item, warm, useWarm, t);
      const playLabel = pending ? pendingLabel : failed ? failLabel : (isCurrent && playing ? t('pause') : t('previewLabel'));
      /* 二十八期：点歌除了原来的提示，被点的这一行也要闪一下（见 flashRow）；连点同一行会重播。 */
      const handleRowPlay = (e) => {
        flashRow(e);
        if (isCurrent && onToggle) onToggle();
        else onPlay(item);
      };
      /* 播放键隐入封面：整行不再以实心黑圆结尾，封面 hover / 当前播放时才浮出播放标。 */
      return h('div', { className: cx('dshm-srow', isCurrent && 'dshm-row-current', pending && 'dshm-srow-busy', failed && 'dshm-srow-fail') },
        h('button', {
          type: 'button', className: cx('dshm-playcover', pending && 'dshm-playround-busy'),
          'data-on': isCurrent && playing ? 'true' : undefined,
          'data-state': pending ? 'busy' : failed ? 'error' : undefined,
          'aria-label': playLabel,
          'aria-busy': pending ? 'true' : undefined,
          disabled: !!pending,
          title: playLabel,
          onClick: handleRowPlay,
        },
          h(Thumb, { src: item.coverUrl, size: 40 }),
          pending
            ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
            : h('span', { className: 'dshm-playcover-ico', 'aria-hidden': true }, h(failed ? IconAlert : isCurrent && playing ? IconPause : IconPlay, { size: 16 }))),
        h('div', {
          className: 'dshm-srow-main', role: 'group',
          'aria-label': (item.title || t('untitled')) + (item.artist ? ' · ' + item.artist : ''),
          onClick: handleRowPlay,
        },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, item.title || t('untitled')),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' },
            onOpenArtist && item.artist
              ? h('button', {
                  type: 'button', className: 'dshm-srow-artist',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'),
                  onClick: (e) => { e.stopPropagation(); onOpenArtist(item.artist); },
                }, item.artist)
              : (item.artist || t('unknownArtist')),
            item.album ? ' · ' + item.album : ''),
          showReason && item.reason || statusText
            ? h('span', { className: 'dshm-srow-slot' },
                showReason && item.reason
                  ? h('span', { className: 'dshm-srow-reason', style: statusText ? { visibility: 'hidden' } : undefined }, item.reason)
                  : null,
                statusText ? h('span', { className: 'dshm-srow-status', title: statusText }, statusText) : null)
            : null),
        h('span', { className: 'dshm-srow-tail' },
          h('button', {
            type: 'button',
            className: cx('dshm-like-btn', liked && 'dshm-like-btn-on'),
            'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
            'aria-pressed': !!liked,
            title: liked ? t('likedBtn') : t('likeBtn'),
            onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
          }, h(IconHeart, { size: 15, style: liked ? { fill: 'currentColor' } : undefined })),
          likes ? h(DislikeButton, { t, item, likes, useLikes }) : null));
    }

    /* 三十二期：封面墙的 tile——推荐页 / 搜风格结果 / 歌手页歌曲共用。
     * 封面即按钮（点 = 从这首起播整列；缓存中转圈、失败 ⚠ 可重试），下面一行歌名 + 歌手；
     * ♥ / 👎 悬停浮在封面右上，正在播放 = 品牌色环 + 左下角均衡器；探索类推荐在左上角挂场景标签。 */
    function SongTile({ t, item, likes, useLikes, onPlay, onToggle, onOpenArtist, isCurrent, playing, warm, useWarm, tag, noActs, heart, off, offTitle }) {
      const liked = useLikes((st) => !!st.keys[likeKey(item)]);
      const { pending, failed, pendingLabel, failLabel, statusText } = useWarmState(item, warm, useWarm, t);
      const playLabel = pending ? pendingLabel : failed ? failLabel : (isCurrent && playing ? t('pause') : t('previewLabel'));
      const fullName = (item.title || t('untitled')) + (item.artist ? ' · ' + item.artist : '') + (item.album ? ' · ' + item.album : '');
      const handlePlay = (e) => {
        flashRow(e);
        if (isCurrent && onToggle) onToggle();
        else onPlay(item);
      };
      return h('div', {
        className: cx('dshm-song', isCurrent && 'dshm-song-current', pending && 'dshm-song-busy', failed && 'dshm-song-fail', off && 'dshm-favcard-off'),
        role: 'listitem', 'aria-current': isCurrent ? 'true' : undefined,
      },
        h('button', {
          type: 'button', className: cx('dshm-song-cover', pending && 'dshm-playround-busy'),
          'data-on': isCurrent && playing ? 'true' : undefined,
          'data-state': pending ? 'busy' : failed ? 'error' : undefined,
          'aria-label': playLabel, 'aria-busy': pending ? 'true' : undefined,
          disabled: !!pending, title: (off && offTitle ? offTitle + ' · ' : '') + playLabel + ' · ' + fullName,
          onClick: handlePlay,
        },
          h(Thumb, { src: item.coverUrl, size: 120, glyph: IconNote, style: { width: '100%', height: '100%', borderRadius: 0, border: 0, background: 'transparent' } }),
          tag && !pending && !failed ? h('span', { className: 'dshm-song-tag' }, tag) : null,
          pending
            ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
            : h('span', { className: 'dshm-song-ico', 'aria-hidden': true }, h(failed ? IconAlert : isCurrent && playing ? IconPause : IconPlay, { size: 18 })),
          isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
        h('div', { className: 'dshm-song-text', role: 'group', 'aria-label': fullName, onClick: handlePlay },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, item.title || t('untitled')),
          h('span', { className: 'dshm-srow-sub dshm-ellipsis' },
            onOpenArtist && item.artist
              ? h('button', {
                  type: 'button', className: 'dshm-srow-artist',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'),
                  onClick: (e) => { e.stopPropagation(); onOpenArtist(item.artist); },
                }, item.artist)
              : (item.artist || t('unknownArtist'))),
          statusText ? h('span', { className: 'dshm-song-status', title: statusText }, statusText) : null),
        /* noActs：曲库首页「我喜欢」墙不放 ♥/👎（整面都是已喜欢），只在右上角挂一枚小红心 */
        noActs
          ? (heart ? h('span', { className: 'dshm-song-heart', 'aria-hidden': true }, h(IconHeart, { size: 12, style: { fill: 'currentColor' } })) : null)
          : h('span', { className: 'dshm-song-acts' },
          h('button', {
            type: 'button',
            className: cx('dshm-like-btn', liked && 'dshm-like-btn-on'),
            'aria-label': liked ? t('unlikeBtn') : t('likeBtn'),
            'aria-pressed': !!liked,
            title: liked ? t('likedBtn') : t('likeBtn'),
            onClick: (e) => { e.stopPropagation(); likes.toggle(item, !liked); },
          }, h(IconHeart, { size: 14, style: liked ? { fill: 'currentColor' } : undefined })),
          likes ? h(DislikeButton, { t, item, likes, useLikes, size: 14 }) : null));
    }

    /* 一面墙：role=list 的网格，tagOf 给探索类推荐挂场景标签；isCurrent 可传函数（按 item 判断当前播放）。 */
    function SongWall({ items, tagOf, isCurrent, ...rest }) {
      return h('div', { className: 'dshm-wall', role: 'list' },
        (items || []).map((it, i) => h(SongTile, {
          key: (it.platform && it.platform.id) || likeKey(it) + ':' + i,
          item: it, tag: tagOf ? tagOf(it) : null, isCurrent: typeof isCurrent === 'function' ? isCurrent(it) : isCurrent, ...rest,
        })));
    }

    /* 歌手头像卡：圆头像 + 名字（+ 流派提示），点开进歌手页。 */
    function ArtistCard({ a, onOpen, t }) {
      const name = (a && a.name) || '';
      return h('div', { className: 'dshm-ava', role: 'listitem' },
        h('button', { type: 'button', className: 'dshm-ava-btn', title: t('artistOpen'), 'aria-label': t('artistOpen') + ' ' + name, onClick: () => onOpen(name) },
          h(Thumb, { src: a.imageUrl, size: 76, round: true, glyph: IconNote }),
          h('span', { className: 'dshm-ava-name dshm-ellipsis' }, name || t('unknownArtist')),
          a.genreHint ? h('span', { className: 'dshm-ava-hint dshm-ellipsis' }, a.genreHint) : null));
    }

    /* 区头 / 组头：沿用栏目头（dshm-col-title / -count / -actions）的字号与间距，墙的分组头带一条细线和「播放这组」。 */
    function SecHead({ icon, title, count, actions }) {
      return h('div', { className: 'dshm-sec-head' },
        h('div', { className: 'dshm-col-title' }, icon ? h(icon, { size: 14 }) : null, title),
        count != null ? h('span', { className: 'dshm-col-count' }, count) : null,
        actions && actions.length ? h('div', { className: 'dshm-col-actions' }, ...actions) : null);
    }

    function GroupHead({ name, count, onPlay, playLabel }) {
      return h('div', { className: 'dshm-ghead' },
        h('span', { className: 'dshm-ghead-name' }, name),
        h('span', { className: 'dshm-gcount' }, count),
        h('span', { className: 'dshm-grule', 'aria-hidden': true }),
        onPlay ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-col-play dshm-ghead-play', title: playLabel, 'aria-label': playLabel + ' · ' + name, onClick: onPlay }, h(IconPlay, { size: 13 })) : null);
    }

    /* 推荐理由 → 分组：相近推荐按「你常听的种子歌手」归组，探索推荐单独一组并带场景标签，意外之喜一组，其余兜底。 */
    function whyOf(it) {
      const reason = String((it && it.reason) || '');
      let m = reason.match(/常听\s*(.+?)，/) || reason.match(/与您常听的\s*(.+?)\s*曲风相近/);
      if (m && m[1]) return { kind: 'seed', seed: m[1].trim() };
      m = reason.match(/探索·[^：:]*[：:]\s*试试\s*(.+?)\s*——/);
      if (m && m[1]) return { kind: 'explore', tag: m[1].trim() };
      if (/意外之喜/.test(reason)) return { kind: 'surprise' };
      return { kind: 'more' };
    }

    function groupToday(list, t) {
      const groups = [];
      const byId = new Map();
      (list || []).forEach((it) => {
        const w = whyOf(it);
        let id = w.kind, name = '', tag = null;
        if (w.kind === 'seed') { id = 'seed:' + w.seed; name = fmt(t('groupBecause'), { seed: w.seed }); }
        else if (w.kind === 'explore') { id = 'explore'; name = t('groupExplore'); tag = w.tag; }
        else if (w.kind === 'surprise') { id = 'surprise'; name = t('groupSurprise'); }
        else name = t('groupMore');
        let g = byId.get(id);
        if (!g) { g = { id, kind: w.kind, name, items: [], explore: w.kind === 'explore' }; byId.set(id, g); groups.push(g); }
        g.items.push(it);
      });
      return groups;
    }

    /* 三十二期：主打横幅——今天最值得先听的一首（优先「意外之喜」，其次第一首有封面的），
     * 模糊封面做底、深色蒙版上放白字；右侧一张「今天这 N 首」的小目录，点哪组就滚到哪组。
     * 歌单太少（< 3 首）时不做横幅，让 tile 直接出场。 */
    function RecoHero({ t, item, groupName, groups, total, freshCount, artistCount, onPlay, onPlayAll, refresh, onJump, dateLabel, kicker, compact, isCurrent, playing, busy }) {
      /* kicker 不传就是「今日推荐 · 日期」；曲库首页「我喜欢」横幅传自己的 */
      const kickerText = kicker || (t('colToday') + (dateLabel ? ' · ' + dateLabel : ''));
      return h('section', { className: cx('dshm-hero', compact && 'dshm-hero-compact'), 'aria-label': kickerText },
        h('div', { className: 'dshm-hero-bg', style: item.coverUrl ? { backgroundImage: 'url("' + imgUrl(item.coverUrl) + '")' } : undefined, 'aria-hidden': true }),
        h('div', { className: 'dshm-hero-in' },
          /* 主打那首正在播放时（曲库首页的「我喜欢」横幅会碰到）：封面上挂白环 + 均衡器 */
          h('div', { className: cx('dshm-hero-cover', isCurrent && playing && 'dshm-hero-cover-current') },
            h(Thumb, { src: item.coverUrl, glyph: IconNote, style: { width: '100%', height: '100%', borderRadius: 14 } }),
            isCurrent && playing ? h('span', { className: 'dshm-song-eq', 'aria-hidden': true }, h('span', { className: 'dshm-eq dshm-eq-on' }, h('i'), h('i'), h('i'))) : null),
          h('div', { className: 'dshm-hero-text' },
            h('span', { className: 'dshm-hero-kicker' }, kickerText),
            h('h2', { className: 'dshm-hero-title' }, item.title || t('untitled')),
            h('span', { className: 'dshm-hero-sub' }, [item.artist, item.album].filter(Boolean).join(' · ')),
            groupName ? h('span', { className: 'dshm-hero-why' }, groupName) : null,
          /* 按钮组挂在文字块下面（竖排），不与标题抢一行 */
          h('div', { className: 'dshm-hero-acts' },
            /* busy = useWarmState 的结果：预热中转圈并禁用；失败变 ⚠（仍可点 = 重试），和 tile 同一套 */
            h('button', {
              type: 'button',
              className: cx('dshm-chipbtn dshm-hero-play', busy && busy.pending && 'dshm-chipbtn-busy', busy && busy.failed && 'dshm-hero-play-fail'),
              disabled: !!(busy && busy.pending), 'aria-busy': busy && busy.pending ? 'true' : undefined,
              title: busy && busy.pending ? busy.pendingLabel : busy && busy.failed ? busy.failLabel : t('heroPlay'),
              onClick: () => onPlay(item),
            }, busy && busy.pending ? h('span', { className: 'dshm-spin', 'aria-hidden': true }) : busy && busy.failed ? h(IconAlert, { size: 13 }) : h(IconPlay, { size: 13 }), t('heroPlay')),
            h('button', { type: 'button', className: 'dshm-chipbtn dshm-hero-ghost', onClick: onPlayAll }, fmt(t('heroPlayAll'), { n: total })),
            refresh ? h('span', { className: 'dshm-hero-refresh' }, refresh) : null))),
        groups && groups.length
          ? h('div', { className: 'dshm-hero-toc' },
              h('div', { className: 'dshm-hero-toc-title' }, fmt(t('heroTocTitle'), { n: total })),
              h('div', { className: 'dshm-hero-toc-list' },
                groups.map((g) => h('button', { key: g.id, type: 'button', className: 'dshm-hero-toc-row', title: g.name, onClick: () => onJump(g.id) },
                  h('span', { className: 'dshm-hero-toc-name dshm-ellipsis' }, g.name),
                  h('span', { className: 'dshm-hero-toc-n' }, g.items.length)))),
              freshCount != null ? h('div', { className: 'dshm-hero-toc-foot' }, fmt(t('heroTocFoot'), { n: freshCount, m: artistCount || 0 })) : null)
          : null);
    }

    /* Artist column row: real artist/band image + name + genre hint + chevron. */
    function ArtistTile({ t, a, onOpen }) {
      return h('button', {
        type: 'button', className: 'dshm-arow',
        onClick: () => onOpen(a.name),
        title: a.reason || (t('artistOpen') + ': ' + (a.name || '')),
      },
        h(Thumb, { src: a.imageUrl, size: 44, round: true, glyph: IconNote }),
        h('span', { className: 'dshm-arow-text' },
          h('span', { className: 'dshm-srow-title dshm-ellipsis' }, a.name || ''),
          a.genreHint ? h('span', { className: 'dshm-srow-sub dshm-ellipsis' }, a.genreHint) : null),
        h('span', { className: 'dshm-arow-arrow', 'aria-hidden': true }, '›'));
    }

    function RecoView({ t, reco, download, player, library, likes, preview, history, openArtistPage, warm, useReco, useDownload, useLibrary, useLikes, usePlayer, useHistory, useWarm, arcRadius, openDetails, onStage }) {
      const s = useReco((st) => st);
      const histStats = useHistory ? useHistory((st) => st.stats) : null;
      const coldStart = !(histStats && histStats.totalPlays > 0);
      const finishedAt = useDownload((st) => st.finishedAt);
      const tracks = useLibrary((st) => st.tracks);
      const currentId = usePlayer((st) => (st.track ? st.track.id : null));
      const playing = usePlayer((st) => st.playing);
      const [notice, setNotice] = useState('');
      const [recordAxis, setRecordAxis] = useState('today');
      const [styleQ, setStyleQ] = useState('');
      const [styleState, setStyleState] = useState({ status: 'idle', q: '', items: [], interpretedTags: [], fallback: false, message: null, error: null });
      function runStyle() {
        const q = styleQ.trim();
        if (!q || styleState.status === 'loading') return;
        setStyleState({ status: 'loading', q, items: [], interpretedTags: [], fallback: false, message: null, error: null });
        reco.searchStyle(q)
          .then((data) => setStyleState({
            status: 'ready', q,
            items: (data && data.items) || [],
            interpretedTags: (data && data.interpretedTags) || [],
            matchedTerms: (data && data.matchedTerms) || [],
            fallback: !!(data && data.fallback),
            message: (data && data.message) || null,
            error: null,
          }))
          .catch((err) => setStyleState({ status: 'error', q, items: [], interpretedTags: [], fallback: false, message: null, error: (err && err.message) || String(err) }));
      }
      // Finished downloads trigger a client-side library refresh as well; the
      // Host rescans on its side, this only picks the new rows up sooner.
      useEffect(() => { if (finishedAt) library.load(); }, [finishedAt]);
      useEffect(() => { if ((arcRadius == null && !onStage) || s.status === 'idle') reco.load(); }, []);
      function findLocal(item) {
        return (item.trackId && tracks.find((tr) => tr.id === item.trackId))
          || tracks.find((tr) =>
            normalizeZh(tr.artist) === normalizeZh(item.artist) &&
            normalizeZh(tr.title) === normalizeZh(item.title));
      }
      function onPlay(item) {
        playSong(item, player, tracks, preview, setNotice, t, warm);
      }
      /* Clicking a row queues the whole visible list (deduped local matches)
       * and jumps straight to the clicked song; preview-only items fall back
       * to the single-song preview flow. */
      function playListFrom(list, item) {
        if (item && !findLocal(item)) {
          onPlay(item);
          return;
        }
        const localTracks = [];
        let at = 0;
        for (const it of list) {
          const lc = findLocal(it);
          if (!lc || localTracks.some((tr) => tr.id === lc.id)) continue;
          if (it === item) at = localTracks.length;
          localTracks.push(lc);
        }
        if (localTracks.length) player.playTracks(localTracks, at);
        else if (list.length) onPlay(item || list[0]);
      }
      /* 「播放本栏」：本地命中的立即入队，未入库的整栏一起转圈、串行预热，
       * 就绪一首追加一首（首首就绪即开播）。 */
      function playColumn(list) {
        if (!warm) { playListFrom(list, null); return; }
        warm.playList(list, findLocal).then((res) => {
          if (res && res.busy) setNotice(t('previewBusy'));
          else if (res && res.error) setNotice(previewNotice(t, res.error));
        });
      }

      const sections = s.sections || { today: s.items, artist: [], new: [] };
      /* 三十二期④：主打那首的挑选放在所有分支之前——它和 tile 一样要读自己的 warm 状态（预热中转圈、失败 ⚠ 可重试），
       * 而 hooks 不能写在分支里；<3 首不做横幅时 item 为空，hook 返回常态。 */
      const today = sections.today || [];
      const fresh = sections.new || [];
      const artists = sections.artist || [];
      const groups = groupToday(today, t);
      const useHero = today.length >= 3;
      const heroPick = useHero
        ? ((groups.find((g) => g.kind === 'surprise') || { items: [] }).items.find((it) => it.coverUrl)
          || today.find((it) => it.coverUrl) || today[0])
        : null;
      const heroWarm = useWarmState(heroPick, warm, useWarm, t);
      const styleActive = styleState.status !== 'idle';

      const groupRefs = useRef({});
      function isCur(item) {
        const lc = findLocal(item);
        return lc ? currentId === lc.id : currentId === ('preview:' + likeKey(item));
      }
      function songRows(list, showReason, queue = list) {
        if (!list.length) return h('div', { className: 'dshm-lyrics-hint' }, t('recoSectionEmpty'));
        return list.map((item, i) => h(SongRow, {
          key: i, t, item, likes, useLikes,
          onPlay: (it) => playListFrom(queue, it),
          onToggle: () => player.toggle(),
          onOpenArtist: openArtistPage, showReason,
          isCurrent: isCur(item), playing, warm, useWarm,
        }));
      }
      /* 十期：每栏各自的「重新推荐」——只重算本栏，刷新中仅该栏转圈。 */
      function colRefresh(axis) {
        const refreshing = s.refreshing || {};
        const busy = !!refreshing[axis];
        return h('button', {
          type: 'button', className: cx('dshm-chipbtn dshm-col-refresh', busy && 'dshm-chipbtn-busy'),
          disabled: busy, title: t('recoRefreshHint'), 'aria-label': t('recoRefresh'),
          'aria-busy': busy ? 'true' : undefined,
          onClick: () => reco.refresh(axis),
        }, busy
          ? h('span', { className: 'dshm-spin', 'aria-hidden': true })
          : h(IconRefresh, { size: 12 }));
      }
      function colRefreshBanner(axis) {
        const refreshing = s.refreshing || {};
        if (!refreshing[axis]) return null;
        return h('div', { className: 'dshm-col-loading', role: 'status' },
          h('span', { className: 'dshm-spin', 'aria-hidden': true }), t('recoRefreshing'));
      }
      /* 三十二期：三栏改「主打横幅 + 封面墙」——每个区 = 区头（标题 / 数量 / 播放全部 + 刷新）+ 刷新横幅 + 内容 + 收口说明。
       * 墙上的 tile 点一下从这首起播整列（queue = 这一区的全部歌，分组播放只播本组）。 */
      function wallOf(list, queue = list, tagOf) {
        return h(SongWall, {
          items: list, tagOf, t, likes, useLikes,
          onPlay: (it) => playListFrom(queue, it),
          onToggle: () => player.toggle(),
          onOpenArtist: openArtistPage,
          isCurrent: (it) => isCur(it), playing, warm, useWarm,
        });
      }
      function playAllBtn(list, extra) {
        return h('button', {
          type: 'button', className: cx('dshm-chipbtn dshm-col-play', extra && extra.className),
          disabled: !list.length, title: t('playColumn'), 'aria-label': t('playColumn'),
          onClick: () => playColumn(list),
        }, h(IconPlay, { size: 13 }));
      }
      function sectionShell(key, icon, titleKey, list, axis, body, extraActions) {
        return h('section', { className: 'dshm-sec', key, 'data-axis': axis },
          SecHead({ icon, title: t(titleKey), count: list.length + ' ' + (axis === 'artist' ? t('artistsUnit') : t('tracksUnit')), actions: [playAllBtn(axis === 'artist' ? [] : list), axis ? colRefresh(axis) : null, ...(extraActions || [])].filter(Boolean) }),
          colRefreshBanner(axis),
          body);
      }
      /* 列表收口区（见 CSS .dshm-col-end）：三栏容器等高（grid 拉伸），内容短的栏靠它填满剩余空间并居中说明，
       * 不再「框满、里面空一大截」；列表长时收口区只剩一行「—— 已到底 ——」落在滚动内容末尾。
       * 空栏也走同一结构（.dshm-col-empty 只多一个最小高度），满 / 短 / 空三态同一套视觉。
       * 文案 {n} 为本栏条数；图标徽章 icon、正文 bodyKey 与按钮 cta 只在收口区展开（≥160px）时由容器查询显示。 */
      function colEnd(key, n, bodyKey, cta, icon, empty) {
        return h('div', { className: cx('dshm-col-end', empty && 'dshm-col-empty'), role: 'note' },
          icon ? h('div', { className: 'dshm-col-end-ico', 'aria-hidden': true }, h(icon, { size: 16 })) : null,
          h('div', { className: 'dshm-col-end-title' }, fmt(t(key), { n })),
          bodyKey ? h('div', { className: 'dshm-col-end-body' }, t(bodyKey)) : null,
          cta || null);
      }
      /* 收口区里的「换一批」：与表头刷新按钮同一动作，列表短的时候顺手就能再找找。 */
      function colEndCta(axis, labelKey) {
        const busy = !!(s.refreshing || {})[axis];
        return h('button', { type: 'button', className: 'dshm-chipbtn dshm-col-end-cta', disabled: busy, onClick: () => reco.refresh(axis) },
          h(IconRefresh, { size: 12 }), t(labelKey));
      }

      const toolbar = h('div', { className: 'dshm-toolbar dshm-toolbar-flat' },
        h('label', { className: 'dshm-search', style: { maxWidth: '280px' } },
          h(IconSearch, { size: 15 }),
          h('input', {
            type: 'search', value: styleQ, placeholder: t('stylePlaceholder'),
            'aria-label': t('styleBtn'),
            onChange: (e) => setStyleQ(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') runStyle(); },
          })),
        h('button', { type: 'button', className: 'dshm-chipbtn', disabled: !styleQ.trim() || styleState.status === 'loading', onClick: runStyle }, t('styleBtn')),
        notice ? h('span', { className: 'dshm-mode-hint', style: { margin: '0 0 0 8px', flex: '1', minWidth: '120px' } }, notice) : null,
        h('button', {
          type: 'button', className: 'dshm-chipbtn', style: { marginLeft: 'auto' },
          disabled: s.status === 'generating', onClick: () => reco.generate(),
        }, h(IconSparkles, { size: 13 }), t('recoRegenerate')));

      if (arcRadius != null) {
        const list = sections[recordAxis] || [];
        const artists = recordAxis === 'artist';
        const visible = list.slice(0, RECORD_PREVIEW_COUNT);
        const rows = artists
          ? visible.map((a, index) => h(ArtistTile, { key: a.name || index, t, a, onOpen: openArtistPage }))
          : songRows(visible, false, list);
        return h('section', { className: 'dshm-record-wing', 'data-side': 'right', 'aria-label': t('tabReco') },
          h('div', { className: 'dshm-record-wing-head' },
            h('h2', null, t('tabReco')),
            h(RecordSwitch, { t, options: [['today', 'colToday'], ['new', 'colNew'], ['artist', 'colArtist']],
              selected: recordAxis, onSelect: setRecordAxis, label: 'tabReco' })),
          visible.length && s.status !== 'generating'
            ? h(RecordArc, { rows, radius: arcRadius, side: 'right', label: t(artists ? 'colArtist' : recordAxis === 'new' ? 'colNew' : 'colToday') })
            : h('p', { className: 'dshm-record-muted', role: 'status' }, t(s.status === 'generating' ? 'recoGenerating' : s.status === 'error' ? 'recoError' : 'recoSectionEmpty')),
          h('div', { className: 'dshm-record-wing-foot' },
            h('button', { type: 'button', className: 'dshm-chipbtn', onClick: openDetails }, t('recordRecoDetails')),
            visible.length
              ? h(React.Fragment, null,
                  artists ? null : h(IconButton, { label: t('playColumn'), onClick: () => playColumn(list) }, h(IconPlay, { size: 14 })),
                  colRefresh(recordAxis))
              : h(IconButton, { label: t('recoGenerate'), disabled: s.status === 'generating', onClick: () => reco.generate() }, h(IconSparkles, { size: 15 })),
            notice || s.refreshError ? h('span', { className: 'dshm-record-notice dshm-record-muted', role: 'status' }, notice || s.refreshError) : null));
      }

      if (s.status === 'generating') {
        /* 生成中：一行状态 + 横幅和墙面占位（骨架），形状和真内容一致，出来时不跳。 */
        return h('div', { className: 'dshm-reco-page' }, toolbar,
          h('div', { className: 'dshm-flow', role: 'status', 'aria-live': 'polite' },
            h('div', { className: 'dshm-gen-head' }, h('span', { className: 'dshm-spin', 'aria-hidden': true }), h('span', null, t('recoGenerating'))),
            h('div', { className: 'dshm-skel-hero', 'aria-hidden': true }),
            h('div', { className: 'dshm-wall dshm-skel', 'aria-hidden': true },
              Array.from({ length: 10 }, (_, i) => h('div', { key: i, className: 'dshm-skel-tile' },
                h('div', { className: 'dshm-skel-box', style: { width: '100%', aspectRatio: '1' } }),
                h('div', { className: 'dshm-skel-box', style: { height: 12, width: (50 + ((i * 17) % 40)) + '%' } }),
                h('div', { className: 'dshm-skel-box', style: { height: 9, width: (30 + ((i * 11) % 30)) + '%' } }))))));
      }
      if (s.status === 'error') {
        return h('div', { className: 'dshm-reco-page' }, toolbar,
          h(EmptyState, {
            icon: h(IconAlert, { size: 30 }), tone: 'error',
            title: t('recoError'), body: s.error || '',
          }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => reco.generate() }, t('lyricsRetry'))));
      }
      if (!styleActive && s.status !== 'ready' && !s.sections) {
        return h('div', { className: 'dshm-reco-page' }, toolbar,
          h(EmptyState, {
            icon: h(PluginLogo, { size: 44, alt: '' }),
            title: coldStart ? t('recoColdTitle') : t('recoEmptyTitle'),
            body: coldStart ? t('recoColdBody') : t('recoEmptyBody'),
          }, h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: () => reco.generate() },
            h(IconSparkles, { size: 14 }), t('recoGenerate'))));
      }
      if (styleActive) {
        return h('div', { className: 'dshm-reco-page' }, toolbar,
          styleState.status === 'loading'
            ? h('div', { className: 'dshm-state' },
                h('div', { className: 'dshm-state-icon' }, h(IconSparkles, { size: 30, className: 'dshm-state-spin' })),
                h('div', { className: 'dshm-state-title' }, t('styleLoading')))
            : styleState.status === 'error'
              ? h(EmptyState, { icon: h(IconAlert, { size: 30 }), tone: 'error', title: t('styleError'), body: styleState.error || '' },
                  h('button', { type: 'button', className: 'dshm-chipbtn', onClick: runStyle }, t('lyricsRetry')))
              : h(React.Fragment, null,
                  h('div', { className: 'dshm-acard-meta', style: { padding: '10px 4px 0' } },
                    h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => setStyleState({ status: 'idle', q: '', items: [], interpretedTags: [], fallback: false, message: null, error: null }) }, t('backToReco')),
                    h('button', {
                      type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
                      disabled: styleState.items.length === 0,
                      title: t('playList'),
                      onClick: () => playColumn(styleState.items),
                    }, h(IconPlay, { size: 12 }), t('playList')),
                    styleState.interpretedTags.length
                      ? h('span', null, t('interpretedAs') + '：'
                        + (styleState.matchedTerms && styleState.matchedTerms.length
                          ? styleState.matchedTerms.join('、') + ' → '
                          : '')
                        + styleState.interpretedTags.join(' / '))
                      : null,
                    styleState.message
                      ? h('span', { className: 'dshm-sim-chip-reason' }, styleState.message)
                      : null),
                  h('div', { className: 'dshm-flow' },
                    h('section', { className: 'dshm-sec', key: 'style' },
                      SecHead({ icon: IconSparkles, title: styleState.q || t('styleBtn'), count: styleState.items.length + ' ' + t('tracksUnit'), actions: [playAllBtn(styleState.items)] }),
                      styleState.items.length
                        ? wallOf(styleState.items)
                        : h('div', { className: 'dshm-lyrics-hint' }, t('styleEmpty'))))));
      }
      /* 三十二期：主打横幅 + 封面墙（见 RecoHero / SongTile）。今日推荐按「因为你常听 X」分组，主打那首从墙里拿掉；
       * 新歌是第二面墙，歌手是圆头像墙；每个区末尾保留收口说明（.dshm-col-end）。
       * 歌单太少（< 3 首）时不做横幅——那一首直接以 tile 出场。 */
      const heroGroup = heroPick ? groups.find((g) => g.items.includes(heroPick)) : null;
      const wallGroups = groups
        .map((g) => ({ ...g, items: g.items.filter((it) => it !== heroPick) }))
        .filter((g) => g.items.length);
      const dateLabel = s.generatedAt ? new Date(s.generatedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) : '';
      const jumpTo = (id) => {
        const el = groupRefs.current[id];
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      };
      return h('div', { className: 'dshm-reco-page', style: { padding: '12px 16px 0', display: 'flex', flexDirection: 'column' } },
        toolbar,
        s.bootstrapNote
          ? h('div', { className: 'dshm-explore-note', role: 'note' },
              h(IconSparkles, { size: 13 }),
              h('span', { className: 'dshm-explore-chip' }, t('exploreChip')),
              h('span', null, s.bootstrapNote))
          : null,
        s.refreshError
          ? h('div', { className: 'dshm-explore-note dshm-refresh-note', role: 'alert' },
              h(IconAlert, { size: 13 }),
              h('span', null, s.refreshBusy ? t('recoRefreshBusy') : s.refreshError))
          : null,
        h('div', { className: 'dshm-flow' },
          useHero
            ? h(RecoHero, {
                key: 'hero', t, item: heroPick, groupName: heroGroup && heroGroup.name, groups: wallGroups, total: today.length,
                freshCount: fresh.length, artistCount: artists.length, dateLabel,
                onPlay: (it) => playListFrom(today, it), onPlayAll: () => playColumn(today),
                refresh: colRefresh('today'), onJump: jumpTo, busy: heroWarm,
              })
            : null,
          h('section', { className: 'dshm-sec', key: 'today' },
            SecHead({
              icon: IconSparkles, title: t('colToday'), count: today.length + ' ' + t('tracksUnit'),
              actions: [playAllBtn(today), useHero ? null : colRefresh('today')],
            }),
            colRefreshBanner('today'),
            today.length
              ? wallGroups.map((g) => h('div', {
                  className: 'dshm-gsec', key: g.id,
                  ref: (el) => { groupRefs.current[g.id] = el; },
                },
                  GroupHead({ name: g.name, count: g.items.length, onPlay: () => playColumn(g.items), playLabel: t('groupPlay') }),
                  wallOf(g.items, today, g.explore ? (it) => whyOf(it).tag : null)))
              : colEnd('recoSectionEmpty', 0, null, colEndCta('today', 'recoRefresh'), IconSparkles, true)),
          sectionShell('new', IconDisc, 'colNew', fresh, 'new',
            h(React.Fragment, null,
              fresh.length ? wallOf(fresh) : null,
              colEnd(fresh.length ? 'colEndNew' : 'recoSectionEmpty', fresh.length, fresh.length ? 'colEndNewBody' : null, colEndCta('new', 'colEndNewCta'), IconDisc, !fresh.length))),
          sectionShell('artist', IconNote, 'colArtist', artists, 'artist',
            h(React.Fragment, null,
              artists.length
                ? h('div', { className: 'dshm-ava-grid', role: 'list' }, artists.map((a, i) => h(ArtistCard, { key: a.name || i, a, onOpen: openArtistPage, t })))
                : null,
              colEnd(artists.length ? 'colEndArtist' : 'recoSectionEmpty', artists.length, artists.length ? 'colEndArtistBody' : null, null, IconNote, !artists.length)))));
    }

    /* Shared artist profile block (intro / news / trivia / similar), reused by
     * the S2 drawer and the V3 full artist page. */
    function ArtistProfileSections({ t, data, onOpenArtist, artistImages, useArtistImages }) {
      if (!data) return null;
      const items = (list) => (list && list.length ? list : null);
      return h(React.Fragment, null,
        data.intro && data.intro.text
          ? h('section', { className: 'dshm-asec' },
              h('div', { className: 'dshm-asec-title' }, h(IconNote, { size: 13 }), t('artistIntro')),
              h('div', { className: 'dshm-acard' },
                h('div', { className: 'dshm-acard-text' }, data.intro.text),
                h(CiteMeta, { item: data.intro, t })))
          : null,
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconSparkles, { size: 13 }), t('artistNews')),
          items(data.news)
            ? data.news.map((n, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, n.text),
                h(CiteMeta, { item: n, t })))
            : h('div', { className: 'dshm-lyrics-hint' }, (data && data.message) || t('noSection'))),
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconQueue, { size: 13 }), t('artistTrivia')),
          items(data.trivia)
            ? data.trivia.map((n, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, n.text),
                h('div', { className: 'dshm-acard-meta' },
                  n.kind ? h('span', { className: 'dshm-kind-chip' }, n.kind === 'rumor' ? t('kindRumor') : t('kindFact')) : null,
                  h('span', null, (n.source || '') + (n.date ? ' · ' + n.date : '')),
                  n.url ? h('a', { href: n.url, target: '_blank', rel: 'noreferrer noopener' }, t('citeLink')) : null)))
            : h('div', { className: 'dshm-lyrics-hint' }, t('noSection'))),
        h('section', { className: 'dshm-asec' },
          h('div', { className: 'dshm-asec-title' }, h(IconDisc, { size: 13 }), t('artistSimilarArtists')),
          items(data.similarArtists)
            ? data.similarArtists.map((s, i) => h('button', {
                key: i, type: 'button', className: 'dshm-sim-chip',
                title: s.reason || '', onClick: () => onOpenArtist(s.name),
              },
                h(ArtistAvatar, { name: s.name, size: 18, service: artistImages, useArtistImages }),
                h('span', null, s.name),
                s.reason ? h('span', { className: 'dshm-sim-chip-reason' }, s.reason) : null))
            : h('div', { className: 'dshm-lyrics-hint' }, t('noSection'))),
        items(data.similarSongs)
          ? h('section', { className: 'dshm-asec' },
              h('div', { className: 'dshm-asec-title' }, h(IconPlay, { size: 13 }), t('artistSimilarSongs')),
              data.similarSongs.map((s, i) => h('div', { className: 'dshm-acard', key: i },
                h('div', { className: 'dshm-acard-text' }, (s.title || '') + (s.artist ? ' · ' + s.artist : '')),
                s.reason ? h('div', { className: 'dshm-sim-chip-reason' }, s.reason) : null,
                h(CiteMeta, { item: s, t }))))
          : null);
    }

    /* ================================================================
     * 11a2. Artist page (V3): profile + songs, play/preview + like
     * ================================================================ */
    function ArtistPageView({ t, reco, player, likes, preview, library, openView, openArtistPage, goBack, backLabel, artistImages, artistPage, warm, useUi, useLikes, useLibrary, usePlayer, useWarm, useArtistImages, useArtistPage }) {
      const name = useUi((s) => s.artistName);
      const tracks = useLibrary((st) => st.tracks);
      const currentId = usePlayer((st) => (st.track ? st.track.id : null));
      const playing = usePlayer((st) => st.playing);
      /* Loading lives in the shared session-cache service, not in this view:
       * navigating away does not abort it, reopening the same artist is instant,
       * and the panel toasts when a background load finishes. */
      const pageKey = name ? normalizeZh(name).trim() : '';
      const cachedPage = useArtistPage ? useArtistPage((snap) => snap.pages[pageKey] || null) : null;
      const pageBusy = useArtistPage ? useArtistPage((snap) => !!snap.loading[pageKey]) : false;
      const [pageError, setPageError] = useState('');
      const [notice, setNotice] = useState('');
      useEffect(() => {
        if (!name || cachedPage || !artistPage) return undefined;
        let dead = false;
        setPageError('');
        artistPage.load(name).catch((err) => { if (!dead) setPageError((err && err.message) || String(err)); });
        return () => { dead = true; };
      }, [name, cachedPage]);
      const st = { status: cachedPage ? 'ready' : (pageError ? 'error' : 'loading'), data: cachedPage, error: pageError };
      function onPlaySong(item) {
        /* 二十七期：走 warm → 右下角浮层里有「试听缓存」行（与推荐页同一套反馈） */
        playSong(item, player, tracks, preview, setNotice, t, warm);
      }
      function isCur(item) {
        const lc = (item.trackId && tracks.find((tr) => tr.id === item.trackId))
          || tracks.find((tr) => normalizeZh(tr.artist) === normalizeZh(item.artist) && normalizeZh(tr.title) === normalizeZh(item.title));
        return lc ? currentId === lc.id : currentId === ('preview:' + likeKey(item));
      }
      const data = st.data || {};
      const profile = data.profile || null;
      /* 横幅用专用 bannerUrl（适中尺寸，避免 10MB 原图白屏），头像用缩略图；
       * 兼容顶层字段与 profile 内嵌两种形态。 */
      const heroImg = data.bannerUrl || data.imageUrl || (profile && profile.imageUrl) || null;
      const thumbImg = data.thumbnailUrl || (profile && (profile.imageUrl || profile.thumbnailUrl)) || heroImg;
      const songs = data.songs || [];
      const ready = st.status === 'ready';
      /* Row click queues the whole artist song list and jumps to that song. */
      function findLocalSong(it) {
        return (it.trackId && tracks.find((tr) => tr.id === it.trackId))
          || tracks.find((tr) => normalizeZh(tr.artist) === normalizeZh(it.artist) && normalizeZh(tr.title) === normalizeZh(it.title));
      }
      function playListFrom(list, item) {
        if (item && !findLocalSong(item)) {
          onPlaySong(item);
          return;
        }
        const localTracks = [];
        let at = 0;
        for (const it of list) {
          const lc = findLocalSong(it);
          if (!lc || localTracks.some((tr) => tr.id === lc.id)) continue;
          if (it === item) at = localTracks.length;
          localTracks.push(lc);
        }
        if (localTracks.length) player.playTracks(localTracks, at);
        else if (list.length) onPlaySong(item || list[0]);
      }
      return h('div', { className: 'dshm-apage' },
        h('div', { className: 'dshm-toolbar dshm-toolbar-flat' },
          h('button', { type: 'button', className: 'dshm-chipbtn dshm-apage-back', onClick: () => (goBack ? goBack() : openView('reco')) }, h(IconChevronUp, { size: 14, style: { transform: 'rotate(-90deg)' } }), backLabel ? backLabel(t) : t('artistPageBack')),
          notice ? h('span', { className: 'dshm-mode-hint', style: { marginLeft: '8px' } }, notice) : null,
          library && ready ? h('button', {
            type: 'button', className: 'dshm-chipbtn', disabled: !songs.length,
            style: { marginLeft: 'auto' },
            title: t('playList'),
            onClick: () => playListFrom(songs, null),
          }, h(IconPlay, { size: 12 }), t('playList')) : null),
        st.status === 'loading'
          ? h('div', { className: 'dshm-state' },
              h('div', { className: 'dshm-state-icon' }, h(IconNote, { size: 30 })),
              h('div', { className: 'dshm-state-title' }, t('artistLoading')))
          : st.status === 'error'
            ? h(EmptyState, { icon: h(IconAlert, { size: 30 }), tone: 'error', title: t('artistError'), body: st.error || '' })
            : h(React.Fragment, null,
                h('div', { className: 'dshm-apage-banner', 'aria-hidden': true },
                  heroImg
                    ? h('img', {
                        src: imgUrl(heroImg), alt: '', loading: 'lazy', draggable: false,
                        onError: (e) => { e.currentTarget.style.display = 'none'; },
                      })
                    : null,
                  h('div', { className: 'dshm-apage-banner-mask' }),
                  h(IconNote, { size: 28 })),
                h('div', { className: 'dshm-apage-hero' },
                  h('div', { className: 'dshm-apage-ava-wrap', 'aria-hidden': true },
                    h(Thumb, { src: thumbImg, size: 96, round: true, glyph: IconNote })),
                  h('div', { style: { minWidth: 0 } },
                    h('h2', { className: 'dshm-apage-name dshm-ellipsis' }, name || ''),
                    h('div', { className: 'dshm-count' }, songs.length + ' ' + t('artistSongs')))),
                profile
                  ? h(ArtistProfileSections, { t, data: profile, onOpenArtist: openArtistPage, artistImages, useArtistImages })
                  : null,
                h('section', { className: 'dshm-asec', style: { marginTop: '18px' } },
                  h('div', { className: 'dshm-asec-title' }, h(IconPlay, { size: 13 }), t('artistSongs')),
                  songs.length === 0
                    ? h('div', { className: 'dshm-lyrics-hint' }, t('artistNoSongs'))
                    /* 三十二期：歌曲从文字行改成封面墙（与推荐页同一套 tile：点一下从这首起播、缓存中转圈、失败 ⚠） */
                    : h(SongWall, {
                      items: songs, t, likes, useLikes, warm, useWarm, playing,
                      isCurrent: (item) => isCur(item),
                      onPlay: (it) => playListFrom(songs, it),
                      onToggle: () => player.toggle(),
                      onOpenArtist: openArtistPage,
                    }))));
    }

    /* ================================================================
     * 11b. Spotify sync panel (S3): trigger + result chips
     * ================================================================ */
    /* bare：设置页卡片里已有平台标题，不再重复一行“同步 Spotify” */
    function SyncPanel({ t, sync, useSync, bare }) {
      const s = useSync((st) => st);
      if (s.phase === 'idle' && !s.result && !s.error) return null;
      const r = s.result || {};
      const chips = [
        ['syncCloud', r.cloud], ['syncAdded', r.added], ['syncRemoved', r.removed],
        ['syncOk', r.ok], ['syncFail', r.fail], ['syncMissing', r.missing],
      ];
      const problems = (s.tracks || []).filter((tr) => tr && (tr.status === 'fail' || tr.status === 'missing'));
      return h('div', { className: cx('dshm-sync', bare && 'dshm-sync-bare'), role: 'status' },
        bare
          ? (s.phase === 'running' ? h('div', { className: 'dshm-imp-hint' }, t('syncing')) : null)
          : h('div', { className: 'dshm-asec-title' }, h(IconRefresh, { size: 13, className: s.phase === 'running' ? 'dshm-spin' : undefined }),
            s.phase === 'running' ? t('syncing') : s.phase === 'error' ? t('syncError') : t('syncBtn')),
        s.error ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), s.error) : null,
        s.phase !== 'running' && s.result
          ? h('div', { className: 'dshm-sync-chips' },
              chips.map(([key, value]) => h('span', { className: 'dshm-sync-chip', key },
                t(key) + ' ' + (value == null ? '—' : value))))
          : null,
        problems.length
          ? h('div', { className: 'dshm-sync-detail' },
              problems.slice(0, 8).map((tr, i) => h('div', { key: i },
                (tr.status === 'fail' ? '✕ ' : '⚠ ') + (tr.artist || '') + ' - ' + (tr.title || '') + (tr.note ? '（' + tr.note + '）' : ''))),
              problems.length > 8 ? h('div', null, '… +' + (problems.length - 8)) : null)
          : null);
    }

    /* ================================================================
     * 11b-2. 喜欢列表同步卡片（设置页）：网易云扫码 / QQ 音乐 Cookie → 只读导入「我喜欢」
     *      二维码由本地 qrEncode 生成，以 SVG 渲染（静区 4 模块，crispEdges）。
     * ================================================================ */
    /* 上次同步时间：本地区域短格式，跨年才带年份（zh → 2025/12/31 23:59） */
    function formatSyncTime(ts) {
      const d = new Date(ts);
      if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
      const sameYear = d.getFullYear() === new Date().getFullYear();
      return d.toLocaleString(undefined, Object.assign(
        sameYear ? {} : { year: 'numeric' },
        { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
      ));
    }

    function QrSvg({ matrix, size = 196, label }) {
      if (!matrix) return null;
      const n = matrix.size;
      /* 静区：viewBox 从 -quiet 起、宽 n + 2·quiet，模块放在 0..n，四周各留 quiet 格，二维码在白底框里居中。
         （之前模块又加了 quiet 偏移 → 左/上留 8 格、右/下 0 格，二维码偏到右下角） */
      const quiet = 4;
      const cells = [];
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (matrix.modules[y * n + x]) cells.push(h('rect', { key: y + ':' + x, x, y, width: 1, height: 1 }));
        }
      }
      return h('svg', {
        className: 'dshm-qr', viewBox: '-' + quiet + ' -' + quiet + ' ' + (n + 2 * quiet) + ' ' + (n + 2 * quiet),
        width: size, height: size, shapeRendering: 'crispEdges', role: 'img', 'aria-label': label,
      },
        h('rect', { x: -quiet, y: -quiet, width: n + 2 * quiet, height: n + 2 * quiet, fill: '#fff' }),
        h('g', { fill: '#000' }, cells));
    }
    /* 二维码区（网易云 / QQ / 汽水共用）：图（矩阵 → SVG；主机没解出矩阵或下发的是 PNG 就走 .dshm-qr-img-wrap 白底静区）+ 状态与「重新生成」。
       默认图在左、说明在右；stacked（汽水）改成图在上、说明在下，并把图放大到 size——passport 的码密，手机要每格 ≥4px 才扫得动 */
    function QrBox({ t, s, provider, likedSync, hint, size = 196, stacked = false }) {
      const qr = s.qr && s.qr.provider === provider ? s.qr : null;
      const alive = !!qr && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const loading = s.qrPhase === 'loading' || (s.qrPhase === 'idle' && !s.loaded);
      const text = {
        loading: t('importQrLoading'), waiting: t('importQrWaiting'), confirmed: t('importQrConfirmed'),
        done: t('importQrDone'), expired: s.qrMessage ? `${t('importQrExpired')}（${s.qrMessage}）` : t('importQrExpired'),
        error: s.qrMessage || t('importQrExpired'),
      }[s.qrPhase] || '';
      const boxStyle = size === 196 ? undefined : { width: size + 'px', height: size + 'px' };
      return h('div', { className: 'dshm-imp-qr' + (stacked ? ' dshm-imp-qr-stacked' : '') },
        h('div', { className: 'dshm-imp-qr-box', style: boxStyle },
          loading
            ? h(IconRefresh, { size: 24, className: 'dshm-spin' })
            : alive
              ? (qr.matrix
                ? h(QrSvg, { matrix: qr.matrix, size, label: t('importQrWaiting') })
                : h('div', { className: 'dshm-qr-img-wrap' },
                  h('img', { className: 'dshm-qr dshm-qr-img', src: qr.png, alt: t('importQrWaiting') })))
              : h('div', { className: 'dshm-imp-qr-fallback' }, h(IconAlert, { size: 22 }), h('div', null, text),
                (s.qrPhase === 'expired' || s.qrPhase === 'error') && s.qrMessage
                  ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, t('importQrReportHint'))
                  : null)),
        h('div', { className: 'dshm-imp-qr-side' },
          h('p', { className: 'dshm-imp-hint' }, hint),
          h('div', { className: 'dshm-imp-step', role: 'status' }, text),
          h('div', null, h('button', {
            type: 'button', className: 'dshm-chipbtn', disabled: s.qrPhase === 'loading', onClick: () => likedSync.startQr(provider),
          }, h(IconRefresh, { size: 13 }), t('importQrRegenerate')))));
    }

    /* ================================================================
     * 11b-3. 「喜欢列表同步」区块（设置页）：三个平台各占一行（手风琴）。
     *        行头 = 图标 / 名称 / 状态；展开后是给新用户的分步引导（①②③）。
     *        连接成功即自动导入一次；结果只留一行主结论 + 异常项。
     * ================================================================ */
    function fmt(str, vars) {
      return String(str || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));
    }
    function devtoolsKeys() {
      return typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '') ? '⌘⌥I' : 'F12';
    }

    /* 分步引导：state = done（已完成）| active（进行中）| todo（还没轮到）| miss（没满足，可补救） */
    function Steps({ children }) { return h('ol', { className: 'dshm-steps' }, children); }
    function Step({ n, state, title, children }) {
      return h('li', { className: cx('dshm-step', 'dshm-step-' + state) },
        h('span', { className: 'dshm-step-n', 'aria-hidden': true }, state === 'done' ? h(IconCheck, { size: 12 }) : n),
        h('div', { className: 'dshm-step-body' },
          h('div', { className: 'dshm-step-title' }, title),
          children ? h('div', { className: 'dshm-step-content' }, children) : null));
    }

    /* 导入结果：一行主结论 + 下一步提示（导入只标 ♥，入库是独立动作——新用户最容易在这里断线）；移除 / 下架 / 跳过 👎 这类异常才单独出 chip */
    function ImportResult({ t, result, onViewLikes, onViewRemoved }) {
      if (!result || result.total == null) return null;
      /* 九期：「已取消喜欢未加回」单独一个 chip，有名单入口时它是按钮——同步先过取消喜欢名单这件事要让人看见、能点进去看 */
      const unlinked = Number(result.skippedRemoved) || 0;
      const extras = [
        ['importResRemoved', result.removed, 'dshm-sync-chip-warn', 'importResRemovedHint'],
        ['importResUnavailable', result.unavailable, '', null],
        ['importResDisliked', result.skippedDisliked, '', null],
      ].filter(([, v]) => v > 0);
      const removed = Array.isArray(result.removedItems) ? result.removedItems : [];
      return h('div', { className: 'dshm-imp-result', role: 'status' },
        h('div', { className: 'dshm-imp-summary' },
          h(IconCheck, { size: 14 }),
          h('span', null, fmt(t('importDoneLine'), { total: result.total, added: result.added || 0, existed: result.existed || 0 }))),
        h('p', { className: 'dshm-imp-hint' }, h(IconHeart, { size: 12, style: { verticalAlign: '-2px', marginRight: '4px', color: 'var(--dshm-love)' } }), t('importNextHint')),
        extras.length || unlinked > 0
          ? h('div', { className: 'dshm-sync-chips' }, [
              ...extras.map(([key, v, cls, hint]) => h('span', {
                key, className: cx('dshm-sync-chip', cls), title: hint ? t(hint) : undefined,
              }, t(key) + ' ' + v)),
              unlinked > 0
                ? (onViewRemoved
                  ? h('button', {
                      type: 'button', className: 'dshm-sync-chip dshm-sync-chip-warn dshm-sync-chip-btn', title: t('importResUnlinkedHint'),
                      onClick: onViewRemoved,
                    }, t('importResUnlinked') + ' ' + unlinked, h(IconChevronUp, { size: 11, style: { transform: 'rotate(90deg)' } }))
                  : h('span', { key: 'unlinked', className: 'dshm-sync-chip dshm-sync-chip-warn', title: t('importResUnlinkedHint') }, t('importResUnlinked') + ' ' + unlinked))
                : null,
            ])
          : null,
        removed.length
          ? h('div', { className: 'dshm-sync-detail' },
              removed.slice(0, 6).map((it, i) => h('div', { key: i }, '· ' + (it.artist || '') + ' - ' + (it.title || ''))),
              removed.length > 6 ? h('div', null, '… +' + (removed.length - 6)) : null)
          : null,
        onViewLikes
          ? h('button', { type: 'button', className: 'dshm-linkbtn', onClick: onViewLikes }, t('importViewLikes'),
              h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))
          : null);
    }

    /* 平台卡片：整卡是展开/收起按钮。lit = 已登录 / 已授权且同步过（品牌色 logo + 右上角绿勾，等于「点亮」）；
     * 没点亮只有灰 logo，正在取码 / 检测 / 同步中（busy）且没点亮时角标换成转圈。stateTone = ok | busy | off 只管状态文案颜色。
     * 展开后的正文不塞在卡里，而是接在卡片网格下面（见 LikedProviders），卡片位置不会跳 */
    function ProviderCard({ provider, icon, title, stateText, stateTone, lit, busy, expanded, onToggle }) {
      return h('div', { className: cx('dshm-prv', 'dshm-prv-' + provider, lit && 'dshm-prv-lit', expanded && 'dshm-prv-open'), 'data-provider': provider, role: 'listitem' },
        h('button', { type: 'button', className: 'dshm-prv-head', 'aria-expanded': expanded, title: title + ' · ' + stateText, onClick: onToggle },
          h('span', { className: 'dshm-prv-icon' }, h(icon, { size: 30 })),
          h('span', { className: 'dshm-prv-text' },
            h('span', { className: 'dshm-prv-name' }, title),
            h('span', { className: cx('dshm-prv-state', stateTone && 'dshm-prv-state-' + stateTone) }, stateText)),
          lit
            ? h('span', { className: 'dshm-prv-badge', 'aria-hidden': true },
                h('svg', { viewBox: '0 0 24 24', width: 11, height: 11, fill: 'none', stroke: 'currentColor', strokeWidth: 3.4, strokeLinecap: 'round', strokeLinejoin: 'round' },
                  h('path', { d: 'M5 12.5l4.4 4.4L19 7' })))
            : busy
              ? h('span', { className: 'dshm-prv-badge dshm-prv-badge-busy', 'aria-hidden': true }, h(IconRefresh, { size: 12, className: 'dshm-spin' }))
              : null));
    }

    function LikedProviders({ t, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync, firstRun, onViewLikes, onViewRemoved }) {
      /* useLikedSync 由宿主 hooks 注入；直接读取服务 store 作为兜底（独立渲染/测试场景） */
      const s = (useLikedSync ? useLikedSync((st) => st) : (likedSync && likedSync.source ? likedSync.source.getSnapshot() : {})) || {};
      const ss = sync ? (useSync ? useSync((st) => st) : sync.source.getSnapshot()) : { phase: 'idle' };
      /* 展开的行（null = 全部收起）；store 初值就是 'netease'，新用户一进来先看到扫码 */
      const tab = s.tab || null;
      const providers = s.providers || {};
      const ne = providers.netease || null;
      const qq = providers.qq || null;
      const neOn = !!(ne && ne.connected);
      const qqOn = !!(qq && qq.connected);
      const qs = providers.qishui || null;
      const qsOn = !!(qs && qs.connected);
      const enabled = !(s.loaded && !s.enabled);
      const spAvail = ss.available;
      const spAuth = ss.authorized;
      const spRunning = ss.phase === 'running';
      const toggle = (id) => likedSync.selectTab(tab === id ? null : id);

      /* 错误按归属平台分行展示；主机文案里的「缺 qm_keyst」换成给新用户的说法 */
      const errLine = (provider) => {
        if (!s.error || s.errorProvider !== provider) return null;
        const text = s.error === 'importCookieEmpty' ? t('importCookieEmpty')
          : /qm_keyst|qqmusic_key/.test(s.error) ? t('importQqNeedKey') : s.error;
        return h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), text);
      };
      const resOf = (provider) => (s.result && s.result.provider === provider ? s.result : null)
        || (s.syncing === provider ? null : (providers[provider] && providers[provider].lastResult) || null);
      const nameOf = (prov) => (prov && prov.account && (prov.account.nickname || prov.account.uid)) || '';
      const accountLine = (prov) => h('div', { className: 'dshm-imp-account' },
        h('span', { className: 'dshm-imp-ava', 'aria-hidden': true }, nameOf(prov).slice(0, 1) || '·'),
        h('span', { className: 'dshm-imp-nick' }, nameOf(prov)),
        prov && prov.knownCount != null ? h('span', { className: 'dshm-imp-time' }, fmt(t('importKnownLine'), { n: prov.knownCount })) : null,
        prov && prov.lastSyncAt ? h('span', { className: 'dshm-imp-time' }, fmt(t('importLastSyncLine'), { time: formatSyncTime(prov.lastSyncAt) })) : null);
      const syncActions = (provider, prov) => h('div', { className: 'dshm-imp-actions' },
        h('button', {
          type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
          disabled: !!s.syncing || !!(prov && prov.busy),
          onClick: () => likedSync.sync(provider),
        }, s.syncing === provider ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconHeart, { size: 13 }),
            s.syncing === provider ? t('importSyncing') : t('importSyncNow')),
        (provider === 'netease' || provider === 'qishui')
          ? h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.startQr(provider) }, t('importReQr'))
          : null,
        h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.disconnect(provider) }, t('importDisconnect')));
      const recheck = h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => sync.recheck() },
        h(IconRefresh, { size: 13 }), t('spRecheck'));

      /* 展开的平台处于扫码模式且未登录 → 自动取码（同一时刻只有一个二维码会话） */
      const qqQr = (s.qqMode || 'qr') === 'qr';
      const qrProvider = tab === 'netease' ? 'netease' : (tab === 'qishui' ? 'qishui' : (tab === 'qq' && qqQr ? 'qq' : null));
      const qrOn = qrProvider ? (qrProvider === 'netease' ? neOn : qrProvider === 'qishui' ? qsOn : qqOn) : true;
      useEffect(() => {
        /* 只有面板真的展开（open）且未登录才自动取码；折叠状态下 tab 仍可能是 netease，不能因此在后台拉码轮询 */
        if (!s.open || !enabled || !qrProvider || qrOn || s.qrPhase !== 'idle') return undefined;
        likedSync.autoStartQr(tab);
        return undefined;
      }, [enabled, qrProvider, qrOn, s.qrPhase]);

      /* ── 网易云：扫码 → 自动导入 ── */
      let neteaseBody;
      if (!enabled) {
        neteaseBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (neOn) {
        neteaseBody = h('div', { className: 'dshm-imp-logged' }, accountLine(ne), syncActions('netease', ne),
          h(ImportResult, { t, result: resOf('netease'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('netease'));
      } else {
        const neRes = resOf('netease');
        const neBusy = s.syncing === 'netease';
        neteaseBody = h(Steps, null,
          h(Step, { n: 1, state: neRes ? 'done' : 'active', title: t('importQrStep1') },
            h(QrBox, { t, s, provider: 'netease', likedSync, hint: t('importQrHint') })),
          h(Step, { n: 2, state: neRes ? 'done' : neBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importAutoNote')),
            errLine('netease')));
      }

      /* ── 汽水音乐（0.8.25）：汽水音乐 App 扫码 → 自动导入「我收藏的」（只读） ── */
      let qishuiBody;
      if (!enabled) {
        qishuiBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (qsOn) {
        qishuiBody = h('div', { className: 'dshm-imp-logged' }, accountLine(qs), syncActions('qishui', qs),
          h(ImportResult, { t, result: resOf('qishui'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('qishui'));
      } else {
        const qsRes = resOf('qishui');
        const qsBusy = s.syncing === 'qishui';
        qishuiBody = h(Steps, null,
          h(Step, { n: 1, state: qsRes ? 'done' : 'active', title: t('importQishuiQrStep1') },
            h(QrBox, { t, s, provider: 'qishui', likedSync, hint: t('importQishuiQrHint'), size: 252, stacked: true }),
            s.qr && s.qr.provider === 'qishui' && s.qr.unsigned ? h('p', { className: 'dshm-imp-hint dshm-imp-warn' }, t('importQishuiUnsignedNote')) : null),
          h(Step, { n: 2, state: qsRes ? 'done' : qsBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importQishuiQrNote')),
            h('p', { className: 'dshm-imp-hint' }, t('importAutoNote')),
            errLine('qishui')));
      }

      /* ── QQ 音乐：手机 QQ 扫码（默认）→ 自动导入；微信登录的账号改走 Cookie 三步 ── */
      let qqBody;
      if (!enabled) {
        qqBody = h('p', { className: 'dshm-imp-hint' }, t('importEnabledOff'));
      } else if (qqOn) {
        qqBody = h('div', { className: 'dshm-imp-logged' }, accountLine(qq), syncActions('qq', qq),
          h(ImportResult, { t, result: resOf('qq'), onViewLikes: firstRun ? null : onViewLikes, onViewRemoved }), errLine('qq'));
      } else if (qqQr) {
        const qqRes = resOf('qq');
        const qqBusy = s.syncing === 'qq';
        qqBody = h(Steps, null,
          h(Step, { n: 1, state: qqRes ? 'done' : 'active', title: t('importQqQrStep1') },
            h(QrBox, { t, s, provider: 'qq', likedSync, hint: t('importQqQrHint') }),
            h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, t('importQqBusyHint'))),
          h(Step, { n: 2, state: qqRes ? 'done' : qqBusy ? 'active' : 'todo', title: t('importQrStep2') },
            h('p', { className: 'dshm-imp-hint' }, t('importQqQrNote')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-linkbtn', onClick: () => likedSync.setQqMode('cookie'),
            }, t('importQqUseCookie'), h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))),
            errLine('qq')));
      } else {
        const onCookieInput = (e) => {
          const v = e.target.value;
          likedSync.setQqCookie(v);
          /* 粘贴即连接：像 Cookie 的内容（够长且含 =）直接发起，省掉一次「连接」 */
          if (v.trim().length > 20 && v.indexOf('=') > 0 && !s.connecting) likedSync.connectQq();
        };
        qqBody = h(Steps, null,
          h(Step, { n: 1, state: 'active', title: t('importQqStep1') },
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.openUrl('https://y.qq.com/'),
            }, t('importQqOpen'), h(IconExternal, { size: 12 }))),
            h('p', { className: 'dshm-imp-hint' }, t('importQqLoginHint'))),
          h(Step, { n: 2, state: s.copied ? 'done' : 'active', title: t('importQqStep2') },
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn', onClick: () => likedSync.copyCookieCommand(),
            }, s.copied ? h(IconCheck, { size: 13 }) : null, s.copied ? t('importQqCopied') : t('importQqCopy'))),
            h('p', { className: 'dshm-imp-hint' }, fmt(t('importQqStep2Hint'), { keys: devtoolsKeys() })),
            h('p', { className: 'dshm-imp-hint dshm-imp-hint-more' }, fmt(t('importQqFallback'), { keys: devtoolsKeys() }))),
          h(Step, { n: 3, state: 'active', title: t('importQqStep3') },
            h('input', {
              className: 'dshm-imp-cookie', type: 'text', spellCheck: false, autoComplete: 'off', autoCapitalize: 'off',
              placeholder: t('importQqPlaceholder'), value: s.qqCookie, 'aria-label': t('importQqStep3'),
              onChange: onCookieInput,
            }),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary',
              disabled: s.connecting || !s.qqCookie.trim(),
              onClick: () => likedSync.connectQq(),
            }, s.connecting ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconImport, { size: 13 }),
                s.connecting ? t('importConnecting') : t('importQqConnect'))),
            h('p', { className: 'dshm-imp-hint' }, t('importQqPrivacy')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: 'dshm-linkbtn', onClick: () => likedSync.setQqMode('qr'),
            }, t('importQqUseQr'), h(IconChevronUp, { size: 12, style: { transform: 'rotate(90deg)' } }))),
            errLine('qq')));
      }

      /* ── Spotify 收藏（可选）：装 CLI → 授权 → 同步 ── */
      let spBody = null;
      if (sync) {
        const st1 = spAvail === true ? 'done' : spAvail === false ? 'miss' : 'active';
        const st2 = spAvail !== true ? 'todo' : spAuth === true ? 'done' : spAuth === false ? 'miss' : 'active';
        const st3 = spRunning ? 'active' : ss.result ? 'done' : spAvail === false ? 'todo' : 'active';
        /* 0.8.11 第一步说清楚「找到了什么 / 找过哪里、怎么装」：
         *  - 找到：命令行显示路径；脚本模式显示脚本 + 由哪个 python -I 运行（syncScriptPath 不需要执行位）
         *  - 没找到：安装指引（技能脚本链接到 PATH 或配 syncScriptPath）+ 主机实际搜过的目录（避免「装了却说没有」时无从排查） */
        const spFound = ss.found;
        const spFoundLine = spAvail !== true || !spFound ? null
          : (ss.mode === 'script' || spFound.script)
            ? fmt(t('spFoundScript'), { script: spFound.script, python: spFound.python })
            : fmt(t('spFoundCli'), { path: spFound.command });
        const spSearchedDirs = spAvail === false && ss.searched
          ? [...new Set([...(ss.searched.pathDirs || []), ...(ss.searched.binDirs || [])])].filter(Boolean)
          : [];
        const spSearchedLine = spSearchedDirs.length ? fmt(t('spSearched'), { dirs: spSearchedDirs.join(' · ') }) : null;
        /* 0.8.12 内置脚本：说明用的是插件自带的脚本 + 由哪个 python 跑；--check 探到缺工具就点名（比失败后再猜省事） */
        const spBundledLine = spAvail === true && ss.bundled
          ? fmt(t('spBundledScript'), { python: (spFound && spFound.python) || 'python3' }) : null;
        const spMissing = ss.bundled && ss.tools
          ? [['ytdlp', 'yt-dlp'], ['ffmpeg', 'ffmpeg'], ['ffprobe', 'ffprobe']].filter(([k]) => !ss.tools[k]).map(([, name]) => name)
          : [];
        const spToolsLine = spMissing.length ? fmt(t('spToolMissing'), { tools: spMissing.join(' / ') }) : null;
        /* 0.8.12 内置授权：脚本模式下没授权 → 一键授权（主机起 auth.py 走 PKCE，浏览器打开 Spotify 页面） */
        const spAuthState = ss.auth && ss.auth.state;
        const spCanAuthorize = spAvail === true && ss.mode === 'script' && spAuth !== true && spAuthState !== 'running';
        const spAuthBtn = spCanAuthorize ? h('div', { className: 'dshm-imp-actions' }, h('button', {
          type: 'button', className: cx('dshm-chipbtn', 'dshm-chipbtn-primary'),
          onClick: () => sync.authorize(),
        }, t('spAuthBtn'))) : null;
        const spAuthOpen = spAuthState === 'running' && ss.auth.url ? h('div', { className: 'dshm-imp-actions' },
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => { try { window.open(ss.auth.url, '_blank', 'noopener'); } catch { /* ignore */ } } }, t('spAuthOpen')),
          h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => sync.cancelAuthorize() }, t('spAuthCancel'))) : null;
        const spAuthError = spAuthState === 'error' && ss.auth.message ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, ss.auth.message) : null;
        spBody = h(Steps, null,
          h(Step, { n: 1, state: st1, title: t('spStep1') },
            h('p', { className: 'dshm-imp-hint' }, spAvail === true ? t('spStep1Ok') : t('spStep1Hint')),
            spFoundLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-path', title: spFound.script || spFound.command }, spFoundLine) : null,
            spBundledLine ? h('p', { className: 'dshm-imp-hint' }, spBundledLine) : null,
            spToolsLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-warn' }, spToolsLine) : null,
            spAvail === true ? null : h('p', { className: 'dshm-imp-hint' }, t('spInstallGuide')),
            spSearchedLine ? h('p', { className: 'dshm-imp-hint dshm-imp-hint-path', title: spSearchedDirs.join('\n') }, spSearchedLine) : null,
            spAvail === true ? null : recheck),
          h(Step, { n: 2, state: st2, title: t('spStep2') },
            h('p', { className: 'dshm-imp-hint' }, spAuth === true ? t('spStep2Ok') : spAuthState === 'running' ? t('spAuthWaiting') : spCanAuthorize ? t('spAuthHint') : t('spStep2Hint')),
            spAuthBtn, spAuthOpen, spAuthError,
            spAvail === true && !spCanAuthorize && spAuthState !== 'running' ? recheck : null),
          h(Step, { n: 3, state: st3, title: t('spStep3') },
            h('p', { className: 'dshm-imp-hint' }, t('spBody')),
            h('div', { className: 'dshm-imp-actions' }, h('button', {
              type: 'button', className: cx('dshm-chipbtn', 'dshm-chipbtn-primary', spAvail === false && 'dshm-chipbtn-off'),
              disabled: spRunning || spAvail === false,
              onClick: () => sync.start(),
            }, h(IconRefresh, { size: 13, className: spRunning ? 'dshm-spin' : undefined }),
                spRunning ? t('syncing') : t('syncBtn'))),
            h(SyncPanel, { t, sync, useSync, bare: true })));
      }

      const neQrAlive = !!s.qr && s.qr.provider === 'netease' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const qqQrAlive = !!s.qr && s.qr.provider === 'qq' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const neState = neOn ? nameOf(ne) : (neQrAlive ? t('importQrWaiting') : t('prvNeteaseHow'));
      const qqState = qqOn ? nameOf(qq) : (qqQrAlive ? t('importQrWaiting') : t(qqQr ? 'prvQqHow' : 'prvQqHowCookie'));
      const qsQrAlive = !!s.qr && s.qr.provider === 'qishui' && (s.qrPhase === 'waiting' || s.qrPhase === 'confirmed');
      const qsState = qsOn ? nameOf(qs) : (qsQrAlive ? t('importQrWaiting') : t('prvQishuiHow'));
      const spState = spAvail === false ? t('spStateNoCli') : spAvail === true ? (spAuth === false ? t('spStateNoAuth') : t('spStateReady')) : t('spStateChecking');
      /* Apple Music 行的状态文案：同步中 / 接收中 / 已同步 n 首 / 快照不完整 / 未同步 */
      const ap = (useAppleSync ? useAppleSync((x) => x) : (appleSync && appleSync.source ? appleSync.source.getSnapshot() : {})) || {};
      const apSt = ap.status || {};
      const apFav = apSt.favorites || {};
      const apProg = ap.session && ap.session.progress ? ap.session.progress : null;
      const apLoaded = ((apProg && apProg.favorites && apProg.favorites.loaded) || 0) + ((apProg && apProg.playlists && apProg.playlists.loaded) || 0);
      const apBusy = !!apSt.busy || ap.syncing || ap.importing || !!ap.session;
      const apState = apBusy ? (ap.session && apLoaded ? fmt(t('appleProgress'), { n: apLoaded, total: ((apProg.favorites && apProg.favorites.total) || 0) + ((apProg.playlists && apProg.playlists.total) || 0) }) : t('appleStateBusy'))
        : apFav.lastSyncAt ? (apFav.complete === false ? fmt(t('appleStatePartial'), { n: apFav.knownCount || 0 }) : fmt(t('appleStateReady'), { n: apFav.knownCount || 0 }))
        : t('appleStateNever');
      /* 三十一期：五个平台一排卡片（原色 logo = 点亮，灰 logo = 没登录），展开的那个正文接在网格下面、卡片位置不跳。
       * 点亮条件就是各平台 stateTone 'ok' 的条件，与同步中无关：已登录的在重新导入时仍然点亮 */
      const titles = { netease: t('importTabNetease'), qq: t('importTabQq'), qishui: t('importTabQishui'), spotify: 'Spotify', apple: t('importTabApple') };
      const spLit = spAvail === true && spAuth !== false;
      const cards = [
        h(ProviderCard, {
          provider: 'netease', icon: IconNetease, title: titles.netease, stateText: neState,
          stateTone: neOn ? 'ok' : (neQrAlive ? 'busy' : 'off'), lit: neOn, busy: neQrAlive,
          expanded: tab === 'netease', onToggle: () => toggle('netease'),
        }),
        h(ProviderCard, {
          provider: 'qq', icon: IconQQMusic, title: titles.qq, stateText: qqState, stateTone: qqOn ? 'ok' : (qqQrAlive ? 'busy' : 'off'), lit: qqOn, busy: qqQrAlive,
          expanded: tab === 'qq', onToggle: () => toggle('qq'),
        }),
        /* 0.8.25：汽水音乐「我收藏的」——主机 likedSync 为 null 或旧版主机没这个 provider 时 providers.qishui 不存在，卡照样在（点了会提示未启用） */
        h(ProviderCard, {
          provider: 'qishui', icon: IconQishui, title: titles.qishui, stateText: qsState, stateTone: qsOn ? 'ok' : (qsQrAlive ? 'busy' : 'off'), lit: qsOn, busy: qsQrAlive,
          expanded: tab === 'qishui', onToggle: () => toggle('qishui'),
        }),
        sync ? h(ProviderCard, {
          provider: 'spotify', icon: IconSpotifyLogo, title: 'Spotify', stateText: spState, /* Spotify 的 busy 文案有两种：检测中（available 未定，转圈）和待授权（available 已定，不转圈） */
          stateTone: spLit ? 'ok' : spAvail === false ? 'off' : 'busy', lit: spLit, busy: spAvail == null,
          expanded: tab === 'spotify', onToggle: () => toggle('spotify'),
        }) : null,
        /* 十九期：Apple Music（网页脚本 / Music.app / 文件导入三合一；主机 config.appleMusic=false 时不出现） */
        appleSync ? h(ProviderCard, {
          provider: 'apple', icon: IconApple, title: titles.apple, stateText: apState,
          stateTone: apBusy ? 'busy' : apFav.lastSyncAt ? 'ok' : 'off', lit: !!apFav.lastSyncAt, busy: apBusy,
          expanded: tab === 'apple', onToggle: () => toggle('apple'),
        }) : null,
      ].filter(Boolean);
      const bodies = {
        netease: neteaseBody, qq: qqBody, qishui: qishuiBody,
        spotify: sync ? spBody : null,
        apple: appleSync ? h(AppleProviderBody, { t, appleSync, useAppleSync, onViewLikes }) : null,
      };
      const openCard = cards.find((c) => c.props.expanded) || null;
      const openId = openCard ? openCard.props.provider : null;
      return h('div', { className: 'dshm-prv-wrap' },
        h('div', { className: 'dshm-prvs', role: 'list' }, cards),
        openId ? h('div', { className: 'dshm-prv-body', 'data-provider': openId, role: 'region', 'aria-label': titles[openId] }, bodies[openId]) : null);
    }

    /* ================================================================
     * 11c. History view (S3): plays, completion, skips
     * ================================================================ */
    function fmtDuration(sec, t) {
      const v = Math.max(0, Math.round(sec || 0));
      const hh = Math.floor(v / 3600), mm = Math.floor((v % 3600) / 60);
      if (t) return hh > 0 ? fmt(t('durationHours'), { h: hh, m: mm }) : fmt(t('durationMins'), { m: mm });
      return hh > 0 ? hh + 'h ' + mm + 'm' : mm + 'm';
    }

    /* 本地日期键 + 人话标签：今天 / 昨天 / 4月17日（不再是 2026-4-17） */
    function dayKeyOf(ts) {
      const d = ts ? new Date(ts) : new Date();
      return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    }
    function fmtDay(ts) {
      const d = ts ? new Date(ts) : new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function dayLabel(ts, t) {
      const d = ts ? new Date(ts) : new Date();
      if (t) {
        if (dayKeyOf(d.getTime()) === dayKeyOf(Date.now())) return t('dayToday');
        const y = new Date(); y.setDate(y.getDate() - 1);
        if (dayKeyOf(d.getTime()) === dayKeyOf(y.getTime())) return t('dayYesterday');
      }
      const now = new Date();
      /* 中日文用「4月17日」；其他语言用 4/17 —— 只看当前文案是不是中文，而不是硬编码 */
      const zh = t && /[\u4e00-\u9fff]/.test(String(t('dayToday') || ''));
      const md = zh ? (d.getMonth() + 1) + '月' + d.getDate() + '日' : (d.getMonth() + 1) + '/' + d.getDate();
      return d.getFullYear() === now.getFullYear() ? md : (zh ? d.getFullYear() + '年' + md : d.getFullYear() + '/' + md);
    }

    function HistoryView({ t, history, player, openArtistPage, artistImages, likes, useHistory, useLibrary, useArtistImages, useLikes }) {
      const s = useHistory((st) => st);
      const [notice, setNotice] = useState('');
      const tracks = useLibrary ? useLibrary((st) => st.tracks) : [];
      /* 进页即拉取；驻留期间 15s 低频轮询兜底（本机播放事件另由 report→refreshSoon 即时推送，
       * 轮询只为覆盖其它窗口写入的事件；载荷不变时 store 不通知，无重渲染开销）。 */
      useEffect(() => {
        history.load(50);
        const timer = setInterval(() => history.load(50), 15000);
        return () => clearInterval(timer);
      }, []);
      const stats = s.stats;
      const coverOf = (ev) => {
        const tr = ev.trackId && tracks.find((x) => x.id === ev.trackId);
        return tr && tr.coverUrl ? tr.coverUrl : null;
      };
      const trackForTop = (it) => (it && ((it.trackId && tracks.find((x) => x.id === it.trackId)) || (it.id && tracks.find((x) => x.id === it.id)))) || null;
      const topTracks = [];
      for (const it of (stats && stats.topSongs) || []) {
        const tr = trackForTop(it);
        if (tr && !topTracks.some((x) => x.id === tr.id)) topTracks.push(tr);
      }
      const playTopSong = (it) => {
        const tr = trackForTop(it);
        if (!tr) return;
        const idx = topTracks.findIndex((x) => x.id === tr.id);
        player.playTracks(topTracks, idx >= 0 ? idx : 0);
      };
      const daily = (stats && stats.daily) || [];
      const maxDaily = Math.max(1, ...daily.map((d) => d.plays || 0));
      const dailySum = daily.reduce((acc, d) => acc + (d.plays || 0), 0);
      /* 宿主 /history/stats 的真实字段 */
      const plays = (stats && stats.totalPlays) || 0;
      const totalSeconds = (stats && stats.totalSeconds) || 0;
      const songs = (stats && stats.uniqueSongs) || 0;
      const artists = (stats && stats.uniqueArtists) || 0;
      const skipped = (stats && stats.skippedCount) || 0;
      const completion = Math.round(((stats && stats.avgCompletion) || 0) * 100);
      const dislikes = (stats && stats.dislikes && stats.dislikes.songs) || [];
      const maxTopSong = Math.max(1, ...((stats && stats.topSongs) || []).map((x) => x.plays || 0));
      const maxTopArtist = Math.max(1, ...((stats && stats.topArtists) || []).map((x) => x.plays || 0));
      const showPlaysUnit = t('playsUnit') && t('playsUnit').toLowerCase() !== String(t('statPlays') || '').toLowerCase();
      const renderDuration = (sec) => fmtDuration(sec, t).split(/(\d+)/).map((part, idx) => {
        if (!part) return null;
        if (/^\d+$/.test(part)) return part;
        const unit = part.trim();
        return unit ? h('span', { key: idx, className: 'dshm-hist-big-unit' }, unit) : null;
      });
      const todayKey = fmtDay(Date.now());
      const weekdayOf = (iso) => {
        const dt = new Date(iso + 'T00:00:00');
        if (Number.isNaN(dt.getTime())) return iso.slice(5);
        return dt.toLocaleDateString(undefined, { weekday: 'short' });
      };

      /* 三幕结构：顶部浅底总览带（左主角数字 + 右 7 天趋势）→ 等高双卡排行 → 账本式对齐时间线 */
      const statsBlock = stats ? h(React.Fragment, null,
        h('section', { className: cx('dshm-hist-hero', !daily.length && 'dshm-hist-hero-solo') },
          h('div', { className: 'dshm-hist-overview' },
            h('div', { className: 'dshm-hist-main' },
              h('div', { className: 'dshm-hist-big-item' },
                h('span', { className: 'dshm-hist-big-label' }, t('statPlays')),
                h('span', { className: 'dshm-hist-big' }, String(plays), showPlaysUnit ? h('span', { className: 'dshm-hist-big-unit' }, t('playsUnit')) : null)),
              h('div', { className: 'dshm-hist-big-item' },
                h('span', { className: 'dshm-hist-big-label' }, t('statSeconds')),
                h('span', { className: 'dshm-hist-big' }, renderDuration(totalSeconds)))),
            h('p', { className: 'dshm-hist-foot' },
              fmt(t('histSummaryFoot'), { songs, artists, pct: completion }),
              skipped ? ' · ' + fmt(t('histSummarySkip'), { n: skipped }) : '',
              dislikes.length ? ' · ' + fmt(t('histSummaryDislike'), { n: dislikes.length }) : '')),
          daily.length ? h('div', { className: 'dshm-trend-wrap', role: 'img', 'aria-label': t('statDaily') || '7 days' },
            h('div', { className: 'dshm-trend-head' },
              h('span', { className: 'dshm-trend-title' }, t('statDaily')),
              h('span', { className: 'dshm-trend-sum' }, dailySum + ' ' + t('playsUnit'))),
            h('div', { className: 'dshm-trend-bars' },
              daily.map((d) => {
                const n = d.plays || 0;
                const isToday = d.date === todayKey;
                return h('div', { key: d.date, className: cx('dshm-bar-col', isToday && 'dshm-bar-col-today'), title: d.date + ' · ' + n },
                  h('span', { className: 'dshm-bar-val' }, n ? String(n) : '–'),
                  h('div', { className: cx('dshm-bar', isToday && 'dshm-bar-today', !n && 'dshm-bar-zero'), style: n ? { height: Math.max(4, Math.round((n / maxDaily) * 58)) + 'px' } : undefined }));
              })),
            h('div', { className: 'dshm-trend-axis' },
              daily.map((d) => {
                const isToday = d.date === todayKey;
                return h('span', { key: d.date, className: cx('dshm-bar-label', isToday && 'dshm-bar-label-today') }, isToday ? t('dayToday') : weekdayOf(d.date));
              }))) : null),
        h('div', { className: 'dshm-tops' },
          h('div', { className: 'dshm-top-col' },
            h('div', { className: 'dshm-top-title' }, t('topSongs'),
              h('button', {
                type: 'button', className: 'dshm-chipbtn dshm-col-play',
                disabled: topTracks.length === 0, title: t('playList'), 'aria-label': t('playList'),
                onClick: () => player.playTracks(topTracks, 0),
              }, h(IconPlay, { size: 13 }))),
            ((stats.topSongs || []).length
              ? stats.topSongs.map((it, i) => {
                  const tr = trackForTop(it);
                  const play = () => { setNotice(''); playTopSong(it); };
                  const explain = () => setNotice(t('topUnplayable'));
                  const ratio = Math.max(6, Math.round(((it.plays || 0) / maxTopSong) * 100));
                  return h('div', {
                    className: cx('dshm-top-row', tr ? 'dshm-top-row-click' : 'dshm-top-row-off'), key: i,
                    role: 'button', tabIndex: 0,
                    'aria-disabled': tr ? undefined : true,
                    title: tr ? t('playTrack') : t('topUnplayable'),
                    onClick: tr ? play : explain,
                    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (tr) play(); else explain(); } },
                  },
                    h('span', { className: cx('dshm-top-rank', i < 3 && 'dshm-top-rank-hi', i < 3 && 'dshm-top-rank-' + (i + 1)) }, String(i + 1)),
                    h(Thumb, { src: tr && tr.coverUrl ? tr.coverUrl : null, size: 30 }),
                    h('div', { className: 'dshm-top-info' },
                      h('span', { className: 'dshm-top-name dshm-ellipsis' }, it.title || t('untitled')),
                      it.artist ? h('span', { className: 'dshm-top-sub dshm-ellipsis' }, it.artist) : null),
                    h('span', { className: 'dshm-top-meter', 'aria-hidden': true }, h('span', { style: { width: ratio + '%' } })),
                    h('span', { className: 'dshm-count' }, (it.plays || 0) + ' ' + t('playsUnit')));
                })
              : h('div', { className: 'dshm-lyrics-hint' }, t('noSection')))),
          h('div', { className: 'dshm-top-col' },
            h('div', { className: 'dshm-top-title' }, t('topArtists')),
            ((stats.topArtists || []).length
              ? stats.topArtists.map((it, i) => {
                  const ratio = Math.max(6, Math.round(((it.plays || 0) / maxTopArtist) * 100));
                  return h('button', {
                    key: i, type: 'button', className: 'dshm-top-row dshm-top-row-artist',
                    title: t('artistOpen'), onClick: () => openArtistPage(it.name || ''),
                  },
                    h('span', { className: cx('dshm-top-rank', i < 3 && 'dshm-top-rank-hi', i < 3 && 'dshm-top-rank-' + (i + 1)) }, String(i + 1)),
                    h(ArtistAvatar, { name: it.name || '', size: 30, service: artistImages, useArtistImages }),
                    h('span', { className: 'dshm-top-name dshm-ellipsis' }, it.name || ''),
                    h('span', { className: 'dshm-top-meter', 'aria-hidden': true }, h('span', { style: { width: ratio + '%' } })),
                    h('span', { className: 'dshm-count' }, (it.plays || 0) + ' ' + t('playsUnit')));
                })
              : h('div', { className: 'dshm-lyrics-hint' }, t('noSection'))))),
        dislikes.length ? h('div', { className: 'dshm-dislikes' },
          h('div', { className: 'dshm-top-title' }, t('dislikesTitle')),
          dislikes.map((it, i) => h('div', { className: 'dshm-dislike-row', key: i },
            h('span', { className: 'dshm-ellipsis dshm-dislike-name' },
              (it.title || '') + (it.artist ? ' · ' + it.artist : '')),
            h('span', { className: 'dshm-count dshm-dislike-date' }, it.dislikedAt ? fmtDay(it.dislikedAt) : ''),
            likes ? h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-dislike-undo',
              title: t('undislikeBtn'),
              onClick: () => likes.setDislike({ artist: it.artist, title: it.title }, false),
            }, t('undislikeBtn')) : null))) : null)
        : null;

      let list;
      const events = s.events || [];
      if (s.status === 'loading' && events.length === 0) {
        list = h(React.Fragment, null,
          h('div', { className: 'dshm-lyrics-hint' }, t('historyLoading')),
          h(SkeletonRows, { t }));
      } else if (s.status === 'error' && events.length === 0) {
        list = h(EmptyState, {
          icon: h(IconAlert, { size: 30 }), tone: 'error',
          title: t('historyError'), body: s.error || '',
        }, h('button', { type: 'button', className: 'dshm-chipbtn', onClick: () => history.load(50) }, t('lyricsRetry')));
      } else if (events.length === 0) {
        list = h(EmptyState, { icon: h(PluginLogo, { size: 44, alt: '' }), title: t('historyEmpty') });
      } else {
        const groups = [];
        let last = null;
        for (const ev of events) {
          const k = dayKeyOf(ev.timestamp || Date.now());
          if (k !== last) { groups.push({ key: k, items: [] }); last = k; }
          groups[groups.length - 1].items.push(ev);
        }
        const trackById = (ev) => (ev && ev.trackId ? tracks.find((x) => x.id === ev.trackId) : null);
        const queue = [];
        for (const ev of events) {
          const tr = trackById(ev);
          if (tr && !queue.some((x) => x.id === tr.id)) queue.push(tr);
        }
        const playHistory = (ev) => {
          const tr = trackById(ev);
          if (!tr) return;
          const idx = queue.findIndex((x) => x.id === tr.id);
          player.playTracks(queue, idx >= 0 ? idx : 0);
        };
        list = h('div', { className: 'dshm-hlist' },
          h('div', { className: 'dshm-queue-head' },
            h('span', { className: 'dshm-queue-title' }, t('historyTitle')),
            h('span', { className: 'dshm-count' }, s.total + ' ' + t('playsUnit')),
            h('button', {
              type: 'button', className: 'dshm-chipbtn dshm-col-play',
              disabled: queue.length === 0,
              title: t('playList'), 'aria-label': t('playList'),
              onClick: () => player.playTracks(queue, 0),
            }, h(IconPlay, { size: 13 }))),
          groups.map((g) => h('section', { className: 'dshm-hgroup', key: g.key },
            h('div', { className: 'dshm-hgroup-label' },
              dayLabel(g.items[0].timestamp, t),
              h('span', { className: 'dshm-count' }, g.items.length + ' ' + t('playsUnit'))),
            g.items.map((ev, i) => {
              const pct = Math.round((ev.completion || 0) * 100);
              const tone = pct >= 80 ? 'good' : pct >= 40 ? 'mid' : 'low';
              const tr = trackById(ev);
              return h('div', {
                className: cx('dshm-hrow', tr && 'dshm-hrow-click'), key: i,
                role: 'listitem',
                onClick: tr ? () => playHistory(ev) : undefined,
              },
                tr
                  ? h('button', {
                    type: 'button', className: 'dshm-hrow-play',
                    'aria-label': t('playTrack') + ': ' + (ev.title || t('untitled')),
                    title: t('playTrack'),
                    onClick: (e) => { e.stopPropagation(); playHistory(ev); },
                  }, h(Thumb, { src: coverOf(ev), size: 40 }))
                  : h(Thumb, { src: coverOf(ev), size: 40 }),
                h('div', { className: 'dshm-row-info' },
                  h('div', { className: 'dshm-row-title dshm-ellipsis' }, ev.title || ev.trackId || ''),
                  ev.artist
                    ? h('button', {
                        type: 'button', className: 'dshm-row-sub dshm-ellipsis dshm-row-sub-btn',
                        title: t('artistOpen'), onClick: (e) => { e.stopPropagation(); openArtistPage(ev.artist); },
                      },
                        h(ArtistAvatar, { name: ev.artist, size: 16, service: artistImages, useArtistImages }),
                        h('span', { className: 'dshm-ellipsis' }, ev.artist))
                    : h('div', { className: 'dshm-row-sub dshm-ellipsis' }, '')),
                h('div', { className: 'dshm-hrow-meta' },
                  /* 三十二期：完成度改成一小段进度条（整段听完的占多数，不再满屏 100%）；没听完整的才把数字写出来（55% 值得注意，100% 不用）。
                   * 四格都是固定列（跳过 / 进度条 / 百分比 / 时间）：没有的格也渲染占位（visibility:hidden 或空文本），进度条和数字才不会在行间左右跳 */
                  h('span', { className: 'dshm-hskip' + (ev.skipped ? '' : ' dshm-hskip-off'), 'aria-hidden': ev.skipped ? undefined : true }, t('historySkipped')),
                  h('span', { className: 'dshm-hbar dshm-hbar-' + tone, title: t('historyComplete') + ' ' + pct + '%', role: 'img', 'aria-label': t('historyComplete') + ' ' + pct + '%' },
                    h('div', { style: { width: pct + '%' } })),
                  h('span', { className: 'dshm-hbadge dshm-hbadge-' + tone }, pct < 80 ? pct + '%' : ''),
                  h('span', { className: 'dshm-htime' },
                    ev.timestamp ? new Date(ev.timestamp).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit' }) : '')));
            }))));
      }

      return h('div', { className: 'dshm-history-page' },
        notice ? h('div', { className: 'dshm-mode-hint', role: 'status', style: { margin: '6px 8px 0' } }, notice) : null,
        statsBlock, list);
    }

    /* ================================================================
     * 11b. Lyrics panel (S2): synced LRC highlight + auto-scroll
     * ================================================================ */
    function lyricsSourceLabel(source, t) {
      if (source === 'embedded') return t('lyricsSourceEmbedded');
      if (source === 'lrclib') return t('lyricsSourceLrclib');
      if (source === 'sidecar') return t('lyricsSourceSidecar');
      if (source === 'netease') return t('lyricsSourceNetease');
      if (source === 'qq') return t('lyricsSourceQq');
      if (source === 'amll') return t('lyricsSourceAmll');
      if (source === 'web') return t('lyricsSourceWeb');
      if (source === 'manual') return t('lyricsSourceManual');
      return source || '';
    }

    /* ================================================================
     * 11b-2. 歌词修正弹窗（0.8.23）：选原因 → 换一版 / 贴一版 / 标纯音乐 / 恢复自动匹配 / 只反馈。
     * 原因和说明跟着任何一个动作一起留档（feedback.jsonl，只在本机）。
     * ================================================================ */
    const LYRICS_FIX_REASONS = ['Wrong', 'Timing', 'Text', 'Missing', 'Instrumental', 'Translation', 'Other'];

    function LyricsFixDialog({ t, track, lyrics, current, onClose }) {
      const trackId = track.id;
      const [reason, setReason] = useState(null);
      const [note, setNote] = useState('');
      const [text, setText] = useState('');
      const [cands, setCands] = useState({ status: 'loading', list: [], meta: null });
      const [busy, setBusy] = useState(null);
      const [error, setError] = useState(null);
      const closeRef = useRef(null);
      const onCloseRef = useRef(onClose);
      onCloseRef.current = onClose;

      useEffect(() => {
        let alive = true;
        setCands({ status: 'loading', list: [], meta: null });
        lyrics.candidates(trackId).then(
          (c) => { if (alive) setCands({ status: 'ready', list: (c && c.list) || [], meta: c }); },
          (err) => { if (alive) setCands({ status: 'error', list: [], error: (err && err.message) || String(err) }); },
        );
        return () => { alive = false; };
      }, [trackId]);

      /* 焦点只落一次；键盘监听不跟着每次重渲染重建（歌词面板随播放进度频繁重渲染，onClose 每次都是新函数） */
      useEffect(() => {
        if (closeRef.current && closeRef.current.focus) closeRef.current.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onCloseRef.current(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
      }, [trackId]);

      const feedback = { reason, note: note.trim() || undefined };
      const canSend = !!(feedback.reason || feedback.note);
      const isInstrumental = !!(current && (current.instrumental || current.source === 'instrumental'));

      async function run(kind, body, after) {
        setBusy(kind);
        setError(null);
        try {
          const data = await lyrics.fix(trackId, kind, body);
          if (data && data.error) throw new Error(data.message || data.error);
          if (after) after(data); else onClose();
        } catch (err) {
          setError((err && err.message) || String(err));
        } finally {
          setBusy(null);
        }
      }

      const list = cands.list || [];
      let listBody;
      if (cands.status === 'loading') listBody = h('div', { className: 'dshm-lyricsfix-empty' }, t('lyricsFixCandidatesLoading'));
      else if (cands.status === 'error') listBody = h('div', { className: 'dshm-lyricsfix-empty dshm-errorline', role: 'alert' }, t('lyricsFixCandidatesError') + '：' + cands.error);
      else if (!list.length) listBody = h('div', { className: 'dshm-lyricsfix-empty' }, t('lyricsFixCandidatesEmpty'));
      else listBody = h('div', { className: 'dshm-picker-list dshm-lyricsfix-cands', role: 'list', 'aria-label': t('lyricsFixCandidates') },
        list.map((c, i) => h('button', {
          key: c.key || i,
          type: 'button',
          role: 'listitem',
          className: cx('dshm-pick', c.current && 'dshm-pick-on'),
          'aria-current': c.current ? 'true' : undefined,
          disabled: !!busy || !!c.current,
          title: c.current ? t('lyricsFixCurrent') : t('lyricsFixUseHint'),
          onClick: () => run('pick', { candidate: { source: c.source, id: c.id, title: c.title, artists: c.artists, duration: c.duration }, ...feedback }),
        },
          h('div', { className: 'dshm-pick-main' },
            h('span', { className: 'dshm-pick-title' }, c.title || ''),
            h('span', { className: 'dshm-pick-artist' }, (c.artists || []).join(' / ') || t('unknownArtist'))),
          h('div', { className: 'dshm-pick-meta' }, [
            h('span', { key: 's' }, lyricsSourceLabel(c.source, t)),
            Number.isFinite(c.duration) ? h('span', { key: 'd' }, formatTime(Math.round(c.duration))) : null,
            c.current ? h('span', { key: 'c', className: 'dshm-lyricsfix-cur' }, t('lyricsFixCurrent')) : null,
            c.artistMatch ? h('span', { key: 'a', className: 'dshm-lyricsfix-ok' }, t('lyricsFixArtistMatch')) : null,
            c.synced ? h('span', { key: 't' }, t('lyricsFixSynced')) : null,
            c.weak ? h('span', { key: 'w', className: 'dshm-pick-flag' }, t('lyricsFixWeak')) : null,
            c.scriptMiss ? h('span', { key: 'x', className: 'dshm-pick-flag' }, t('lyricsFixScriptMiss')) : null,
          ].filter(Boolean)))));

      const pasteReady = !!text.trim();
      return h('div', {
        className: 'dshm-modal-mask', role: 'presentation',
        onClick: (e) => { if (e.target === e.currentTarget) onClose(); },
      }, h('div', { className: 'dshm-modal dshm-lyricsfix', role: 'dialog', 'aria-modal': true, 'aria-label': t('lyricsFixTitle') },
        h('div', { className: 'dshm-lyricsfix-head' },
          h('h3', { className: 'dshm-modal-title' }, t('lyricsFixTitle')),
          h(IconButton, { ref: closeRef, label: t('lyricsFixClose'), onClick: onClose, disabled: !!busy }, h(IconClose, { size: 16 }))),
        h('p', { className: 'dshm-modal-body' }, t('lyricsFixSub')),
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixReason')),
        h('div', { className: 'dshm-lyricsfix-reasons', role: 'group', 'aria-label': t('lyricsFixReason') },
          LYRICS_FIX_REASONS.map((r) => h('button', {
            key: r, type: 'button', className: cx('dshm-chipbtn', reason === r && 'dshm-chipbtn-on'),
            'aria-pressed': reason === r, disabled: !!busy,
            onClick: () => setReason(reason === r ? null : r),
          }, t('lyricsFixReason' + r)))),
        h('input', {
          className: 'dshm-lyricsfix-input', type: 'text', value: note, maxLength: 200, disabled: !!busy,
          placeholder: t('lyricsFixNotePlaceholder'), 'aria-label': t('lyricsFixNote'),
          onChange: (e) => setNote(e.target.value),
        }),
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixCandidates')),
        listBody,
        h('div', { className: 'dshm-lyricsfix-label' }, t('lyricsFixPasting')),
        h('div', { className: 'dshm-lyricsfix-paste' },
          h('textarea', {
            className: 'dshm-textarea', value: text, rows: 3, spellCheck: false, disabled: !!busy,
            placeholder: t('lyricsFixPastePlaceholder'), 'aria-label': t('lyricsFixPasting'),
            onChange: (e) => setText(e.target.value),
          }),
          h('button', {
            type: 'button', className: cx('dshm-wbtn', pasteReady && 'dshm-wbtn-primary'),
            disabled: !!busy || !pasteReady, onClick: () => run('edit', { text, ...feedback }),
          }, busy === 'edit' ? t('lyricsFixBusy') : t('lyricsFixSave'))),
        error ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), error) : null,
        h('div', { className: 'dshm-modal-actions dshm-lyricsfix-actions' },
          current && current.picked
            ? h('button', { type: 'button', className: 'dshm-wbtn', disabled: !!busy, onClick: () => run('reset', feedback) }, busy === 'reset' ? t('lyricsFixBusy') : t('lyricsFixReset'))
            : null,
          !isInstrumental
            ? h('button', { type: 'button', className: 'dshm-wbtn', disabled: !!busy, onClick: () => run('edit', { instrumental: true, ...feedback }) }, t('lyricsFixInstrumental'))
            : null,
          h('button', {
            type: 'button', className: cx('dshm-wbtn', canSend && 'dshm-wbtn-primary'),
            disabled: !!busy || !canSend, title: canSend ? undefined : t('lyricsFixSendHint'),
            onClick: () => run('feedback', feedback),
          }, busy === 'feedback' ? t('lyricsFixBusy') : t('lyricsFixSend')))));
    }

    function LyricsPanel({ t, lyrics, player, useLyrics, usePlayer, bare }) {
      const track = usePlayer((s) => s.track);
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const trackId = track ? track.id : null;
      const snap = useLyrics((s) => (s.trackId === trackId ? s : null));
      const [fixOpen, setFixOpen] = useState(false);
      useEffect(() => { setFixOpen(false); }, [trackId]);

      useEffect(() => { if (trackId) lyrics.load(trackId); }, [trackId]);

      const scrollRef = useRef(null);
      const activeRef = useRef(null);
      /* 用户刚点了某一句：短暂忽略自动滚动，免得歌词框在 seek 后「抢」回位置 */
      const seekHoldRef = useRef(0);
      const lines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      let activeIdx = -1;
      if (lines && lines.length) {
        for (let i = 0; i < lines.length; i++) {
          const tm = lines[i].time;
          if (tm == null) continue;
          if (position + 0.2 >= tm) activeIdx = i;
          else break;
        }
      }
      useEffect(() => {
        if (Date.now() < seekHoldRef.current) return;
        const el = activeRef.current, box = scrollRef.current;
        if (el && box) {
          box.scrollTo({
            top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2,
            behavior: 'smooth',
          });
        }
      }, [activeIdx]);

      if (!track || !snap) return null;

      /* 点击任意一句 → 跳到那句的时间。这是所有歌词界面的第一直觉。 */
      const playerApi = player || (usePlayer && usePlayer.getSnapshot ? usePlayer.getSnapshot() : null);
      function seekTo(line) {
        if (line.time == null || !playerApi || typeof playerApi.seek !== 'function') return;
        seekHoldRef.current = Date.now() + 900;
        playerApi.seek(line.time);
      }

      let body;
      if (snap.status === 'loading') {
        body = h('div', { className: 'dshm-lyrics-hint' }, t('lyricsLoading'));
      } else if (snap.status === 'error') {
        body = h(React.Fragment, null,
          h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('lyricsError') + '：' + snap.error),
          h('button', { type: 'button', className: 'dshm-chipbtn', style: { alignSelf: 'flex-start', margin: '6px 10px 0' }, onClick: () => lyrics.load(trackId, { force: true }) }, t('lyricsRetry')));
      } else if (!snap.data || snap.data.source === 'none' || snap.data.source === 'instrumental' || snap.data.instrumental) {
        const instrumental = !!(snap.data && (snap.data.instrumental || snap.data.source === 'instrumental'));
        body = h(React.Fragment, null,
          h('div', { className: 'dshm-lyrics-empty' },
            h('div', { className: 'dshm-lyrics-hint' }, instrumental ? t('lyricsInstrumental') : (snap.data && snap.data.message) || t('lyricsNotFound')),
            instrumental ? null : h('div', { className: 'dshm-lyrics-hint' }, t('lyricsNotFoundBody')),
            h('div', { className: 'dshm-lyricsfix-row' },
              instrumental ? null : h('button', {
                type: 'button', className: 'dshm-chipbtn',
                onClick: () => lyrics.load(trackId, { force: true }),
              }, t('lyricsSearchAgain')),
              /* 没词可以贴一版；标成了纯音乐也可以说「不是」 */
              h('button', {
                type: 'button', className: 'dshm-chipbtn', onClick: () => setFixOpen(true),
              }, instrumental ? t('lyricsFixNotInstrumental') : t('lyricsFixManualEntry')))));
      } else if (lines && lines.length) {
        body = h('div', { className: 'dshm-lyrics-scroll', ref: scrollRef, role: 'list' },
          lines.map((line, i) => h('button', {
            key: i,
            type: 'button',
            ref: i === activeIdx ? activeRef : null,
            role: 'listitem',
            className: cx('dshm-lyric-line',
              i === activeIdx && 'dshm-lyric-line-active',
              i < activeIdx && 'dshm-lyric-line-past'),
            'aria-current': i === activeIdx ? 'true' : undefined,
            disabled: line.time == null,
            onClick: () => seekTo(line),
          }, line.text || '♪')));
      } else if (snap.data && snap.data.plain) {
        body = h('div', { className: 'dshm-plain-lyrics' }, snap.data.plain);
      } else {
        body = h('div', { className: 'dshm-lyrics-hint' }, t('lyricsNone'));
      }

      const synced = !!(lines && lines.length && snap.status !== 'loading');
      const hasLyrics = !!(snap.data && snap.data.source && snap.data.source !== 'none' && snap.data.source !== 'instrumental' && !snap.data.instrumental);
      const picked = !!(snap.data && snap.data.picked);
      const openFix = () => setFixOpen(true);
      const sourceLabel = hasLyrics ? lyricsSourceLabel(snap.data.source, t) : '';
      return h('section', { className: 'dshm-lyrics', 'aria-label': t('lyricsTitle') },
        /* 头部一行：来源 → 「歌词不对？」→ 已修正 / 撤销 → （右）点击跳转提示。
         * bare（正在播放）：上面已有「歌词」页签，这里不再重复标题，来源只显示名字，入口是透明的小字按钮——一行排完不散开 */
        h('div', { className: cx('dshm-lyrics-head', bare && 'dshm-lyrics-head-bare') },
          bare ? null : h(IconNote, { size: 14 }),
          bare ? null : t('lyricsTitle'),
          hasLyrics
            ? h('span', { className: 'dshm-source-chip', title: t('lyricsSource') + ' · ' + sourceLabel },
                bare ? sourceLabel : t('lyricsSource') + ' · ' + sourceLabel)
            : null,
          hasLyrics && snap.status === 'ready'
            ? h('button', {
              type: 'button', className: cx('dshm-lyricsfix-open', !bare && 'dshm-chipbtn'), onClick: openFix,
              'aria-label': t('lyricsFixOpenAria'), title: t('lyricsFixOpen'),
            }, bare ? null : h(IconThumbDown, { size: 12 }), t('lyricsFixOpen'))
            : null,
          picked ? h('span', { className: 'dshm-source-chip dshm-source-chip-picked', title: t('lyricsFixPickedHint') }, t('lyricsFixPicked')) : null,
          picked ? h('button', {
            type: 'button', className: 'dshm-chipbtn dshm-lyricsfix-open', disabled: snap.status === 'loading',
            onClick: () => lyrics.fix(trackId, 'reset', {}).catch(() => {}),
          }, t('lyricsFixUndo')) : null,
          synced ? h('span', { className: 'dshm-lyrics-hint' }, t('lyricsClickHint')) : null),
        body,
        fixOpen && track ? portalToBody(h(LyricsFixDialog, { t, track, lyrics, current: snap.data, onClose: () => setFixOpen(false) })) : null);
    }

    /* ================================================================
     * 11c. Artist drawer (S2): intro / news / trivia / similar, cited
     * ================================================================ */
    function CiteMeta({ item, t }) {
      if (!item || (!item.source && !item.date && !item.url)) return null;
      return h('div', { className: 'dshm-acard-meta' },
        h('span', null, (item.source || t('citeSource')) + (item.date ? ' · ' + item.date : '')),
        item.url ? h('a', { href: item.url, target: '_blank', rel: 'noreferrer noopener' }, t('citeLink')) : null);
    }

    /* ================================================================
     * 12. Music panel (main slot): header + tabs + per-view body
     * ================================================================ */
    function MusicPanel({ t, player, library, lyrics, reco, playlists, download, sync, history, likes, preview, warm, openView, openArtistPage, goBack, backLabel, setMiniHidden, setComposerControls, setComposerLyrics, ui, artistImages, artistPage, onboarding, likedSync, appleSync, ingest, themeSettingsOpen, useUi, useLibrary, usePlayer, useLyrics, useReco, useDownload, useSync, useHistory, useLikes, usePreview, useWarm, useArtistImages, useArtistPage, useOnboarding, useLikedSync, useAppleSync, useIngest, usePlaylists, hostSettings, useSettings, online, useOnline, hostUpdate, useUpdate, coverAccent }) {
      const view = useUi((s) => s.view);
      const theme = useUi((s) => s.theme) || 'classic';
      const settingsFromTheme = useUi((s) => s.settingsFromTheme);
      const record = (view === 'settings' ? settingsFromTheme : theme) === 'record';
      const recordSearch = useUi((s) => s.recordSearch);
      const recordQueue = useUi((s) => s.recordQueue);
      const lyricsFixWish = useUi((s) => s.lyricsFix);
      const settingsSection = useUi((s) => s.settingsSection);
      const libTabWish = useUi((s) => s.libTabWish);
      /* 三十六期：返回时原样恢复的专辑 / 搜索词（LibraryView 挂载时消费，与 tabWish 一起清）；firstRun = 首启流程未完成，导航全部锁住 */
      const libAlbumWish = useUi((s) => s.libAlbumWish);
      const libQueryWish = useUi((s) => s.libQueryWish);
      const firstRun = useUi((s) => !!s.firstRun);
      /* 三十三期：唱片主题页脚「AI 歌单」→ 曲库·歌单子页并直接弹生成表单 */
      const playlistGenWish = useUi((s) => s.playlistGenWish);
      const playlistOpenWish = useUi((s) => s.playlistOpenId || null);
      const miniHidden = useUi((s) => s.miniHidden);
      const bg = useUi((s) => s.bg) || 'logo';
      const hasTrack = usePlayer((s) => !!s.track);
      const status = useLibrary((s) => s.status);
      const count = useLibrary((s) => s.tracks.length);
      const playing = usePlayer((s) => s.playing);
      const busy = status === 'loading';
      /* 「先随便看看」时曲库是空的，主机不会写 onboarding.json；之后曲库变非空，主机要到下一次读状态才自动标记完成。
       * 曲库数从 0 变正的那一刻替它读一次，设置页才是老用户版式（不用等刷新页面）；store 没读回来（status 非 ready）时不抢跑，免得与启动那次重读撞车 */
      useEffect(() => {
        const ob = onboarding && onboarding.source.getSnapshot();
        if (count > 0 && ob && ob.status === 'ready' && ob.completed !== true) onboarding.load();
      }, [count, onboarding]);

      /* Background loads (v9): when an artist page finishes while the user is
       * looking at another view, surface a toast that jumps straight there. */
      const pageReady = useArtistPage ? useArtistPage((snap) => snap.lastReady) : null;
      const toast = useUi((s) => s.toast);
      /* 二十五期：♥/👎 的结果走同一条轻提示——迷你条 ··· 里点「不喜欢」、曲库行点 👎 之后不再悄无声息 */
      const likeNotice = useLikes ? useLikes((s) => s.notice) : null;
      const [seenReadyAt, setSeenReadyAt] = useState(0);
      useEffect(() => {
        if (!pageReady || pageReady.at === seenReadyAt) return;
        setSeenReadyAt(pageReady.at);
        const cur = ui.getSnapshot();
        if (cur.view === 'artist' && normalizeZh(cur.artistName || '').trim() === pageReady.key) return;
        ui.set({ toast: { kind: 'artist', name: pageReady.name, at: pageReady.at } });
      }, [pageReady]);
      const [seenNoticeAt, setSeenNoticeAt] = useState(0);
      useEffect(() => {
        if (!likeNotice || !likeNotice.at || likeNotice.at === seenNoticeAt) return;
        setSeenNoticeAt(likeNotice.at);
        /* 面板重挂时 store 里的旧 notice 还在：超过 10 秒的不再弹 */
        if (Date.now() - likeNotice.at > 10000) return;
        const name = likeNotice.title || '';
        let text;
        if (likeNotice.kind === 'error') text = t('dislikeFailed') + '：' + (likeNotice.message || '');
        else if (likeNotice.kind === 'undislike') text = fmt(t('undislikeToast'), { title: name });
        else text = fmt(likeNotice.clearedLike ? t('dislikeToastCleared') : t('dislikeToast'), { title: name });
        ui.set({ toast: { kind: likeNotice.kind, text, at: likeNotice.at } });
      }, [likeNotice]);
      useEffect(() => {
        if (!toast) return undefined;
        /* 面板没挂时升起的提示（如在悬浮条 ··· 里关掉迷你条）重挂后不再补弹：超过 10 秒的直接清掉 */
        if (toast.at && Date.now() - toast.at > 10000) { ui.set({ toast: null }); return undefined; }
        const timer = setTimeout(() => ui.set({ toast: null }), toast.kind === 'artist' ? 9000 : 4000);
        return () => clearTimeout(timer);
      }, [toast]);

      /* 设置页：首启（onboarding 未完成）自动进入；老用户从右上角「设置」进入。
       * section 让「我喜欢」页的入口直接滚到「喜欢列表同步」。 */
      const openSettings = (section) => {
        const cur = ui.getSnapshot();
        /* 进入设置也压栈：退出时回到进来前的那一页（曲库带上离开时的位置，便于原样恢复） */
        const stack = cur.view !== 'settings' ? [...(cur.navStack || []), navEntry(cur)].slice(-20) : (cur.navStack || []);
        ui.set({ view: 'settings', settingsSection: section || null, settingsFromTheme: cur.theme || 'classic', navStack: stack });
      };
      const exitSettings = () => {
        const cur = ui.getSnapshot();
        /* 三十六期：首启未完成——设置页自己的出口（完成 / 跳过）走 onRoute，这里的退出（返回键 / Esc / 遮罩）一律不生效 */
        if (cur.firstRun) return;
        const stack = cur.navStack || [];
        const top = stack[stack.length - 1];
        const changed = cur.settingsFromTheme !== (cur.theme || 'classic');
        if (top && !changed) ui.set({ ...restoreEntry(top), navStack: stack.slice(0, -1) });
        else ui.set({ view: themeHome(cur.theme), settingsSection: null, navStack: [] });
      };

      /* 全局键盘快捷键（桌面端肌肉记忆）：必须放在所有条件 return 之前，严守 React Hooks 顺序。
       * Space 播放/暂停 · ←/→ 快退/快进 5 秒 · ⌘/Ctrl+K 聚焦搜索 · Esc 退回上一页或清空搜索。 */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const onKey = (e) => {
          const el = e.target && e.target.tagName ? e.target : null;
          const typing = el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || (e.target && e.target.isContentEditable));
          const mod = e.metaKey || e.ctrlKey;
          if (mod && (e.key === 'k' || e.key === 'K')) {
            const inp = document.querySelector('.dshm-panel .dshm-search input');
            if (inp) { e.preventDefault(); inp.focus(); inp.select && inp.select(); }
            else if (record && view === 'record') { e.preventDefault(); openView('library', { recordSearch: true }); }
            return;
          }
          if (typing && !(record && e.key === 'Escape')) return;
          if (e.code === 'Space' || e.key === ' ') {
            /* 按钮与链接上的 Space 本身就是点击：不要劫持 */
            if (el && /^(BUTTON|A)$/.test(el.tagName)) return;
            e.preventDefault();
            player.toggle();
            return;
          }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            if (el && (/^(BUTTON|A)$/.test(el.tagName) || (el.getAttribute && el.getAttribute('role') === 'slider'))) return;
            const st = player.source && player.source.getSnapshot ? player.source.getSnapshot() : null;
            if (st && st.duration > 0) {
              e.preventDefault();
              const delta = e.key === 'ArrowRight' ? 5 : -5;
              player.seek(Math.max(0, Math.min(st.duration, (st.position || 0) + delta)));
            }
            return;
          }
          if (e.key === 'Escape') {
            if (view === 'settings') {
              /* 三十六期：首启未完成时 Esc 不能退出设置（锁在 ui.firstRun 上：boot 置位，完成 / 跳过解除） */
              if (!firstRun) { e.preventDefault(); exitSettings(); }
              return;
            }
            if (view === 'artist') { e.preventDefault(); goBack(); return; }
            const inp = document.querySelector('.dshm-panel .dshm-search input');
            if (inp && inp.value && (!record || document.activeElement === inp)) {
              e.preventDefault();
              window.dispatchEvent(new CustomEvent('dshm:clear-search'));
              return;
            }
            /* 三十六期：Esc 分层——曲库里先退页内的一层（专辑页 / 歌单详情），退到底了再退页面（唱片主题关抽屉）。
             * 「现在在哪」取 ui.libLoc（LibraryView 上报）；页内层各自监听事件就地关闭 */
            const loc = view === 'library' ? (ui.getSnapshot().libLoc || null) : null;
            if (loc && !(inp && inp.value)) {
              const layer = loc.album ? 'dshm:close-album' : loc.playlistId ? 'dshm:close-playlist' : null;
              if (layer) { e.preventDefault(); window.dispatchEvent(new CustomEvent(layer)); return; }
            }
            if (record && view !== 'record') {
              e.preventDefault();
              goBack();
            }
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [view, player, goBack, onboarding, record, openView, firstRun]);

      /* 二十六期：面板挂载 = 用户正看着面板 → 悬浮迷你条让位（底部播放栏接管走带，不再压在列表右下角）；
       * 卸载（切到别的面板）再还回来。和快捷键一样必须放在所有条件 return 之前，严守 Hooks 顺序。 */
      useEffect(() => {
        if (!ui || typeof ui.set !== 'function') return undefined;
        ui.set({ panelActive: true });
        return () => ui.set({ panelActive: false });
      }, [ui]);

      /* 底部播放栏：有已加载曲目就显示（暂停也显示，不随播放状态跳动）。设置页同样铺——
       * 悬浮条在面板内一律让位，这里若没有走带，设置页就成了唯一一处控制不了播放的地方。 */
      const bar = hasTrack
        ? h(PlayBar, { t, player, lyrics, useLyrics, likes, useLikes, usePlayer, openNow: () => openView('now'), openLyricsFix: () => openView('now', { lyricsFix: true }), openArtistPage, miniHidden, setMiniHidden })
        : null;

      const settings = view === 'settings' ? h(SettingsView, {
        t, onboarding, useOnboarding, sync, useSync, likedSync, useLikedSync, appleSync, useAppleSync,
        useUi, useLikes, likes, library, theme, themeSettingsOpen, player, usePlayer, hostSettings, useSettings,
        updateCheck: hostUpdate, useUpdate,
        onComposerControls: setComposerControls,
        onComposerLyrics: setComposerLyrics,
        onTheme: (id) => { ui.set({ theme: id }); writePrefs({ theme: id }); },
        onBg: (id) => { ui.set({ bg: id }); writePrefs({ bg: id }); },
        section: settingsSection,
        onViewLikes: () => {
          const home = themeHome(ui.getSnapshot().theme);
          /* 首启里点「去我喜欢入库」是一条合法的离开路径：一并解除首启锁，不然人会站在曲库里却哪儿也去不了 */
          ui.set({ view: 'library', settingsSection: null, libTabWish: 'likes', navStack: home === 'record' ? [{ view: home }] : [], firstRun: false });
        },
        onExit: exitSettings,
        onRoute: (target) => {
          const home = themeHome(ui.getSnapshot().theme);
          if (target === 'library' || target === 'likes') {
            library.load();
            setTimeout(() => library.load(), 1500);
          }
          const next = target === 'likes' ? { view: 'library', libTabWish: 'likes' }
            : { view: home === 'record' || target === 'library' ? home : 'reco' };
          ui.set({ ...next, settingsSection: null, navStack: target === 'likes' && home === 'record' ? [{ view: home }] : [], firstRun: false });
        },
      }) : null;

      if (settings && !record) {
        return h('div', { className: 'dshm-panel', 'data-dshm-view': 'settings' },
          h(BgLayer, { bg, kind: 'panel' }), settings, bar);
      }

      const tabs = [
        { id: 'library', label: t('tabLibrary') },
        { id: 'reco', label: t('tabReco') },
        { id: 'now', label: t('tabNow'), dot: playing },
        { id: 'history', label: t('tabHistory') },
      ];

      const openPlaylist = (id) => openView('library', { libTabWish: 'playlists', playlistOpenId: id }); // 在曲库页里调用时 navStack 不变（prev === view）
      const libraryProps = { t, player, library, sync, download, preview, likes, openArtistPage, artistImages, likedSync, openSettings, ingest, warm,
        useLikes, useSync, useDownload, useLibrary, usePlayer, useArtistImages, useLikedSync, useIngest, useOnline,
        online,
        playlists, usePlaylists, genWish: playlistGenWish, onGenWishDone: () => ui.set({ playlistGenWish: false }),
        openNow: () => openView('now'), history, useHistory,
        openWish: playlistOpenWish, onOpenWishDone: () => ui.set({ playlistOpenId: null }),
        openPlaylist };
      /* 三十三期④：正在播放页的「来自歌单 / 来自我喜欢」胶囊 → 回到那张列表；从正在播放页过去时带返回栈（返回键回到正在播放）。 */
      const openSource = (src) => {
        if (!src) return;
        if (src.kind === 'playlist' && src.id) openPlaylist(src.id);
        else if (src.kind === 'likes') openView('library', { libTabWish: 'likes' });
        /* §3.17：在线歌单——回「我喜欢」并直接打开那张歌单（已经退出登录的话，sync 会把开着的详情关掉） */
        else if (src.kind === 'online' && src.provider && src.id != null && online && typeof online.openPlaylist === 'function') {
          openView('library', { libTabWish: 'likes' });
          online.openPlaylist({ provider: src.provider, id: src.id, name: src.title || '' });
        }
      };
      const recoProps = { t, reco, download, player, library, likes, preview, history, openArtistPage, warm,
        useReco, useDownload, useLibrary, useLikes, usePlayer, useHistory, useWarm };
      const nowProps = { t, player, lyrics, usePlayer, useLyrics, openView, openArtistPage, artistImages, useArtistImages, likes, useLikes, openSource, coverAccent };
      const body = view === 'library'
        /* 三十六期：tabWish 之外再带专辑 / 搜索词两个愿望（返回时原样恢复）；onLocChange 收曲库「现在在哪」——离开时压栈，返回时从这里回到原位 */
        ? h(LibraryView, { ...libraryProps, tabWish: libTabWish, focusSearch: record && recordSearch,
            albumWish: libAlbumWish, queryWish: libQueryWish, onLocChange: (loc) => ui.set({ libLoc: loc }),
            onTabWishDone: () => ui.set({ libTabWish: null, libAlbumWish: null, libQueryWish: null }) })
        : view === 'reco'
          ? h(RecoView, { ...recoProps, onStage: record })
          : view === 'artist'
            ? h(ArtistPageView, { t, reco, player, likes, preview, library, openView, openArtistPage, goBack, backLabel, artistImages, artistPage, warm, useUi, useLikes, useLibrary, usePlayer, useWarm, useArtistImages, useArtistPage })
            : view === 'history'
              ? h(HistoryView, { t, history, player, openArtistPage, artistImages, likes, useHistory, useLibrary, useArtistImages, useLikes })
              : view === 'now' ? h(NowPlayingView, { ...nowProps, rightTabWish: record && recordQueue ? 'queue' : null, fixWish: !!lyricsFixWish, onFixWishDone: () => ui.set({ lyricsFix: false }) }) : null;

      const toastNode = toast
        ? h('div', { className: cx('dshm-toast', toast.kind === 'error' && 'dshm-toast-error'), role: 'status' },
            h('span', { className: 'dshm-toast-icon' },
              toast.kind === 'dislike' ? h(IconThumbDown, { size: 14 })
                : toast.kind === 'error' ? h(IconClose, { size: 14 })
                  : toast.kind === 'mini' ? h(toast.on ? IconMini : IconMiniOff, { size: 14 })
                    : h(IconCheck, { size: 14 })),
            toast.kind === 'artist'
              ? h('button', {
                type: 'button', className: 'dshm-toast-main',
                onClick: () => { ui.set({ toast: null }); openArtistPage(toast.name); },
              }, t('artistReadyToast') + ' · ' + toast.name)
              : h('span', { className: 'dshm-toast-text' }, toast.text || t('pageReadyToast')),
            h('button', {
              type: 'button', className: 'dshm-toast-x', 'aria-label': t('closeNotice'),
              onClick: () => ui.set({ toast: null }),
            }, h(IconClose, { size: 12 })))
        : null;

      if (record) {
        const label = settings ? t('settingsTitle') : view === 'artist' ? t('artistPageTitle') : tabs.find((tab) => tab.id === view)?.label;
        return h(React.Fragment, null,
          h('div', { className: 'dshm-panel dshm-record-panel', 'data-dshm-theme': 'record' },
            h(RecordStage, { t, bg, blocked: !!label, libraryProps, recoProps, nowProps, history, useHistory,
              miniHidden, setMiniHidden, openSettings, openView }),
            label ? h(RecordSheet, {
              key: view, t, label, settings: !!settings, onClose: settings ? exitSettings : goBack,
              bar: view === 'now' ? null : bar,
            }, settings || body) : null),
          toastNode);
      }

      return h(React.Fragment, null,
        h('div', { className: 'dshm-panel' },
          h(BgLayer, { bg, kind: 'panel' }),
          h('header', { className: 'dshm-header' },
            h('div', { className: 'dshm-header-inner' },
              h('div', { className: 'dshm-title-row' },
                h('span', { className: 'dshm-title-logo', 'aria-hidden': true }, h(PluginLogo, { size: 22, alt: '' })),
                h('h1', { className: 'dshm-title' }, t('panel')),
                h('span', { className: 'dshm-count' }, count > 0 ? count + ' ' + t('tracksUnit') : ''),
                h('div', { className: 'dshm-header-actions' },
      /* 迷你条开关已搬到面板底部播放栏（二十六期）：它管的是「面板外」的悬浮条，面板内的走带就在脚下 */
                  h('button', {
                    type: 'button', className: 'dshm-chipbtn dshm-chipbtn-icon',
                    title: t('settingsHint'), 'aria-label': t('settingsTitle'), onClick: () => openSettings(),
                  }, h(IconGear, { size: 14 })),
                  /* 「重新扫描」是曲库维护动作：只在曲库页出现，不再霸占全站右上角 */
                  view === 'library' ? h('button', {
                    type: 'button', className: 'dshm-chipbtn', disabled: busy,
                    onClick: () => library.rescan(),
                  }, h(IconRefresh, { size: 14, className: busy ? 'dshm-spin' : undefined }), busy ? t('rescanning') : t('rescan')) : null)),
              h('nav', { className: 'dshm-tabs', role: 'tablist', 'aria-label': t('panel') },
                tabs.map((tab) => h('button', {
                  key: tab.id, type: 'button', role: 'tab',
                  className: 'dshm-tab', 'aria-selected': view === tab.id,
                  onClick: () => openView(tab.id),
                }, tab.label, tab.dot ? h('span', { className: 'dshm-tab-dot', 'aria-hidden': true }) : null))))),
          h('div', { className: 'dshm-body', role: 'tabpanel' }, body),
          bar),
        toastNode);
    }

    /* ================================================================
     * 13. Sidebar panel icon (sidebar.panellist owner props)
     * ================================================================ */
    function PanelIcon({ size, active }) {
      /* 侧栏入口是跨页面常驻的唯一品牌位：用真实 logo（透明底 PNG）。
       * active 不改图色（PNG 是固定色），给外层加圆角底色；取不到图时 PluginLogo 自行退回 FishLogo。 */
      const s = size || 18;
      return h('span', {
        className: cx('dshm-panel-icon', active && 'dshm-panel-icon-on'),
        style: { width: s, height: s }, 'aria-hidden': true,
      }, h(PluginLogo, { size: s, alt: '' }));
    }

    /* ================================================================
     * 13b. Play bar (docked at the bottom of the music panel — 二十六期)
     * ================================================================ */
    function PlayBarLyricLines({ lines, activeIdx, playing, seekVersion }) {
      const [frame, setFrame] = useState(() => ({ lines, activeIdx, seekVersion, animated: false }));
      let animated = frame.animated;
      if (frame.lines !== lines || frame.activeIdx !== activeIdx || frame.seekVersion !== seekVersion) {
        // Keep the animation decision with the lyric frame so timeupdate ticks don't interrupt it.
        animated = playing && frame.lines === lines && frame.activeIdx + 1 === activeIdx
          && frame.seekVersion === seekVersion;
        setFrame({ lines, activeIdx, seekVersion, animated });
      }
      return h('span', {
        key: activeIdx,
        className: cx('dshm-playbar-lyric-lines', animated && 'dshm-playbar-lyric-step'),
        'aria-hidden': true,
      },
        ['prev', 'current', 'next'].map((slot, offset) => {
          const index = activeIdx + offset - 1;
          const instrumental = slot === 'current' ? '♪' : '';
          const text = lines[index] ? lines[index].text || instrumental : '';
          const outgoing = animated && lines[index - 1] ? lines[index - 1].text || instrumental : '';
          return h('span', { key: slot, className: 'dshm-playbar-lyric-line dshm-playbar-lyric-' + slot },
            h('span', { className: 'dshm-playbar-lyric-text dshm-ellipsis' }, text),
            outgoing ? h('span', { className: 'dshm-playbar-lyric-out dshm-ellipsis' }, outgoing) : null);
        }));
    }

    /* ================================================================
     * §3.3 睡眠定时器（思路来自 dsh-music-panel 的 sleep-timer，代码自写）
     * 状态全在 player（挂在 apply() 根上，不随面板 / 槽位卸载）：sleepAt 截止时间戳、sleepAfter 播完这首停、sleepLeftMs 倒计时。
     * 入口两处：播放栏右端一枚轮换键（条面上不放菜单）；迷你条 ··· 菜单里一组五项。
     * ================================================================ */
    function sleepBadgeText(t, sleepAfter, sleepLeftMs) {
      if (sleepAfter) return t('sleepAfterShort');
      return sleepLeftMs > 0 ? t('sleepLeft', { time: formatTime(Math.ceil(sleepLeftMs / 1000)) }) : '';
    }
    function SleepMenuItems({ t, player, usePlayer, onPick }) {
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepMinutes = usePlayer((s) => s.sleepMinutes);
      const counting = !sleepAfter && sleepLeftMs > 0;
      const pick = (fn) => () => { if (typeof onPick === 'function') onPick(); fn(); };
      return h('div', { className: 'dshm-mini-menugroup', role: 'group', 'aria-label': t('sleepTitle') },
        h('div', { className: 'dshm-mini-menulabel' }, h('span', null, t('sleepTitle')),
          sleepAfter || counting ? h('span', { className: 'dshm-count' }, sleepBadgeText(t, sleepAfter, sleepLeftMs)) : null),
        player.sleepChoices.map((m) => h('button', {
          type: 'button', role: 'menuitemradio', className: cx('dshm-mini-menuitem', counting && sleepMinutes === m && 'dshm-mini-menuitem-on'),
          'aria-checked': counting && sleepMinutes === m, onClick: pick(() => player.setSleep(m)),
        }, h(IconMoon, { size: 14 }), h('span', null, t('sleepMinutes', { m })))),
        h('button', {
          type: 'button', role: 'menuitemcheckbox', className: cx('dshm-mini-menuitem', sleepAfter && 'dshm-mini-menuitem-on'),
          'aria-checked': !!sleepAfter, onClick: pick(() => player.setSleepAfter(!sleepAfter)),
        }, h(IconMoon, { size: 14 }), h('span', null, t('sleepAfterTrack'))),
        h('button', {
          type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem', disabled: !sleepAfter && !counting,
          onClick: pick(() => player.clearSleep()),
        }, h(IconClose, { size: 13 }), h('span', null, t('sleepCancel'))));
    }
    function SleepButton({ t, player, usePlayer }) {
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const on = !!sleepAfter || sleepLeftMs > 0;
      return h(IconButton, {
        label: t('sleepTitle'),
        title: on ? t('sleepTitle') + ' · ' + sleepBadgeText(t, sleepAfter, sleepLeftMs) + ' · ' + t('sleepCycleHint') : t('sleepHint'),
        className: cx('dshm-playbar-sleep', on && 'dshm-iconbtn-active'),
        onClick: () => player.cycleSleep(),
      }, h(IconMoon, { size: 16 }));
    }
    function PlayBar({ t, player, lyrics, useLyrics, likes, useLikes, usePlayer, openNow, openLyricsFix, openArtistPage, miniHidden, setMiniHidden }) {
      const track = usePlayer((s) => s.track);
      const playing = usePlayer((s) => s.playing);
      const position = usePlayer((s) => s.position);
      const seekVersion = usePlayer((s) => s.seekVersion);
      const duration = usePlayer((s) => s.duration);
      const error = usePlayer((s) => s.error);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const trackId = track ? track.id : null;
      const snap = useLyrics((s) => (trackId && s && s.trackId === trackId ? s : null));
      /* §3.3 睡眠定时器：歌名旁的小标——倒计时，或「播完这首停」 */
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepText = sleepBadgeText(t, sleepAfter, sleepLeftMs);
      /* §3.2 重开之后摆回来的那一首：歌名旁标出上次听到的位置 */
      const resumable = usePlayer((s) => s.resumable);
      const resumeText = resumable ? fmt(t('resumeAt'), { time: formatTime(position) }) : '';
      const dislikedNow = useLikes ? (useLikes((st) => !!(track && (st.dislikes || {})[likeKey(track)])) || false) : false;
      const mode = modeMeta(t, shuffle, repeat);
      const rawLines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      const lines = useMemo(() => (rawLines || []).filter((line) => Number.isFinite(line?.time)), [rawLines]);
      useEffect(() => { if (trackId) lyrics.load(trackId); }, [trackId]);
      /* 冷门歌要跨好几个渠道找，超过 1.5 秒还在 loading 就先给一句「正在找歌词…」，
       * 别让人对着空白以为又没提示。1.5 秒内返回的常见情况仍然不闪。 */
      const [slowLoading, setSlowLoading] = useState(false);
      useEffect(() => {
        setSlowLoading(false);
        if (!trackId || !snap || snap.status !== 'loading') return undefined;
        const timer = setTimeout(() => setSlowLoading(true), 1500);
        return () => clearTimeout(timer);
      }, [trackId, snap && snap.status]);
      if (!track) return null;
      const frac = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
      const artist = track.artist || '';
      const titleText = track.title || t('untitled');
      /* 当前歌词行：与迷你条 / 正在播放页同一算法（position + 0.2s 容差，取最后一条已到时间的行） */
      let activeIdx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (position + 0.2 < lines[i].time) break;
        activeIdx = i;
      }
      const activeLine = activeIdx >= 0 ? (lines[activeIdx].text || '♪') : '';
      /* 前奏（还没到第一句）与整首没有同步歌词是两种不同的空白：前者给倒计时 + 首句预览，
       * 后者给一枚纯音乐 / 暂无同步歌词胶囊。歌词还在加载时两者都不成立，保持空。 */
      /* source:none 的载荷 data 是 null（不是「没有 data 就是还没加载」）：
       * 以前把 data 也写进 ready 判断，导致「确实没歌词」永远进不了下面的提示分支。 */
      const lyrReady = !!(snap && snap.status === 'ready');
      const lyrFailed = !!(snap && snap.status === 'error');
      const firstLine = lines.length > 0 ? lines[0] : null;
      const intro = !!(lyrReady && firstLine && activeIdx < 0);
      const introLead = intro ? Math.max(0, Math.ceil(firstLine.time - position)) : 0;
      const introLine = intro ? (firstLine.text || '♪') : '';
      const noLyrics = !!(lyrReady && !firstLine);
      const instrumental = !!(snap && (snap.data?.instrumental || snap.data?.source === 'instrumental'));
      const plainOnly = !!(snap && snap.data && !snap.data.synced && snap.data.plain && !instrumental);
      const noLyricsLabel = noLyrics ? (instrumental ? t('barInstrumental') : plainOnly ? t('barNoSynced') : t('barNoLyrics')) : '';
      const lyricAria = activeLine ? t('miniLyrics') + '：' + activeLine
        : intro ? t('barIntroAria', { time: formatTime(introLead), line: introLine })
          : noLyrics ? (instrumental ? t('barInstrumentalAria') : plainOnly ? t('barNoSyncedAria') : t('barNoLyricsAria'))
            : lyrFailed ? t('barLyricsErrorAria') : slowLoading ? t('lyricsLoading') : t('openNow');
      const modeActive = !!(shuffle || repeat === 'one');
      /* 条面上没绑功能的区域——封面、间距、时间文字、未知歌手 / 报错占位、隐藏态控件让出的空白——
       * 轻点即进「正在播放」（与 Apple Music / Spotify 底部条同一惯例）。按钮 / 滑块 / 链接各自处理，不冒泡到这里；
       * 拖选文字后松手浏览器也会派发 click，那不算点击。 */
      const onBarClick = (e) => {
        const el = e.target;
        if (el && typeof el.closest === 'function' && el.closest('button, a, input, textarea, select, [role="slider"], [role="button"], [role="menuitem"]')) return;
        const sel = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? window.getSelection() : null;
        if (sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
        openNow();
      };
      return h('footer', { className: cx('dshm-playbar', activeLine && 'dshm-playbar-lyric-on'), role: 'region', 'aria-label': t('barLabel'), onClick: onBarClick },
        /* 歌词可用键盘打开「正在播放」；没有可显示的行时只留位置，不再用「歌名 · 歌手」顶上（歌名 / 歌手在封面旁常驻）。 */
        h('button', {
          type: 'button', className: 'dshm-playbar-lyric',
          title: t('openNow'), 'aria-label': lyricAria,
          onClick: openNow,
        }, activeLine
          ? h(PlayBarLyricLines, { key: trackId, lines, activeIdx, playing, seekVersion })
          : intro
            ? h('span', { className: 'dshm-playbar-intro' },
              h('span', { className: cx('dshm-playbar-intro-pill', !playing && 'dshm-playbar-intro-pill-paused') },
                h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                h('span', null, t('barIntro')),
                h('span', null, formatTime(introLead))),
              h('span', { className: 'dshm-playbar-intro-line dshm-ellipsis' }, introLine))
            : noLyrics
              ? h('span', { className: 'dshm-playbar-intro' },
                h('span', { className: cx('dshm-playbar-intro-pill', !playing && 'dshm-playbar-intro-pill-paused') },
                  h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                  h('span', null, noLyricsLabel)),
                h('span', { className: 'dshm-playbar-intro-hint' }, instrumental ? t('barInstrumentalHint') : plainOnly ? t('barNoSyncedHint') : t('barNoLyricsHint')))
              : lyrFailed
                ? h('span', { className: 'dshm-playbar-intro' },
                  h('span', { className: 'dshm-playbar-intro-pill' }, h(IconAlert, { size: 11 }), h('span', null, t('barLyricsError'))),
                  h('span', { className: 'dshm-playbar-intro-hint' }, t('barLyricsErrorHint')))
                : slowLoading
                  ? h('span', { className: 'dshm-playbar-intro' },
                    h('span', { className: 'dshm-playbar-intro-pill' },
                      h('span', { className: 'dshm-playbar-intro-eq', 'aria-hidden': true }, h('i'), h('i'), h('i')),
                      h('span', null, t('lyricsLoading'))))
                  : null),
        h('div', { className: 'dshm-playbar-info' },
          h(Cover, { track, size: 40 }),
          h('div', { className: 'dshm-playbar-text' },
            h('span', { className: 'dshm-playbar-titlerow' },
              h('button', {
                type: 'button', className: 'dshm-playbar-title dshm-ellipsis',
                title: t('openNow'), 'aria-label': t('openNow'), onClick: openNow,
              }, titleText),
              /* §3.16 平台 30s 试听：标出来，别让人以为整首都在放 */
              track.preview ? h('span', { className: 'dshm-playbar-badge', title: t('preview30sTitle') }, t('preview30s')) : null,
              /* §3.3 睡眠定时器：倒计时（或「播完这首停」）挂在歌名旁 */
              sleepText ? h('span', { className: 'dshm-playbar-badge dshm-playbar-sleepbadge', title: t('sleepTitle') }, sleepText) : null,
              resumeText ? h('span', { className: 'dshm-playbar-badge dshm-playbar-resumebadge', title: t('resumeAtTitle') }, resumeText) : null),
            error
              ? h(PlayError, { t, player, usePlayer, className: 'dshm-playbar-artist dshm-playbar-artist-static dshm-playbar-error dshm-ellipsis' })
              : artist
                ? h('button', {
                  type: 'button', className: 'dshm-playbar-artist dshm-ellipsis',
                  title: t('artistOpen'), 'aria-label': t('artistOpen'), onClick: () => openArtistPage(artist),
                }, artist)
                : h('span', { className: 'dshm-playbar-artist dshm-playbar-artist-static dshm-ellipsis' }, t('unknownArtist')))),
        duration > 0 ? h('div', { className: 'dshm-playbar-progress', 'aria-hidden': true },
          h('span', { style: { width: (frac * 100) + '%' } })) : null,
        h('div', { className: 'dshm-playbar-ui' },
          h('div', { className: 'dshm-playbar-controls' },
            h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 16 })),
            h('button', {
              type: 'button', className: 'dshm-playbar-play',
              'aria-label': playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
              title: playing ? t('pause') : resumable ? t('resumePlay') : t('play'),
              onClick: () => player.toggle(),
            }, h(playing ? IconPause : IconPlay, { size: 16 })),
            h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 16 }))),
          h('div', { className: 'dshm-playbar-seek' },
            h('span', { className: 'dshm-time' }, formatTime(position)),
            h(Slider, {
              value: frac, label: t('seekLabel'), disabled: !(duration > 0),
              onChange: (f) => player.seek(f * duration),
            }),
            h('span', { className: 'dshm-time dshm-time-end' }, formatTime(duration))),
          /* 右端平铺（不再套 ··· 菜单）：♥ / 👎 对这首歌的态度 → 播放模式 → 迷你条开关管「面板外」的那条 */
          h('div', { className: 'dshm-playbar-side' },
            likes ? h(LikeButton, { t, item: track, likes, useLikes, size: 15, className: 'dshm-playbar-like' }) : null,
            likes
              /* 👎 与迷你条 ··· 里的同义：只针对这一首，点一下标记、再点取消 */
              ? h(IconButton, {
                label: dislikedNow ? t('undislikeBtn') : t('dislikeBtn'), title: t('miniDislikeHint'),
                className: 'dshm-playbar-dislike', active: dislikedNow,
                onClick: () => likes.setDislike(track, !dislikedNow),
              }, h(IconThumbDown, { size: 16, style: dislikedNow ? { fill: 'currentColor' } : undefined }))
              : null,
            /* 0.8.23：「歌词不对」轻量入口——有曲目就显示（没词也能进去贴一版），点一下到「正在播放」直接开修正弹窗 */
            track && lyrReady && openLyricsFix
              ? h(IconButton, {
                label: t('lyricsFixOpenAria'), title: t('lyricsFixOpen'),
                className: 'dshm-playbar-lyricsfix', onClick: openLyricsFix,
              }, h(IconLyricFix, { size: 16 }))
              : null,
            /* §3.3 睡眠定时器：到点自动暂停。条面上不放菜单，一枚键轮换：关 → 15 → 30 → 60 分钟 → 播完这首停 → 关（与迷你条 ··· 里同一套） */
            h(SleepButton, { t, player, usePlayer }),
            /* 播放模式：顺序 / 列表循环 / 单曲循环 / 随机，点一下换一种（与迷你条 ··· 里同一套 cycleMode） */
            h(IconButton, {
              label: mode.label, title: mode.hint + ' · ' + t('modeCycleHint'),
              className: cx('dshm-playbar-mode', modeActive && 'dshm-iconbtn-active'),
              onClick: () => player.cycleMode(),
            }, h(mode.icon, { size: 16 })),
            /* 迷你条开关（二十六期从报头搬来）：它管的是「面板外的悬浮条」，面板内走带就在脚下；图标 / 底色 / 标签按开关态切换（二十九期） */
            h(MiniToggle, { t, miniHidden, setMiniHidden, className: 'dshm-playbar-toggle' }))));
    }

    /* ================================================================
     * 14. Mini player (shell.overlay — mounted across navigation)
     * ================================================================ */
    function MiniPlayer({ t, player, lyrics, artistImages, likes, useLikes, usePlayer, useUi, useLyrics, useArtistImages, openNow, openLyricsFix, openArtistPage, setMiniHidden, setMiniCollapsed, publishRect, coverAccent }) {
      const track = usePlayer((s) => s.track);
      /* §3.13：迷你条的底纹和进度条跟封面主色走；取不到回主题品牌色 */
      const coverAccentColor = useCoverAccent(coverAccent, track ? track.coverUrl : null);
      const playing = usePlayer((s) => s.playing);
      const position = usePlayer((s) => s.position);
      const duration = usePlayer((s) => s.duration);
      const error = usePlayer((s) => s.error);
      /* §3.3 睡眠定时器：··· 的提示里带剩余时间 */
      const sleepAfter = usePlayer((s) => s.sleepAfter);
      const sleepLeftMs = usePlayer((s) => s.sleepLeftMs);
      const sleepText = sleepBadgeText(t, sleepAfter, sleepLeftMs);
      /* §3.2：摆回来的那一首——播放键叫「继续播放」，··· 的提示里带「上次听到」 */
      const resumable = usePlayer((s) => s.resumable);
      const resumeText = resumable ? fmt(t('resumeAt'), { time: formatTime(position) }) : '';
      const hidden = useUi((s) => s.miniHidden);
      const collapsed = useUi((s) => s.miniCollapsed);
      const bg = useUi((s) => s.bg) || 'logo';
      /* 二十六期：音乐面板正开着时让位——走带由面板底部播放栏接管，悬浮条不再压在列表右下角 */
      const panelActive = !!useUi((s) => s.panelActive);
      /* 借鉴清单 §3.7：聊天框播放控制开着且有歌时也整体让位（迷你条与三颗钮是两套走带，不同时出现） */
      const composerCtl = !!useUi((s) => s.composerControls);
      const shuffle = usePlayer((s) => s.shuffle);
      const repeat = usePlayer((s) => s.repeat);
      const mode = modeMeta(t, shuffle, repeat);
      const trackId = track ? track.id : null;
      /* 九期：👎 收进 ··· 菜单（不占条面、离「下一首」远）；只针对这一首，不屏蔽歌手 */
      const dislikedNow = useLikes ? (useLikes((st) => !!(track && (st.dislikes || {})[likeKey(track)])) || false) : false;
      const snap = useLyrics((s) => (s.trackId === trackId ? s : null));
      const [pos, setPos] = useState(() => readPrefs().miniPos || null);
      const [fabPos, setFabPos] = useState(() => readPrefs().miniFabPos || null);
      const [dragging, setDragging] = useState(false);
      const [menuOpen, setMenuOpen] = useState(false);
      const menuRef = useRef(null);
      const boxRef = useRef(null);
      const dragRef = useRef(null);
      /* ··· 菜单：点外面 / Esc 关闭 */
      useEffect(() => {
        if (!menuOpen) return () => {};
        const onDoc = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setMenuOpen(false); } };
        document.addEventListener('pointerdown', onDoc, true);
        document.addEventListener('keydown', onKey, true);
        return () => { document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true); };
      }, [menuOpen]);
      const posRef = useRef(pos);
      posRef.current = pos;
      const fabRef = useRef(null);
      const fabDragRef = useRef(null);
      const fabPosRef = useRef(fabPos);
      fabPosRef.current = fabPos;
      const fabMoved = useRef(0);
      /* 展开条的尺寸（收起时元素不在，用上次量到的值把圆标放到条的右下角） */
      const sizeRef = useRef({ w: 380, h: 72 });
      const FAB = 48;
      const inWindow = (next, w, h) => (typeof window === 'undefined'
        ? next
        : { left: Math.max(0, Math.min(next.left, window.innerWidth - w - 8)), top: Math.max(0, Math.min(next.top, window.innerHeight - h - 8)) });
      /* 收起 / 展开共用同一个锚点：圆标的右下角 = 展开条的右下角。
       * 收起时圆标落在条的右下角；再从圆标展开时，条从圆标位置向左上长出来，不会跳回默认角。 */
      function collapseToFab() {
        const el = boxRef.current;
        let base = posRef.current;
        if (el && typeof window !== 'undefined') {
          const r = el.getBoundingClientRect();
          sizeRef.current = { w: r.width, h: r.height };
          base = { left: r.left, top: r.top };
        }
        if (!base) { setFabPos(null); writePrefs({ miniFabPos: null }); return; }
        const next = inWindow({ left: base.left + sizeRef.current.w - FAB, top: base.top + sizeRef.current.h - FAB }, FAB, FAB);
        fabPosRef.current = next;
        setFabPos(next);
        writePrefs({ miniFabPos: next });
      }
      function expandFromFab() {
        const el = fabRef.current;
        let f = fabPosRef.current;
        if (el && typeof window !== 'undefined') {
          const r = el.getBoundingClientRect();
          f = { left: r.left, top: r.top };
        } else if (!f && typeof window !== 'undefined') {
          f = { left: window.innerWidth - 16 - FAB, top: window.innerHeight - 16 - FAB };
        }
        if (!f) return;
        const next = inWindow({ left: f.left + FAB - sizeRef.current.w, top: f.top + FAB - sizeRef.current.h }, sizeRef.current.w, sizeRef.current.h);
        posRef.current = next;
        setPos(next);
        writePrefs({ miniPos: next });
      }
      /* 把迷你播放条（或圆标）的位置发布到 ui store：右下角的入库悬浮窗据此叠在它上方，不互相遮挡 */
      useEffect(() => {
        if (!publishRect || typeof window === 'undefined') return;
        if (hidden || panelActive || composerCtl || !track) { publishRect(null); return; }
        const el = collapsed ? fabRef.current : boxRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (!collapsed) sizeRef.current = { w: r.width, h: r.height };
        publishRect({ left: r.left, top: r.top, w: r.width, h: r.height, collapsed: !!collapsed });
      }, [pos, fabPos, collapsed, hidden, panelActive, composerCtl, track ? 1 : 0]);

      useEffect(() => { if (trackId) lyrics.load(trackId); }, [trackId]);

      /* Keep dragged positions inside the viewport when the window resizes. */
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const clampAll = () => {
          const cur = posRef.current;
          if (cur) {
            const el = boxRef.current;
            const w = el ? el.offsetWidth : 380, hh = el ? el.offsetHeight : 96;
            const next = {
              left: Math.max(0, Math.min(cur.left, window.innerWidth - w - 8)),
              top: Math.max(0, Math.min(cur.top, window.innerHeight - hh - 8)),
            };
            if (next.left !== cur.left || next.top !== cur.top) { setPos(next); writePrefs({ miniPos: next }); }
          }
          const fp = fabPosRef.current;
          if (fp) {
            const next = {
              left: Math.max(0, Math.min(fp.left, window.innerWidth - 56)),
              top: Math.max(0, Math.min(fp.top, window.innerHeight - 56)),
            };
            if (next.left !== fp.left || next.top !== fp.top) { setFabPos(next); writePrefs({ miniFabPos: next }); }
          }
        };
        clampAll();
        window.addEventListener('resize', clampAll);
        return () => window.removeEventListener('resize', clampAll);
      }, []);

      if (!track) return null;
      /* Closed = gone until the panel's 「显示迷你播放条」 brings it back. */
      if (hidden) return null;
      /* 二十六期：面板正开着 → 让位给面板底部播放栏（面板卸载时自动回来，不改 prefs）。 */
      if (panelActive) return null;
      /* §3.7：聊天框三颗钮接管走带 → 迷你条整体让位（含悬浮球与矩形发布）。 */
      if (composerCtl) return null;

      /* ---------------- collapsed: circular floating badge ---------------- */
      if (collapsed) {
        const onFabDown = (e) => {
          const el = fabRef.current;
          if (!el) return;
          e.preventDefault();
          const box = el.getBoundingClientRect();
          fabDragRef.current = { px: e.clientX, py: e.clientY, left: box.left, top: box.top };
          fabMoved.current = 0;
          try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
        };
        const onFabMove = (e) => {
          const d = fabDragRef.current;
          if (!d) return;
          const dx = e.clientX - d.px, dy = e.clientY - d.py;
          fabMoved.current = Math.max(fabMoved.current, Math.abs(dx) + Math.abs(dy));
          if (fabMoved.current < 3) return;
          if (!dragging) setDragging(true);
          const next = {
            left: Math.max(0, Math.min(d.left + dx, window.innerWidth - 56)),
            top: Math.max(0, Math.min(d.top + dy, window.innerHeight - 56)),
          };
          fabPosRef.current = next;
          setFabPos(next);
        };
        const onFabUp = (e) => {
          if (!fabDragRef.current) return;
          fabDragRef.current = null;
          if (fabMoved.current < 5) { expandFromFab(); setMiniCollapsed(false); return; }
          setDragging(false);
          if (fabPosRef.current) writePrefs({ miniFabPos: fabPosRef.current });
          try { if (fabRef.current) fabRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
        };
        const fabStyle = fabPos ? { left: fabPos.left, top: fabPos.top, right: 'auto', bottom: 'auto' } : undefined;
        return portalToBody(h('div', {
          ref: fabRef, style: fabStyle,
          className: cx('dshm-mini-fab', dragging && 'dshm-mini-fab-dragging'),
          role: 'button', tabIndex: 0,
          /* 悬浮球提示直接说「现在在放什么」，一眼可扫 */
          title: fmt(t(playing ? 'miniFabPlaying' : 'miniFabPaused'), { title: track.title || t('untitled'), artist: track.artist || '' }),
          'aria-label': fmt(t(playing ? 'miniFabPlaying' : 'miniFabPaused'), { title: track.title || t('untitled'), artist: track.artist || '' }),
          onPointerDown: onFabDown, onPointerMove: onFabMove,
          onPointerUp: onFabUp, onPointerCancel: onFabUp,
          onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandFromFab(); setMiniCollapsed(false); } },
        },
          h(BgLayer, { bg, kind: 'fab' }),
          /* 有封面时封面是内容不是品牌，保持原样；无封面才露出小蓝鱼 */
          track.coverUrl
            ? h(Thumb, { src: track.coverUrl, size: 48, round: true, glyph: IconNote })
            : h('span', { className: 'dshm-mini-fab-logo', 'aria-hidden': true }, h(PluginLogo, { size: 34, alt: '' })),
          h('span', { className: 'dshm-mini-fab-badge', 'aria-hidden': true },
            h(playing ? IconPause : IconPlay, { size: 11 }))));
      }

      /* ---------------- expanded: the full mini bar ---------------- */
      /* 整条可拖：把手 / 标题 / 歌词 / 空白处按下并移动 ≥4px 即开始拖动；控件按钮、链接、滑块不参与，
       * 所以拖动不会吞掉播放/切歌/进度条的操作。指针捕获必须设在挂事件的元素上：
       * 旧实现把捕获设在 box、move/up 却挂在 grip 上，捕获后事件全部落到 box，
       * grip 收不到 move，整条只有在指针不离开把手的慢速拖动下才偶尔能动。
       * 这里统一挂在 box 上并按下即捕获（快速一甩时首个 move 可能已在条外，延迟捕获会丢拖动）；
       * 捕获会让 Chrome 把 click 投递给 box，所以未拖动的轻点由 barUp 直接进「正在播放」。 */
const DRAG_THRESHOLD = 4;
      /* 只有真正的控件排除在拖动区之外；标题区(.dshm-mini-main / .dshm-mini-titlebtn)既是拖动区也保留单击 */
      const interactiveTarget = (target) => Boolean(target && typeof target.closest === 'function'
        && target.closest('button:not(.dshm-mini-main):not(.dshm-mini-titlebtn), a, input, textarea, select, [role="slider"], [role="button"]:not(.dshm-mini-grip)'));
      const barDown = (e) => {
        if (e.button !== 0 || interactiveTarget(e.target)) return;
        const el = boxRef.current;
        if (!el) return;
        const box = el.getBoundingClientRect();
        dragRef.current = { target: e.target, px: e.clientX, py: e.clientY, left: box.left, top: box.top, w: box.width, h: box.height, active: false, pointerId: e.pointerId };
        /* 按下即捕获：快速一甩时第一个 move 往往已落在条外，等越过阈值再捕获就收不到它（CDP 实测会丢拖动） */
        try { el.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
        /* 把手没有自己的 click，按下即阻止选中文本 */
        if (typeof e.target.closest === 'function' && e.target.closest('.dshm-mini-grip')) e.preventDefault();
      };
      const barMove = (e) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointerId) return;
        const dx = e.clientX - d.px, dy = e.clientY - d.py;
        if (!d.active) {
          if (Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
          d.active = true;
          setDragging(true);
        }
        const next = {
          left: Math.max(0, Math.min(d.left + dx, window.innerWidth - d.w - 8)),
          top: Math.max(0, Math.min(d.top + dy, window.innerHeight - d.h - 8)),
        };
        posRef.current = next;
        setPos(next);
      };
      const barUp = (e, cancelled) => {
        const d = dragRef.current;
        if (!d || e.pointerId !== d.pointerId) return;
        dragRef.current = null;
        try { if (boxRef.current) boxRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
        if (!d.active) {
          /* 未拖动的轻点：条面上凡是没绑功能的区域——标题区、把手、歌词、空白——都进「正在播放」
           * （控件按钮 / 滑块在 barDown 就已排除，到不了这里）。指针捕获让 Chrome 把 click 投递给了 box，
           * 子元素的 click 收不到，所以这里直接调用，不再经由标题按钮转发。取消（浏览器手势等）不算点击。 */
          if (!cancelled) openNow();
          return;
        }
        setDragging(false);
        if (posRef.current) writePrefs({ miniPos: posRef.current });
      };

            const frac = duration > 0 ? Math.min(1, position / duration) : 0;
      const lines = snap && snap.data && snap.data.synced ? snap.data.lines : null;
      const noLyrics = !!(snap && snap.status === 'ready' && (!lines || lines.length === 0));
      const instrumental = !!(snap && (snap.data?.instrumental || snap.data?.source === 'instrumental'));
      const lyrFailed = !!(snap && snap.status === 'error');
      let activeIdx = -1;
      if (lines) {
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].time == null) continue;
          if (position + 0.2 >= lines[i].time) activeIdx = i;
          else break;
        }
      }
      const win = [];
      if (lines && lines.length) {
        const start = activeIdx < 0 ? 0 : Math.max(0, Math.min(activeIdx - 1, lines.length - 3));
        for (let i = start; i < Math.min(lines.length, start + 3); i++) win.push({ i, text: lines[i].text || '♪' });
      }
      const style = pos || coverAccentColor
        ? { ...(pos ? { left: pos.left, top: pos.top, right: 'auto', bottom: 'auto' } : null), ...(coverAccentColor ? { '--dshm-ac': coverAccentColor } : null) }
        : undefined;
      const activeLine = activeIdx >= 0 && lines && lines[activeIdx] ? (lines[activeIdx].text || '♪') : '';
      /* .dshm-mini-main 用 <div> 容器，歌名与歌手各自是独立原生 <button>，彻底消除按钮嵌套 */
      const openArtist = (e) => { e.stopPropagation(); openArtistPage(track.artist || ''); };
      const artistBtn = h('button', {
        type: 'button', className: 'dshm-mini-artist',
        title: t('artistOpen'), 'aria-label': t('artistOpen'),
        onClick: openArtist,
      },
        track.artist
          ? h(ArtistAvatar, { name: track.artist, size: 14, service: artistImages, useArtistImages })
          : null,
        error
          ? h(PlayError, { t, player, usePlayer, className: 'dshm-mini-artist dshm-playbar-error dshm-ellipsis' })
          : h('span', { className: 'dshm-ellipsis' }, track.artist || t('unknownArtist')));
      const modeHintShort = String(mode.hint || '').replace(
        new RegExp('^' + String(mode.label || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[：:]\\s*'),
        '',
      );
      const menuDown = !!(menuOpen && boxRef.current && boxRef.current.getBoundingClientRect && boxRef.current.getBoundingClientRect().top < 180);

      return portalToBody(h('div', {
        ref: boxRef, style,
        className: cx('dshm-mini', dragging && 'dshm-mini-dragging'),
        'data-dshm-ac': coverAccentColor ? 'on' : undefined,
        role: 'region', 'aria-label': t('miniLabel'),
        onPointerDown: barDown, onPointerMove: barMove,
        onPointerUp: barUp, onPointerCancel: (e) => barUp(e, true),
      },
        h(BgLayer, { bg, kind: 'mini' }),
        h('div', {
          className: 'dshm-mini-grip', role: 'button', tabIndex: 0,
          title: t('miniDrag'), 'aria-label': t('miniDrag'),
          onKeyDown: (e) => {
            /* role=button 的激活键：Enter / 空格 = 轻点（进「正在播放」）；方向键微调位置 */
            if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); openNow(); return; }
            const step = 12;
            const cur = posRef.current || (boxRef.current ? { left: boxRef.current.getBoundingClientRect().left, top: boxRef.current.getBoundingClientRect().top } : { left: 0, top: 0 });
            const dl = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
            const dt = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
            if (!dl && !dt) return;
            e.preventDefault();
            const next = { left: Math.max(0, cur.left + dl), top: Math.max(0, cur.top + dt) };
            setPos(next);
            writePrefs({ miniPos: next });
          },
        }, h(IconGrip, { size: 14 })),
        /* 标题区不挂 onClick：指针捕获让 Chrome 把 click 投递给 box，轻点由 barUp 统一进「正在播放」；
         * 标题按钮自己保留 onClick 供键盘 Enter / 空格。 */
        h('div', { className: 'dshm-mini-inner' },
          h('div', {
            className: 'dshm-mini-main',
            title: t('openNow'),
          },
            h(Cover, { track, size: 36 }),
            h('span', { className: 'dshm-mini-text' },
              h('button', {
                type: 'button', className: 'dshm-mini-titlebtn dshm-mini-title dshm-ellipsis',
                onClick: (e) => { e.stopPropagation(); openNow(); },
                title: t('openNow'), 'aria-label': t('openNow'),
              }, track.title),
              artistBtn)),
          /* 只留 4 个高频核心控制：上一首 / 播放暂停 / 下一首 / ♥。
           * 播放模式、收起、隐藏这些低频「窗口与设定」动作收进 ··· 菜单，歌名区从 93px 回到 200px+。 */
          h('div', { className: 'dshm-mini-controls' },
            h(IconButton, { label: t('prev'), onClick: () => player.prev() }, h(IconPrev, { size: 15 })),
            h(IconButton, {
              label: playing ? t('pause') : resumable ? t('resumePlay') : t('play'), className: 'dshm-mini-play',
              onClick: () => player.toggle(),
            }, h(playing ? IconPause : IconPlay, { size: 16 })),
            h(IconButton, { label: t('next'), onClick: () => player.next() }, h(IconNext, { size: 15 })),
            /* ♥：与曲库行、正在播放页同一套语义（喜欢才入库）。👎 不占条面（离「下一首」太近容易误触），收在 ··· 菜单里。 */
            likes ? h(LikeButton, { t, item: track, likes, useLikes, size: 14, className: 'dshm-mini-like' }) : null,
            h('div', { className: 'dshm-mini-more', ref: menuRef },
              h(IconButton, {
                label: t('miniMore'),
                title: t('miniMore') + (sleepText ? ' · ' + sleepText : '') + (resumeText ? ' · ' + resumeText : ''), className: 'dshm-mini-morebtn',
                'aria-haspopup': 'menu', 'aria-expanded': menuOpen,
                onClick: () => setMenuOpen((v) => !v),
              }, h(IconMore, { size: 15 })),
              menuOpen ? h('div', { className: cx('dshm-mini-menu', menuDown && 'dshm-mini-menu-down'), role: 'menu', 'aria-label': t('miniMore') },
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); player.cycleMode(); },
                }, h(mode.icon, { size: 14 }), h('span', null, mode.label), modeHintShort ? h('span', { className: 'dshm-count' }, modeHintShort) : null),
                /* 👎 不喜欢 / 取消不喜欢：同一按钮切换；已不喜欢时加 on 态，和 ♥ 的实心语义对称 */
                likes && track
                  ? h('button', {
                    type: 'button', role: 'menuitem', className: cx('dshm-mini-menuitem', dislikedNow && 'dshm-mini-menuitem-on'),
                    title: t('miniDislikeHint'), 'aria-pressed': dislikedNow,
                    onClick: () => { setMenuOpen(false); likes.setDislike(track, !dislikedNow); },
                  }, h(IconThumbDown, { size: 14 }), h('span', null, dislikedNow ? t('undislikeBtn') : t('dislikeBtn')))
                  : null,
                /* 0.8.23：「歌词不对」轻量入口——没词也能进去贴一版；到「正在播放」直接开修正弹窗 */
                track && openLyricsFix
                  ? h('button', {
                    type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem dshm-mini-menuitem-fix', title: t('lyricsFixOpen'),
                    onClick: () => { setMenuOpen(false); openLyricsFix(); },
                  }, h(IconLyricFix, { size: 14 }), h('span', null, t('lyricsFixOpen')))
                  : null,
                /* §3.3 睡眠定时器：一组五项（15 / 30 / 60 分钟 · 播完这首停 · 取消），点一下关菜单 */
                h(SleepMenuItems, { t, player, usePlayer, onPick: () => setMenuOpen(false) }),
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); collapseToFab(); setMiniCollapsed(true); },
                }, h(IconChevronDown, { size: 14 }), h('span', null, t('miniCollapse'))),
                h('button', {
                  type: 'button', role: 'menuitem', className: 'dshm-mini-menuitem',
                  onClick: () => { setMenuOpen(false); setMiniHidden(true); },
                }, h(IconClose, { size: 13 }), h('span', null, t('hideMini')))) : null))),
        h('div', { className: 'dshm-mini-seek' },
          h(Slider, {
            value: frac, label: t('seekLabel'), disabled: !(duration > 0),
            onChange: (f) => player.seek(f * duration),
          })),
        win.length
          ? h('div', { className: 'dshm-mini-lyrics', 'aria-label': t('miniLyrics') },
              win.map((ln) => h('div', {
                key: ln.i,
                className: cx('dshm-mini-lyric', ln.i === activeIdx && 'dshm-mini-lyric-on'),
                title: ln.text,
              }, ln.text)))
          : noLyrics || lyrFailed
            ? h('div', { className: 'dshm-mini-lyrics dshm-mini-lyrics-empty', 'aria-label': t('miniLyrics') },
                h('div', { className: 'dshm-mini-lyric' },
                  lyrFailed ? t('barLyricsError') : instrumental ? t('barInstrumental') : t('barNoLyrics')))
            : null));
    }

    /* ================================================================
     * 14b. Download status float (shell.overlay — persistent, bottom-left)
     *     入库/下载进度悬浮面板：运行中自动弹出；结束后可收成胶囊或关闭；
     *     每行可播放已入库曲目；「打开曲库」跳回曲库。
     *     二十七期：也是「现在正在发生什么」的唯一一块地方——推荐页 / 歌手页点歌触发的
     *     试听缓存（warm service，不入库）同样在这里占一行：缓存中… → 已就绪（可点播）/ 失败原因；
     *     只有试听行时标题改成「试听缓存」，不冒充「入库队列」。
     * ================================================================ */
    function DownloadFloat({ t, download, library, player, ui, useUi, useDownload, useLibrary, openLibrary, ingest, useIngest, useWarm }) {
      const s = useDownload((st) => st) || {};
      const panel = useUi((st) => st.downloadFloat);
      /* 二十七期：试听缓存行（warm store 的 rows），形态与下面的 matching 行一致 */
      const warmRows = useWarm ? (useWarm((st) => st.rows) || []) : [];
      /* 十八期：浮层同时呈现三个阶段——① 单首当场核实（客户端 matching 行）② 一键入库任务（主机 ingest：逐首核实 → 成批交给下载）
       * ③ 下载队列（原有逐首状态）。任何一开始就自动弹出，让"点了之后正在发生什么"立刻可见。 */
      const matching = Array.isArray(s.matching) ? s.matching : [];
      const ing = useIngest ? (useIngest((st) => st) || {}) : (ingest && ingest.source ? ingest.source.getSnapshot() : {});
      const ingestRunning = !!ing.running;
      const ingItems = Array.isArray(ing.items) ? ing.items : [];
      const showIngestRows = ingItems.filter((it) => it && (it.status === 'checking' || it.status === 'none' || it.status === 'error')).slice(-8);
      /* 任务结束后汇总行留到用户关掉浮层为止；关过一次就不再翻旧账（重开后只显示新的） */
      const closedRun = useRef(null);
      useEffect(() => { if (!panel && ing.runId) closedRun.current = ing.runId; }, [panel, ing.runId]);
      const showIngest = (ing.total || 0) > 0 && (ingestRunning || (!!ing.finishedAt && closedRun.current !== ing.runId));
      const miniRect = useUi((st) => st.miniRect);
      const tracks = useLibrary
        ? useLibrary((st) => st.tracks || [])
        : (library && library.source ? (library.source.getSnapshot().tracks || []) : []);
      /* 固定右下角；迷你播放条（或圆标）也在右侧时叠到它上方，两者互不遮挡 */
      const floatStyle = (() => {
        if (typeof window === 'undefined') return undefined;
        const width = Math.min(340, window.innerWidth - 32);
        const floatLeft = window.innerWidth - 16 - width;
        const overlapsX = !!miniRect && miniRect.left < window.innerWidth - 16 && (miniRect.left + miniRect.w) > floatLeft;
        return overlapsX ? { bottom: Math.max(16, window.innerHeight - miniRect.top + 12) + 'px' } : undefined;
      })();
      const running = !!s.running;
      const checking = matching.some((r) => r.status === 'checking');
      const warmLoading = warmRows.some((r) => r.status === 'loading' || r.status === 'queued');
      const warmReadyN = warmRows.filter((r) => r.status === 'ready').length;
      const warmFailN = warmRows.filter((r) => r.status === 'error').length;
      const busy = running || checking || ingestRunning || warmLoading;
      useEffect(() => {
        if (busy && !panel) ui.set({ downloadFloat: 'open' });
        return undefined;
      }, [busy, panel]);
      if (!panel) return null;
      if (!running && s.items.length === 0 && !s.error && !showIngest && matching.length === 0 && warmRows.length === 0) return null;
      const items = s.items || [];
      /* 二十七期：浮层里只有试听行 → 标题 / 计数 / 进度条 / 底注都按试听说话（它不是入库） */
      const onlyPreview = warmRows.length > 0 && !running && items.length === 0 && !s.error && !showIngest && matching.length === 0;
      const total = s.total || items.length;
      const done = s.done || items.filter((it) => it.status !== 'pending' && it.status !== 'downloading').length;
      const okN = items.filter((it) => it.status === 'ok' || it.status === 'skip').length;
      const failN = items.filter((it) => it.status === 'fail').length;
      const cancelN = items.filter((it) => it.status === 'cancelled').length;
      /* 已结束却还挂着的待下载/下载中条目（0.8.12：用于"没处理完"提示 + 就地重试） */
      const stuck = running ? [] : items.filter((it) => it && (it.status === 'pending' || it.status === 'downloading'));
      const stuckKeys = [...new Set(stuck.map((it) => it.key).filter(Boolean))];
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
      const ingDone = ing.done || 0, ingTotal = ing.total || 0, ingFound = ing.found || 0, ingNone = ing.none || 0, ingFailed = ing.failed || 0;
      const ingPct = ingTotal ? Math.min(100, Math.round((ingDone / ingTotal) * 100)) : 0;
      /* 进度条：任务核实中显示核实进度（下载行各自有状态），否则显示下载进度；只有试听时显示试听就绪比例 */
      const barPct = onlyPreview ? (warmRows.length ? Math.min(100, Math.round((warmReadyN / warmRows.length) * 100)) : 0)
        : ingestRunning ? ingPct : pct;
      const warmChip = warmLoading ? (warmRows.length > 1 ? warmReadyN + ' / ' + warmRows.length : t('previewLoading')) : (warmFailN ? t('previewFail') : t('previewFloatReady'));
      /* 就绪的试听行可点播：与 warm service 的 trackOf 同一 id（preview:<key>），播放器里认作同一条 */
      const playPreview = (r) => {
        if (!r || !r.audioUrl || !player) return;
        player.playTracks([{
          id: 'preview:' + r.key, title: r.title || '', artist: r.artist || '', album: r.album || '',
          coverUrl: r.coverUrl || null, audioUrl: r.audioUrl, duration: null,
        }], 0);
      };
      const ingStatusText = (st, it) => (st === 'checking' ? t('ingestChecking')
        : st === 'cancelled' ? t('ingestStopped')
        : st === 'error' ? t('ingestError')
          : st === 'skip' ? t('ingestSkip')
            : st === 'queued' ? t('ingestQueued')
              : (it && it.candidates > 0 ? fmt(t('ingestNoneCands'), { n: it.candidates }) : t('ingestNone')));
      const matchStatusText = (r) => (r.status === 'checking' ? t('ingestChecking')
        : r.status === 'error' ? t('ingestError')
          : r.status === 'candidates' ? t('matchCandidates') : t('ingestNone'));
      const nameOf = (it) => (it.artist || '') + ' - ' + (it.title || '');
      const resolveTrack = (it) => {
        if (!it || (it.status !== 'ok' && it.status !== 'skip')) return null;
        if (it.trackId) {
          const byId = tracks.find((x) => x.id === it.trackId);
          if (byId) return byId;
        }
        const wantKey = likeKey(it);
        if (wantKey && wantKey !== '::') {
          const byMeta = tracks.find((x) => likeKey(x) === wantKey);
          if (byMeta) return byMeta;
        }
        if (it.trackId) {
          return {
            id: it.trackId,
            title: it.title || '',
            artist: it.artist || '',
            album: it.album || '',
            duration: 0,
            audioUrl: '/dsh-music/audio/' + it.trackId,
            coverUrl: null,
          };
        }
        return null;
      };
      const playOne = (it) => {
        const tr = resolveTrack(it);
        if (tr && player) {
          player.playTracks([tr], 0);
          if (!tracks.some((x) => x.id === tr.id) && library && typeof library.load === 'function') library.load();
        }
      };
      const close = () => ui.set({ downloadFloat: null });
      /* 十九期：单文件进度——搜索音源中 / 下载中 xx% / 封装中；待下载的显示位次（正在下载的那首算第 1 位）；时长不符单独标出 */
      const rowProgressText = (it) => (it.stage === 'searching' ? t('addSearching')
        : it.stage === 'muxing' ? t('addMuxing')
          : fmt(t('addDownloading'), { pct: Number.isFinite(it.progress) ? it.progress : 0 }));
      const rowQueueText = (it) => {
        const active = items.some((x) => x && x.status === 'downloading');
        const pos = items.filter((x) => x && x.status === 'pending').indexOf(it) + 1;
        return fmt(t('downloadQueuedPos'), { n: pos + (active ? 1 : 0) });
      };
      const statusText = (st, it) => (st === 'ok' ? t('downloadDone')
        : st === 'skip' ? t('downloadSkip')
          : st === 'cancelled' ? t('downloadCancelled')
          : st === 'fail' ? t('downloadFail')
            : st === 'mismatch' ? t('downloadMismatch')
              : st === 'downloading' ? rowProgressText(it || {}) : rowQueueText(it || {}));
      if (panel === 'collapsed') {
        return portalToBody(h('button', {
          type: 'button', className: 'dshm-dl-pill', style: floatStyle, title: t('downloadExpand'), 'aria-label': onlyPreview ? t('previewFloatTitle') : t('downloadTitle'),
          onClick: () => ui.set({ downloadFloat: 'open' }),
        },
          onlyPreview
            ? h(IconNote, { size: 13, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } })
            : running || ingestRunning ? h(IconRefresh, { size: 13, className: 'dshm-spin' }) : h(IconDownload, { size: 13 }),
          h('span', { className: 'dshm-ellipsis' }, onlyPreview
            ? (warmLoading ? t('previewLoading') : warmChip)
            : running
            ? fmt(t('downloadPillRunning'), { done, total })
            : ingestRunning
              ? fmt(t('ingestPill'), { done: ingDone, total: ingTotal })
              : (failN ? fmt(t('downloadPillDoneFail'), { ok: okN, fail: failN })
                : okN ? fmt(t('downloadPillDone'), { ok: okN })
                  : (ingNone ? fmt(t('ingestPillNone'), { none: ingNone }) : fmt(t('downloadPillDone'), { ok: okN })))),
          h('span', { className: 'dshm-dl-pill-bar', 'aria-hidden': true }, h('span', { style: { width: barPct + '%' } }))));
      }
      return portalToBody(h('div', { className: 'dshm-dl-float', style: floatStyle, role: 'region', 'aria-label': onlyPreview ? t('previewFloatTitle') : t('downloadTitle') },
        h('div', { className: 'dshm-dl-head' },
          onlyPreview
            ? h(IconNote, { size: 14, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } })
            : h(IconDownload, { size: 14 }),
          h('span', { className: 'dshm-dl-title' }, onlyPreview ? t('previewFloatTitle') : t('downloadTitle')),
          h('span', { className: 'dshm-count' }, onlyPreview ? warmChip : running ? done + ' / ' + total : ingestRunning ? fmt(t('ingestPill'), { done: ingDone, total: ingTotal }) : t('downloadFinished')),
          h('span', { style: { marginLeft: 'auto' } }),
          /* 十九期·停止：下载队列还有没下完的就能停——取消全部待下载、中断正在下载的那首；已下载的保留 */
          running && items.some((it) => it && (it.status === 'pending' || it.status === 'downloading')) && download && typeof download.cancel === 'function'
            ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-stop', style: { flex: 'none', padding: '2px 8px' }, title: t('downloadStopHint'), onClick: () => download.cancel({ all: true }) }, h(IconSquare, { size: 11 }), t('downloadStop'))
            : null,
          h(IconButton, { label: t('downloadCollapse'), onClick: () => ui.set({ downloadFloat: 'collapsed' }) }, h(IconChevronDown, { size: 14 })),
          h(IconButton, { label: t('downloadClose'), onClick: close }, h(IconClose, { size: 14 }))),
        h('div', { className: 'dshm-dl-bar', 'aria-hidden': true }, h('div', { style: { width: barPct + '%' } })),
        s.error
          ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('downloadError') + '：' + s.error)
          : null,
        /* 0.8.12：队列"已结束"却还挂着待下载/下载中的 → 管线被打断过的残留（正常情况主机会标成"已停止·重启后自动继续"）；就地重试这些 key */
        !running && stuck.length
          ? h('div', { className: 'dshm-dl-ingest dshm-imp-hint dshm-imp-hint-warn', role: 'status', style: { marginTop: 6 } },
              h(IconRefresh, { size: 12 }),
              h('span', { className: 'dshm-ellipsis' }, fmt(t('downloadStuck'), { n: stuck.length })),
              ingest && typeof ingest.start === 'function'
                ? h('button', { type: 'button', className: 'dshm-chipbtn', style: { flex: 'none', marginLeft: 'auto' }, onClick: () => ingest.start({ keys: stuckKeys }) }, t('downloadRetry'))
                : null)
          : null,
        /* ⓿ 试听缓存（二十七期）：点歌 → 先缓存再播（不入库）。缓存中转圈；就绪行可点着重播；失败行带原因（tooltip 全文）。
         * 与入库同时出现时带一个小节头说明「不入库，点 ♥ 才会下载」；只有试听时标题已经是「试听缓存」，省掉节头 */
        warmRows.length
          ? h('div', { className: 'dshm-dl-ingest', role: 'status', 'aria-label': t('previewFloatTitle') },
              !onlyPreview
                ? h('div', { className: 'dshm-dl-ingest-head' },
                    h(IconNote, { size: 12, className: warmLoading ? 'dshm-spin' : undefined, style: { color: 'var(--dsw-alias-brand-primary)' } }),
                    h('span', { className: 'dshm-dl-ingest-title' }, t('previewFloatTitle')),
                    h('span', { className: 'dshm-dl-ingest-sum dshm-ellipsis' }, t('previewFloatHint')))
                : null,
              warmRows.map((r, i) => {
                const active = r.status === 'loading' || r.status === 'queued';
                const playable = r.status === 'ready' && !!r.audioUrl;
                const stText = r.status === 'loading' ? t('previewLoading')
                  : r.status === 'queued' ? t('previewQueued')
                    : r.status === 'error' ? t('previewFail') : t('previewFloatReady');
                const rowInner = [
                  h('span', { key: 'dot', className: cx('dshm-dl-dot', r.status === 'ready' && 'dshm-dl-ok', r.status === 'error' && 'dshm-dl-fail', active && 'dshm-dl-wait') }),
                  h('span', { key: 'name', className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(r)),
                  r.status === 'error' && r.note
                    ? h('span', { key: 'note', className: 'dshm-dl-note dshm-ellipsis', title: r.note }, r.note)
                    : null,
                  r.status === 'loading' ? h('span', { key: 'spin', className: 'dshm-spin', style: { flex: 'none' } }) : null,
                  h('span', { key: 'st', className: 'dshm-dl-status', style: active ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, stText),
                  playable
                    ? h('span', { key: 'play', className: 'dshm-dl-playico', 'aria-hidden': true }, h(IconPlay, { size: 12 }))
                    : null,
                ];
                return playable
                  ? h('button', {
                      type: 'button',
                      className: 'dshm-dl-row dshm-dl-row-play',
                      key: r.id || ('p' + i),
                      title: t('downloadPlayOne'),
                      'aria-label': t('downloadPlayOne'),
                      onClick: () => playPreview(r),
                    }, rowInner)
                  : h('div', { className: 'dshm-dl-row', key: r.id || ('p' + i), title: r.status === 'error' ? (r.note || '') : '' }, rowInner);
              }))
          : null,
        /* ② 一键入库任务：标题 + 一行进度（核实 done/total · 找到 · 未找到）+ 停止；下面只列"核实中 / 没找到 / 出错"的（已交给下载的在下载列表里） */
        showIngest
          ? h('div', { className: 'dshm-dl-ingest', role: 'status', 'aria-label': t('ingestTitle') },
              h('div', { className: 'dshm-dl-ingest-head' },
                ingestRunning ? h(IconHeart, { size: 12, className: 'dshm-spin', style: { color: 'var(--dshm-love)' } }) : h(IconHeart, { size: 12, style: { color: 'var(--dshm-love)' } }),
                h('span', { className: 'dshm-dl-ingest-title' }, t('ingestTitle')),
                h('span', { className: 'dshm-dl-ingest-sum dshm-ellipsis' }, ingestRunning
                  ? fmt(t('ingestProgress'), { done: ingDone, total: ingTotal, found: ingFound, none: ingNone })
                  : (ing.cancelled ? t('ingestStopped') + ' · ' : '') + fmt(t('ingestFinished'), { found: ingFound, none: ingNone })
                    + (ingFailed ? fmt(t('ingestFailedSuffix'), { failed: ingFailed }) : '')),
                /* 停止：核实阶段和下载阶段都能停（取消这一任务还没下载的歌）；已下载的保留 */
                ingestRunning && ingest && typeof ingest.cancel === 'function'
                  ? h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-stop', style: { flex: 'none' }, title: t('ingestStopHint'), onClick: () => ingest.cancel() }, h(IconSquare, { size: 11 }), t('ingestStopAll'))
                  : null),
              ingest.error && !ingestRunning
                ? h('div', { className: 'dshm-errorline', role: 'alert' }, h(IconAlert, { size: 14 }), t('ingestError') + '：' + ingest.error)
                : null,
              showIngestRows.map((it, i) => h('div', { className: 'dshm-dl-row', key: 'ing' + i, title: it.note || '' },
                h('span', { className: cx('dshm-dl-dot', it.status === 'checking' && 'dshm-dl-wait', it.status === 'error' && 'dshm-dl-fail') }),
                h('span', { className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(it)),
                h('span', { className: 'dshm-dl-status', style: it.status === 'checking' ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, ingStatusText(it.status, it)))))
          : null,
        /* ① 单首当场核实（点歌 / 行尾入库）：核实中… → 没找到（可从候选里选）/ 出错；已交给下载的行会出现在下方列表 */
        matching.length
          ? h('div', { className: 'dshm-dl-list' }, matching.map((r, i) => h('div', { className: 'dshm-dl-row', key: r.id || ('m' + i), title: r.note || '' },
              h('span', { className: cx('dshm-dl-dot', r.status === 'checking' && 'dshm-dl-wait', r.status === 'error' && 'dshm-dl-fail') }),
              h('span', { className: 'dshm-ellipsis', style: { flex: 1 } }, nameOf(r)),
              r.status === 'checking' ? h('span', { className: 'dshm-spin', style: { flex: 'none' } }) : null,
              h('span', { className: 'dshm-dl-status', style: r.status === 'checking' ? { color: 'var(--dsw-alias-brand-primary)' } : undefined }, matchStatusText(r)))))
          : null,
        h('div', { className: 'dshm-dl-list' },
          items.map((it, i) => {
            const playable = !!resolveTrack(it);
            const rowInner = [
              h('span', { key: 'dot', className: cx('dshm-dl-dot', (it.status === 'ok' || it.status === 'skip') && 'dshm-dl-ok', it.status === 'fail' && 'dshm-dl-fail', (it.status === 'pending' || it.status === 'downloading') && 'dshm-dl-wait') }),
              h('span', { key: 'name', className: 'dshm-ellipsis', style: { flex: 1 } }, (it.artist || '') + ' - ' + (it.title || '')),
              it.note && it.status !== 'ok' && it.status !== 'skip'
                ? h('span', { key: 'note', className: 'dshm-dl-note dshm-ellipsis', title: it.note }, it.note)
                : null,
              h('span', { key: 'st', className: 'dshm-dl-status' }, statusText(it.status, it)),
              playable
                ? h('span', { key: 'play', className: 'dshm-dl-playico', 'aria-hidden': true }, h(IconPlay, { size: 12 }))
                : null,
            ];
            return playable
              ? h('button', {
                  type: 'button',
                  className: 'dshm-dl-row dshm-dl-row-play',
                  key: i,
                  title: t('downloadPlayOne'),
                  'aria-label': t('downloadPlayOne'),
                  onClick: () => playOne(it),
                }, rowInner)
              : h('div', { className: 'dshm-dl-row', key: i, title: it.note || '' }, rowInner);
          })),
        /* 只有试听行：底注换成一句「不入库」说明（不显示入库汇总，也没有「打开曲库」） */
        onlyPreview
          ? h('div', { className: 'dshm-dl-foot' }, h('span', { className: 'dshm-dl-sum' }, t('previewFloatHint')))
          : !running
          ? h('div', { className: 'dshm-dl-foot' },
            h('span', { className: cx('dshm-dl-sum', failN ? 'dshm-dl-sum-warn' : 'dshm-dl-sum-ok') },
              (failN ? fmt(t('downloadSummary'), { ok: okN, fail: failN }) : fmt(t('downloadSummaryAll'), { ok: okN })) + (cancelN ? ' · ' + fmt(t('downloadCancelledCount'), { n: cancelN }) : '')),
            h('button', { className: 'dshm-chipbtn', type: 'button', onClick: () => { close(); openLibrary(); } }, t('downloadOpenLibrary')))
          : null));
    }

    /* ================================================================
     * 15. Plugin body
     * ================================================================ */
    /* §3.5 模型点歌的执行者：music_control 工具跑在主机（找歌 + 排队 + 等回执），出声在这里。
     *  - 长轮询 GET /control/pending?wait=25000&cid=…：没动作就挂着，有动作立刻回；两把之间至少隔 MIN_GAP_MS（被立刻放回来也不空转）；
     *  - play：按主机给的曲库 id 挑歌、排成队列、开播，再等一小会儿看结果——被浏览器拦了（NotAllowedError）如实回
     *    「需要点一下页面」，别让工具报成功却没声音；不带 id = 在放就照放 / 暂停着就接着放 / 什么都没有就曲库里随机；
     *  - pause / next / previous：主机广播给所有窗口，手里有歌的那扇才真动，别的回「没在放」；
     *  - 回执 POST /control/result。只读曲库：不下载、不删文件、不改歌单。
     *  执行者挂在插件本身上（apply 的 effect），面板从没打开过也能播；插件停用就停。 */
    function createControlRunner({ api, player, library, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now, settleMs = 800 }) {
      const WAIT_MS = 25000;
      const MIN_GAP_MS = 1000;
      let stopped = false;
      let running = null;
      /* 这一扇窗口的固定标识：广播类动作（暂停 / 切歌）同一扇只给一次，刷新页面也算同一扇 */
      let cid = '';
      try { cid = String(sessionStorage.getItem('dshm-control-cid') || ''); } catch { cid = ''; }
      if (!/^[\w-]{4,64}$/.test(cid)) {
        cid = Math.random().toString(36).slice(2, 10);
        try { sessionStorage.setItem('dshm-control-cid', cid); } catch { /* 隐私模式之类存不住：这一页用完就换 */ }
      }
      const snap = () => player.source.getSnapshot();
      const pack = (track) => (track ? { id: track.id, title: track.title, artist: track.artist || '', album: track.album || '' } : null);
      const until = async (pred, ms) => {
        const end = now() + ms;
        while (now() < end) { if (pred()) return true; await sleep(Math.min(50, Math.max(1, end - now()))); }
        return pred();
      };
      async function readyTracks() {
        const st = library.source.getSnapshot();
        if (st.status === 'ready' && Array.isArray(st.tracks)) return st.tracks;
        try { await library.load(); } catch { /* 曲库拉不下来就按手里有的算 */ }
        return library.source.getSnapshot().tracks || [];
      }
      /* 结论如实带回：被浏览器拦了 → needs-gesture；别的错 → play-failed；选好了却一直没出声 → no-sound（不能报成功） */
      const verdict = (sound, extra) => {
        const s = snap();
        if (s.errorCase === 'blocked') return { ok: false, reason: 'needs-gesture', track: pack(s.track) };
        if (s.errorCase) return { ok: false, reason: 'play-failed', hint: String(s.error || s.errorCase), track: pack(s.track) };
        if (!sound || !s.playing) return { ok: false, reason: 'no-sound', track: pack(s.track) };
        return { ok: true, track: pack(s.track), ...extra };
      };
      /* 点下播放，等它出声或出错（settleMs 内）。上一首还在放时 playing 本来就是 true：只认「这一次之后」新出的声
       * （播放器每收到一次 playing 事件给 soundSeq +1），不拿旧状态交差 */
      async function playSettled(start, extra) {
        const before = snap().soundSeq || 0;
        await Promise.resolve().then(start).catch(() => { /* 装载自己出的错会落在 errorCase 里 */ });
        await until(() => (snap().soundSeq || 0) > before || snap().errorCase, settleMs);
        return verdict((snap().soundSeq || 0) > before, extra);
      }
      async function execute(action) {
        const kind = action && action.action;
        if (kind === 'play') {
          if (!action.trackId) {
            const s = snap();
            if (s.playing) return { ok: true, track: pack(s.track) }; /* 已经在放：照放，不反过来暂停 */
            if (s.track) return playSettled(() => player.toggle(), { resumed: true }); /* 暂停着的 / 摆回来的那一首：接着放 */
            const list = await readyTracks();
            if (!list.length) return { ok: false, reason: 'empty-library' };
            return playSettled(() => player.playAll(list)).then((r) => (r.ok ? { ...r, shuffle: true } : r));
          }
          const byId = new Map((await readyTracks()).map((t) => [t.id, t]));
          const first = byId.get(action.trackId);
          if (!first) return { ok: false, reason: 'missing' };
          const queue = (Array.isArray(action.queue) ? action.queue : [action.trackId]).map((id) => byId.get(id)).filter(Boolean);
          if (!queue.some((t) => t.id === first.id)) queue.unshift(first);
          return playSettled(() => player.playTracks(queue, queue.findIndex((t) => t.id === first.id)));
        }
        if (kind === 'pause') {
          if (!snap().playing) return { ok: false, reason: 'not-playing' };
          player.toggle();
          return { ok: true, track: pack(snap().track) };
        }
        if (kind === 'next' || kind === 'previous') {
          const before = snap();
          if (!before.track) return { ok: false, reason: 'not-playing' };
          if (kind === 'next') player.next(); else player.prev();
          await sleep(60); /* 切歌后等状态落定 */
          const after = snap();
          /* 上一首：放了 3 秒以上只是回到开头（和面板一致）*/
          const same = !!after.track && !!before.track && after.track.id === before.track.id && after.queueIndex === before.queueIndex;
          return { ok: true, track: pack(after.track), playing: !!after.playing, restarted: kind === 'previous' && same };
        }
        return { ok: false, reason: 'bad-action' };
      }
      async function loop() {
        while (!stopped) {
          const started = now();
          let actions = [];
          try {
            const data = await api.controlPending(WAIT_MS, cid);
            if (data && Array.isArray(data.actions)) actions = data.actions;
          } catch { actions = []; } /* 主机没起来 / 断网：下一把再试 */
          if (stopped) return;
          for (const action of actions) {
            if (stopped) return;
            if (action && action.action === 'duck') { /* §3.6：主机登记簿的状态变了，不用回执 */
              player.setHostDuck(action.duck);
              continue;
            }
            let result;
            try { result = await execute(action); } catch (err) { result = { ok: false, reason: 'error', hint: String((err && err.message) || err) }; }
            try { await api.controlResult(action.id, result); } catch { /* 主机已经不等这一单了：回执丢就丢 */ }
          }
          const gap = MIN_GAP_MS - (now() - started);
          if (gap > 0) await sleep(gap);
        }
      }
      return {
        execute,
        cid: () => cid,
        start() {
          if (!running) {
            running = loop();
            /* 窗口刚起来：主机那头可能正压着（别的插件在说话），对齐一次；拉不到就按没压算 */
            Promise.resolve().then(() => api.audioFocusStatus()).then((s) => { if (!stopped) player.setHostDuck(s); }).catch(() => {});
          }
          return running;
        },
        stop() { stopped = true; },
      };
    }

    const inject = ['slots', 'locale', 'layout'];

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-music: dictionaries');
      const t = ctx.locale.bind(NS);

      const api = createHostApi(t);
      const library = createLibrary(api);
      /* §3.11：主机那边的开关（自动重扫）；设置页「音乐库」区用 */
      const settingsService = createSettingsService(api);
      const updateService = createUpdateService(api);
      /* 封面取色：一个插件一份（按封面地址缓存）——歌词条、正在播放页、迷你条共用（§3.7 歌词条带进来的，§3.13 接到后两处） */
      const coverAccent = createCoverAccent();
      const lyricsService = createLyricsService(api);
      const artistService = createArtistService(api);
      const artistPageService = createArtistPageService(api);
      const artistImageService = createArtistImageService(api);
      const onboardingService = createOnboardingService(api);
      const recoService = createRecoService(api);
      /* 三十三期：歌单服务（曲库内智能歌单；列表懒加载，进歌单子页才取） */
      const playlistsService = createPlaylistsService(api);
      let syncAfterDownload = null;
      const downloadService = createDownloadService(api, () => {
        if (syncAfterDownload) syncAfterDownload();
      });
      const syncService = createSyncService(api);
      const historyService = createHistoryService(api);
      /* ---- 自诊断：客户端错误落盘 ----------------------------------------------
       * DSH 的 SlotErrorBoundary 会把 slot 入口的渲染异常吞掉并 abdicate 该入口（之后点侧栏永远空白），
       * 且不会把异常文本持久化。所以：① 面板内部包一层自己的错误边界（更近的边界先接住 → 不会 abdicate）；
       * ② window error / unhandledrejection / console.error 里的 slot crash 一律 POST 到主机落盘；
       * ③ 响度均衡的关键节点（跨源探测 / 接管失败 / 逃生 / 退回重载）也走这里，kind 为 loudness，
       *    主机按警告记进诊断日志——事后能知道「这台机器上均衡到底有没有生效、为什么没生效」。
       * report 只在事件发生时才读 ui（ui 在下面才建；这些事件都晚于面板启动）。 */
      const report = (payload) => {
        try {
          const body = { view: ui.getSnapshot().view, ...payload };
          fetch(resolveUrl('/dsh-music/api/client-report'), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true,
          }).catch(() => {});
        } catch { /* 诊断绝不能反过来弄坏面板 */ }
      };
      /* 响度均衡的诊断出口：同一个事件（同一条路由）一次会话只报一次，不然每首歌都刷一行 */
      const loudSeen = new Set();
      const loudDiag = ({ event, detail }) => {
        const key = `${event}@${(detail && detail.route) || (detail && detail.track) || (detail && detail.case) || ''}`;
        if (loudSeen.has(key)) return;
        loudSeen.add(key);
        report({ kind: 'loudness', event, detail });
      };

      /* 播放事件落库 → 即时刷新历史统计/排行（无需切页）；响度均衡的关键节点经 loudDiag 落盘；
       * 播放器「重新扫描」扫完 → 曲库列表直接采用回包 */
      const player = createPlayer(t, api, () => historyService.refreshSoon(), loudDiag, {
        onRescanned: (data) => { if (!library.adopt(data)) library.load(); },
        /* §3.2：等曲库列表到了（首扫没完就等它完；出错 / 等太久给 null）再恢复队列 */
        libraryTracks: () => new Promise((resolve) => {
          let done = false;
          let off = null;
          const finish = (tracks) => { if (done) return; done = true; if (off) off(); resolve(tracks); };
          const cur = library.source.getSnapshot();
          if (cur.status === 'ready') return finish(cur.tracks);
          if (cur.status === 'error') return finish(null);
          /* store 的 subscribe 不带参数（只通知「变了」），状态自己去取 */
          off = library.source.subscribe(() => { const st = library.source.getSnapshot(); if (st.status === 'ready') finish(st.tracks); else if (st.status === 'error') finish(null); });
          setTimeout(() => finish(null), 15000);
        }),
        /* §3.4 队列改动的轻提示（「下一首播放：××」）走面板那条 toast */
        toast: (text) => ui.set({ toast: { kind: 'queue', text, at: Date.now() } }),
        /* §3.8：面板开着（没被收起）后台才去量歌 */
        panelActive: () => !!ui.getSnapshot().panelActive,
      });
      const previewService = createPreviewService(api);
      const warmService = createWarmService(previewService, player, api, t);
      const likesService = createLikesService(api, () => downloadService.warm(), () => historyService.refreshSoon());
      /* 曲目入库完成（单曲落盘或整批结束）→ 同步刷新曲库与「我喜欢」，无需切页即可直接播放 */
      syncAfterDownload = () => {
        library.load();
        likesService.load();
      };
      /* 喜欢列表导入（网易云 / QQ 音乐）：导入完成后刷新 ♥ 列表 */
      const likedSyncService = createLikedSyncService(api, () => likesService.load());
      /* 清单 §3.17：在线歌单（只读）——哪些平台有这个能力、登没登录，跟着 liked-sync 的登录态走 */
      const onlineService = createOnlinePlaylistsService(api);
      /* 十九期：Apple Music 收藏 / 歌单同步——回传或同步完成后刷新 ♥ 列表 */
      const appleSyncService = createAppleSyncService(api, () => likesService.load());
      /* 十八期：一键入库任务——每核实一首就刷新 ♥ 列表（找到的行亮起）与曲库（下好的能播）；面板重开时接上还在跑的任务 */
      /* 核实任务把歌交给下载管线时（downloadRunning），顺手让下载浮层接上队列——续跑 / 别处发起的批次也能看见 */
      const ingestService = createIngestService(api, (s) => { library.load(); likesService.load(); if (s && s.downloadRunning) downloadService.warm(); });
      ctx.effect(() => () => {
        downloadService.dispose();
        syncService.dispose();
        previewService.dispose();
        likedSyncService.dispose();
        appleSyncService.dispose();
        historyService.dispose();
        ingestService.dispose();
      }, 'dsh-music: s3 poll timers');
      likedSyncService.load();
      appleSyncService.load();
      downloadService.warm();
      syncService.warm();
      /* First run: open the settings page only when the host explicitly says the
       * flow is not completed (a missing endpoint must never interrupt users). */
      onboardingService.load().then((data) => {
        if (data && data.completed === false) ui.set({ view: 'settings', settingsSection: null, firstRun: true });
      });
      ctx.effect(() => () => onboardingService.dispose(), 'dsh-music: onboarding timer');
      /* v6 mini-window semantics changed: close now means "hidden until shown".
       * One-time prefs migration makes the mini player visible by default for
       * users whose stored prefs come from the old floating-ball behaviour. */
      const savedPrefs = readPrefs();
      const initialTheme = THEMES.some(({ id }) => id === savedPrefs.theme) ? savedPrefs.theme : 'classic';
      const miniPrefsOk = savedPrefs.miniVersion === 2;
      if (!miniPrefsOk) writePrefs({ miniVersion: 2, miniHidden: false, miniCollapsed: false });
      const ui = createStore({
        view: themeHome(initialTheme),
        theme: initialTheme,
        settingsFromTheme: 'classic',
        miniHidden: miniPrefsOk ? !!savedPrefs.miniHidden : false,
        miniCollapsed: miniPrefsOk ? !!savedPrefs.miniCollapsed : false,
        artistName: null,
        settingsSection: null,
        libTabWish: null,
        playlistGenWish: false,
        playlistOpenId: null,
        /* 三十六期：曲库位置的一次性愿望（返回时原样恢复打开的专辑 / 搜索词），与 libTabWish / playlistOpenId 一起由 LibraryView 挂载时消费 */
        libAlbumWish: null,
        libQueryWish: null,
        /* 三十六期：曲库「现在在哪」（tab / 打开的专辑 / 打开的歌单 / 搜索词），LibraryView 每次变化后上报；离开曲库时压进栈，返回时恢复 */
        libLoc: null,
        /* 面板/迷你条共用背景预设（prefs 持久化，默认小蓝鱼水印） */
        bg: BG_IDS.includes(savedPrefs.bg) ? savedPrefs.bg : 'logo',
        downloadFloat: null,
        miniRect: null,
        /* 0.8.23：播放栏 / 迷你条 ··· 里的「歌词不对」是面板外的入口——记一个愿望，切到「正在播放」后把修正弹窗直接打开（一次性） */
        lyricsFix: false,
        /* 二十六期：音乐面板是否正挂载（用户正开着它）。true 时悬浮迷你条让位、走带由面板底部播放栏接管；
         * 面板卸载（切到别的面板）自动还回来。由 MusicPanel 的挂载 effect 维护，不持久化。 */
        panelActive: false,
        /* 借鉴清单 §3.7：聊天输入框旁的三颗播放控制钮（设置里可开，默认关）。开且有歌时迷你条让位。 */
        composerControls: savedPrefs.composerControls === true,
        /* 借鉴清单 §3.7 第 5 步：聊天输入框上方的歌词条（设置里可开，默认关） */
        composerLyrics: savedPrefs.composerLyrics === true,
        /* 导航历史栈：返回 = 回到刚才的地方（不再写死「返回推荐」/「返回曲库」） */
        navStack: [],
        /* 三十六期：首启流程未完成——完成 / 跳过之前，任何导航（页签、迷你条、播放栏、唱片抽屉的遮罩与 X、Esc）都不能把人带离设置页；
         * 只有设置页自己的出口（onRoute / onViewLikes）和错误边界的重置会解除。由首启 boot 置位，不持久化。 */
        firstRun: false,
      });
      /* 主视图切换：栈里压「能原样回到的位置」（视图 + 歌手名 + 曲库位置 + 设置分区），上限 20。
       * 三十六期：进曲库且没点名去哪（页签、空态「去曲库」、悬浮条「打开曲库」、返回）→ 回到上次离开时的位置；去别处时清掉没用上的曲库愿望 */
      const openView = (view, extra) => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        const prev = NAV_VIEWS.includes(cur.view) ? cur.view : null;
        const stack = prev && prev !== view ? [...(cur.navStack || []), navEntry(cur)].slice(-20) : (cur.navStack || []);
        /* 进曲库：点名了去哪（libTabWish / playlistOpenId）就只按点名的来，其余愿望清掉；没点名 → 回到上次离开时的位置（libLoc）；
         * 已经在曲库里（页脚「AI 歌单」、首页页头「正在播放 · 歌单名」）不动别的愿望；去别处一律清 */
        const explicit = !!(extra && (extra.libTabWish || extra.playlistOpenId));
        const restore = view !== 'library' ? NO_WISH : prev === 'library' ? {} : explicit ? NO_WISH : libWishOf(cur.libLoc);
        ui.set({ view, navStack: stack, recordSearch: false, recordQueue: false, lyricsFix: false, ...restore, ...(extra || {}) });
      };
      const openArtistPage = (name) => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        /* 已经在这位歌手的页上（相关歌手里再点自己）：不重复压栈，否则「返回」看起来像没反应 */
        if (cur.view === 'artist' && (cur.artistName || '') === (name || '')) return;
        const stack = [...(cur.navStack || []), navEntry(cur)].slice(-20);
        ui.set({ view: 'artist', artistName: name, navStack: stack });
      };
      /* 回退一步：回到栈顶那一格（曲库带上离开时的位置）；没有历史就回主题首页（经典：曲库；唱片：舞台） */
      const goBack = () => {
        const cur = ui.getSnapshot();
        if (cur.firstRun) return;
        const stack = cur.navStack || [];
        const top = stack[stack.length - 1];
        ui.set(top
          ? { ...restoreEntry(top), navStack: stack.slice(0, -1) }
          : { view: themeHome(cur.theme), settingsSection: null, navStack: [] });
      };
      const backLabel = (t) => {
        const cur = ui.getSnapshot();
        const top = (cur.navStack || [])[(cur.navStack || []).length - 1];
        const names = { record: t('themeRecord'), library: t('tabLibrary'), reco: t('tabReco'), now: t('tabNow'), history: t('tabHistory'), artist: (top && top.artistName) || t('artistPageTitle'), settings: t('settingsTitle') };
        /* 空栈的落点 = 主题首页（经典：曲库；唱片：舞台），文案要跟落点一致 */
        return fmt(t('backTo'), { target: top ? (names[top.view] || names.library) : (cur.theme === 'record' ? names.record : names.library) });
      };
      const setMiniHidden = (hidden) => {
        /* Showing the mini player always restores the full bar (fab -> bar).
         * 面板内悬浮条本来就让位：切一下开关眼前什么都不会变，所以每次切换都弹一条轻提示说清「发生了什么、去哪儿看」。 */
        const toast = { kind: 'mini', on: !hidden, text: t(hidden ? 'miniHiddenToast' : 'miniShownToast'), at: Date.now() };
        ui.set(hidden ? { miniHidden: true, toast } : { miniHidden: false, miniCollapsed: false, toast });
        writePrefs(hidden ? { miniHidden: true } : { miniHidden: false, miniCollapsed: false });
      };
      const setMiniCollapsed = (collapsed) => {
        ui.set({ miniCollapsed: collapsed });
        writePrefs({ miniCollapsed: collapsed });
      };
      const setComposerControls = (on) => {
        ui.set({ composerControls: on });
        writePrefs({ composerControls: on });
      };
      const setComposerLyrics = (on) => {
        ui.set({ composerLyrics: on });
        writePrefs({ composerLyrics: on });
      };

      ctx.effect(() => () => player.dispose(), 'dsh-music: player engine');
      /* §3.8 ReplayGain：曲库列表到了 → 播放器登记每首歌的标签 / 大小，面板开着又没在放歌时后台把没标签的量一遍；
       * 面板开关、页面可见性变了也踢一脚（插件停用就退订） */
      ctx.effect(() => {
        const note = () => { const st = library.source.getSnapshot(); player.noteTracks(st.status === 'ready' ? st.tracks : []); };
        const offLib = library.source.subscribe(note);
        note();
        const kick = () => player.kickLoudnessJob(300);
        const offUi = ui.subscribe(kick);
        const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
        if (hasDoc) document.addEventListener('visibilitychange', kick);
        return () => { offLib(); offUi(); if (hasDoc) document.removeEventListener('visibilitychange', kick); };
      }, 'dsh-music: 响度事实与后台预量');
      /* §3.6：同窗口 API——别的插件（朗读、语音助手）在自己要出声的前后调 window.__dshMusicAudioFocus.begin('tts') / .end('tts')，
       * 音乐压下去、再回来。接口形状和 dsh-music-panel 一致；插件停用就收走 */
      ctx.effect(() => {
        if (typeof window === 'undefined') return;
        window.__dshMusicAudioFocus = player.audioFocus;
        return () => { if (window.__dshMusicAudioFocus === player.audioFocus) delete window.__dshMusicAudioFocus; };
      }, 'dsh-music: 压低音量的同窗口 API');
      /* §3.5 模型点歌的执行者：挂在插件本身上（不挂在面板上），面板从没打开过也能播；插件停用就停 */
      const controlRunner = createControlRunner({ api, player, library });
      ctx.effect(() => {
        controlRunner.start();
        return () => controlRunner.stop();
      }, 'dsh-music: 模型点歌执行者');
      /* §3.11 自动重扫：盯着主机的曲库事件流——曲库变了，列表自己重拉（事件里带版本号，一样的不重拉）；
       * 「我喜欢」里在库 / 不在库的标记取决于曲库，一并重拉。多开的面板靠这条保持同步，开关关着时也一样 */
      ctx.effect(() => {
        const feed = library.watch({ onEvent: () => { likesService.load(); } });
        /* 等手里第一份曲库落定再开始盯：免得兜底轮询头一问和正在拉的那份撞上、白白多拉一遍 */
        let cancelled = false;
        library.load().then(() => { if (!cancelled) feed.start(); });
        return () => { cancelled = true; feed.stop(); };
      }, 'dsh-music: library events');
      settingsService.load();

      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {};
        const el = document.createElement('style');
        el.setAttribute('data-dsh-music', '');
        el.textContent = CSS;
        document.head.appendChild(el);
        return () => { el.remove(); };
      }, 'dsh-music: styles');

      /* ② 的接线：window error / unhandledrejection / console.error 里的 slot crash 一律 POST 到主机落盘（report 见上） */
      ctx.effect(() => {
        if (typeof window === 'undefined' || !window.addEventListener) return () => {};
        const onWindowError = (e) => report({ kind: 'window.error', message: String((e && e.message) || ''), stack: e && e.error && e.error.stack, detail: { file: e && e.filename, line: e && e.lineno, col: e && e.colno } });
        const onRejection = (e) => { const r = e && e.reason; report({ kind: 'unhandledrejection', message: String((r && r.message) || r), stack: r && r.stack }); };
        window.addEventListener('error', onWindowError);
        window.addEventListener('unhandledrejection', onRejection);
        const origError = console.error;
        const patchedError = function (...args) {
          try {
            const text = typeof args[0] === 'string' ? args[0] : '';
            const errIdx = args.findIndex((a) => a && typeof a.stack === 'string');
            const err = errIdx >= 0 ? args[errIdx] : null;
            if (!text.startsWith('[dsh-music]') && (/slot entry crashed/.test(text) || (err && /dsh-music|dshm-|plugins\/\?\?/.test(String(err.stack))))) {
              report({
                kind: 'console.error',
                message: [text, err && err.message].filter(Boolean).join(' | ').slice(0, 4000),
                stack: err && String(err.stack),
                componentStack: args.slice(errIdx + 1).filter((a) => typeof a === 'string').join('\n').slice(0, 8000) || undefined,
              });
            }
          } catch { /* ignore */ }
          return origError.apply(this, args);
        };
        console.error = patchedError;
        return () => {
          window.removeEventListener('error', onWindowError);
          window.removeEventListener('unhandledrejection', onRejection);
          if (console.error === patchedError) console.error = origError;
        };
      }, 'dsh-music: diagnostics');

      /* 面板级错误边界：任何一页渲染抛错都在这里兜住（错误卡 + 回到曲库），不冒泡到 DSH 的 SlotErrorBoundary。
         需要 React.Component（真 React 才有）；极简 React 垫片（如 scripts/client-render-smoke.mjs 的 mock）下退化为直通组件。 */
      const hasReactComponent = typeof React.Component === 'function';
      const PanelErrorBoundary = hasReactComponent ? class PanelErrorBoundary extends React.Component {
        state = { failed: false, error: null };
        static getDerivedStateFromError(error) { return { failed: true, error }; }
        componentDidCatch(error, info) {
          try { report({ kind: 'boundary', message: String((error && error.message) || error), stack: error && error.stack, componentStack: info && info.componentStack }); } catch { /* ignore */ }
        }
        reset = () => { try { ui.set({ view: themeHome(ui.getSnapshot().theme), navStack: [], firstRun: false }); } catch { /* ignore */ } this.setState({ failed: false, error: null }); };
        render() {
          if (!this.state.failed) return this.props.children;
          const { t } = this.props;
          const err = this.state.error;
          return h('div', { className: 'dshm-crash', role: 'alert' },
            h(IconAlert, { size: 22 }),
            h('h2', null, t('panelCrashedTitle')),
            h('p', null, t('panelCrashedBody')),
            h('pre', null, String((err && err.message) || err || '') + (err && err.stack ? '\n\n' + err.stack : '')),
            h('div', { className: 'dshm-crash-actions' },
              h('button', { type: 'button', className: 'dshm-chipbtn dshm-chipbtn-primary', onClick: this.reset }, h(IconNote, { size: 14 }), t('panelCrashedReset'))));
        }
      } : function PanelErrorBoundary(props) { return props.children; };
      /* slot 入口：先包边界，再把壳层传来的全部 props（含 useXxx hooks）原样交给 MusicPanel。 */
      function ViewReporter({ useUi }) {
        const view = useUi((s) => s.view);
        useEffect(() => { report({ kind: 'event', event: 'view', view }); }, [view]);
        return null;
      }
      const PanelRoot = hasReactComponent ? class PanelRoot extends React.Component {
        render() {
          return h(PanelErrorBoundary, { t: this.props.t },
            h(ViewReporter, { useUi: this.props.useUi }),
            h(MusicPanel, this.props));
        }
      } : function PanelRoot(props) {
        /* 无 React.Component 的垫片下不能建边界：保持旧契约，直接返回 MusicPanel 的元素（scripts/client-render-smoke.mjs 依赖这一点）。 */
        return h(MusicPanel, props);
      };

      /* 借鉴清单 §3.7：对话输入框里的播放控制（conversation.input.right，发送键左边）。
       * 面板参照 plugin.js 的 mountSilent 形态：组件自己从 ctx.hooks.player / ctx.hooks.ui 取状态，
       * 出错只吞掉自己（返回 null），聊天壳层不受牵连——三颗钮坏了不该让输入框消失。
       * 两道保险：渲染抛错由 ComposerBoundary（真错误边界）兜；点击处理里的错用 safeCall 就地咽掉
       * （React 的错误边界接不到事件处理里的异常，不包会冒到 window.onerror）。 */
      const safeCall = (fn, slot) => (ev) => {
        try { return fn(ev); } catch (error) {
          try { report({ kind: 'boundary', slot: slot || 'conversation.input.right', message: String((error && error.message) || error), stack: error && error.stack }); } catch { /* ignore */ }
          return undefined;
        }
      };
      function ComposerControls({ t, player, ui, usePlayer, useUi }) {
        const on = useUi((s) => s.composerControls);
        const track = usePlayer((s) => s.track);
        const playing = usePlayer((s) => s.playing);
        const resumable = usePlayer((s) => s.resumable); /* §3.2：摆回来的那一首，播放键叫「继续播放」 */
        if (!on || !track || !player) return null; /* 没接上播放器服务（壳层没给 player）→ 这一格什么都不放，别抛 */
        return h('div', { className: 'dshm-composer' },
          h(IconButton, { label: t('prev'), title: t('prev'), onClick: safeCall(player.prev) }),
          h(IconButton, { label: playing ? t('pause') : resumable ? t('resumePlay') : t('play'), title: playing ? t('pause') : resumable ? t('resumePlay') : t('play'), onClick: safeCall(player.toggle), className: 'dshm-playbar-play' }),
          h(IconButton, { label: t('next'), title: t('next'), onClick: safeCall(player.next) }));
      }
      /* 真错误边界：三颗钮渲染时抛错 → 只咽掉自己（这一格返回 null，座位空着），记一条诊断；不冒泡到聊天输入框的槽位。
       * 需要 React.Component（真 React 才有）；极简 React 垫片（如 scripts/client-render-smoke.mjs 的 mock）下退化为直通组件。 */
      const ComposerBoundary = hasReactComponent ? class ComposerBoundary extends React.Component {
        state = { failed: false };
        static getDerivedStateFromError() { return { failed: true }; }
        componentDidCatch(error, info) {
          try { report({ kind: 'boundary', slot: this.props.slot || 'conversation.input.right', message: String((error && error.message) || error), stack: error && error.stack, componentStack: info && info.componentStack }); } catch { /* ignore */ }
        }
        render() { return this.state.failed ? null : this.props.children; }
      } : function ComposerBoundary(props) { return props.children; };
      function ComposerRoot(props) {
        /* 壳层把 inject() 的结果原样当 props 传进来：player 是服务（prev / toggle / next 在它身上，不在 store 上）；
         * hooks.player / hooks.ui 经壳层（ui-slots 的 PropsHooks：use + 首字母大写）变成 usePlayer / useUi 两个 selector hook。
         * 曾经写错过两处——从 props.hooks 上取 player（那是 store，按钮点了没反应）、inject 里给了 ui.source（store 没有 .source，
         * useUi 恒 undefined）→ 真机上三颗钮永远不出现；冒烟脚本自己造 hooks prop 把它盖住了（同 docs/verification-v12.md 的遮蔽教训）。 */
        const player = props.player;
        const ui = props.ui;
        const usePlayer = props.usePlayer || (typeof player === 'function' ? player : null);
        const useUi = props.useUi || (typeof ui === 'function' ? ui : null);
        if (!usePlayer || !useUi) return null;
        try { return h(ComposerBoundary, null, h(ComposerControls, { t: props.t, player, ui, usePlayer, useUi })); }
        catch { return null; }
      }

      /* 借鉴清单 §3.7 第 5 步：输入框上方的歌词条（conversation.input.dock）。
       * 一行 = 音符 + EQ（播放时动、暂停落平）+ 当前句；前奏显示首句（淡），没词 / 纯音乐 / 还在找 / 出错都兜底「歌名 · 歌手」——
       * 这一条只要开着且有歌就永远不为空。整行是一颗按钮，点进「正在播放」。强调色跟封面走，取不到就用主题品牌色。
       * 与播放栏 / 迷你条 / 正在播放同一套当前行算法（position + 0.2s 容差，取最后一条已到时间的行）。 */
      function ComposerLyrics({ t, player, usePlayer, useUi, lyrics, useLyrics, openNow, coverAccent }) {
        const on = useUi((s) => s.composerLyrics) === true;
        const track = usePlayer((s) => s.track);
        const playing = usePlayer((s) => s.playing);
        const position = usePlayer((s) => s.position);
        const trackId = track ? track.id : null;
        const snap = useLyrics((s) => (trackId && s && s.trackId === trackId ? s : null));
        const coverUrl = on && track && track.coverUrl ? resolveUrl(track.coverUrl) : '';
        const accent = useCoverAccent(coverAccent, coverUrl);
        /* 歌词谁用谁取：歌词条常驻在聊天页，面板没开过也要有词 */
        useEffect(() => { if (on && trackId && lyrics) lyrics.load(trackId); }, [on, trackId, lyrics]);
        if (!on || !track || !player) return null; /* 关着 / 没歌 / 壳层没接上播放器服务 → 这一格什么都不放 */
        const lines = (snap && snap.data && snap.data.synced && Array.isArray(snap.data.lines)) ? snap.data.lines : [];
        let activeIdx = -1;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].time == null) continue;
          if (position + 0.2 >= lines[i].time) activeIdx = i;
          else break;
        }
        const intro = !!(snap && snap.status === 'ready' && lines.length > 0 && activeIdx < 0);
        const activeLine = activeIdx >= 0 ? (lines[activeIdx].text || '♪') : '';
        const nextLine = intro ? (lines[0].text || '♪') : '';
        const title = track.title || t('untitled');
        const artist = track.artist || '';
        const label = activeLine ? t('miniLyrics') + '：' + activeLine
          : nextLine ? fmt(t('barIntroAria'), { time: formatTime(Math.max(0, lines[0].time - position)), line: nextLine })
            : title + (artist ? ' · ' + artist : '');
        return h('button', {
          type: 'button', className: 'dshm-cl', title: t('openNow'), 'aria-label': label,
          'data-line': activeLine ? 'line' : nextLine ? 'next' : 'title',
          style: accent ? { '--dshm-cl-accent': accent } : undefined,
          onClick: safeCall(() => { if (openNow) openNow(); }, 'conversation.input.dock'),
        },
          h('span', { className: 'dshm-cl-note', 'aria-hidden': true }, h(IconNote, { size: 12 })),
          h(EqBars, { playing }),
          h('span', { className: 'dshm-cl-text' },
            (activeLine || nextLine)
              ? h('span', { key: String(trackId) + ':' + activeIdx, className: cx('dshm-cl-line', nextLine && 'dshm-cl-line-dim') }, activeLine || nextLine)
              : h('span', { className: 'dshm-cl-title' }, title,
                artist ? h('span', { className: 'dshm-cl-title-sep', 'aria-hidden': true }, ' · ') : null, artist)));
      }
      function ComposerLyricsRoot(props) {
        /* 同 ComposerRoot：inject() 的结果原样当 props；hooks.player / ui / lyrics 经壳层（PropsHooks）变成 usePlayer / useUi / useLyrics */
        const player = props.player;
        const lyrics = props.lyrics;
        const usePlayer = props.usePlayer || (typeof player === 'function' ? player : null);
        const useUi = props.useUi || (typeof props.ui === 'function' ? props.ui : null);
        const useLyrics = props.useLyrics || (typeof lyrics === 'function' ? lyrics : null);
        if (!usePlayer || !useUi || !useLyrics) return null;
        try { return h(ComposerBoundary, { slot: 'conversation.input.dock' }, h(ComposerLyrics, { t: props.t, player, usePlayer, useUi, lyrics, useLyrics, openNow: props.openNow, coverAccent: props.coverAccent })); }
        catch { return null; }
      }

      // Sidebar entry: global "音乐" panel icon.
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 30,
        label: () => t('panel'),
        locale: NS,
      }, PanelIcon)), 'dsh-music: sidebar entry');

      // Main panel keyed by the same id.
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => ({
          player, library, lyrics: lyricsService, artist: artistService, artistImages: artistImageService, onboarding: onboardingService,
          reco: recoService, playlists: playlistsService, download: downloadService, sync: syncService, history: historyService,
          likes: likesService, preview: previewService, warm: warmService, likedSync: likedSyncService, appleSync: appleSyncService, ingest: ingestService, online: onlineService,
          hostSettings: settingsService, hostUpdate: updateService, coverAccent,
          openView, openArtistPage, goBack, backLabel, setMiniHidden, setComposerControls, setComposerLyrics, ui, artistPage: artistPageService,
          hooks: {
            player: player.source, library: library.source, ui,
            lyrics: lyricsService.source, artist: artistService.source, artistPage: artistPageService.source, artistImages: artistImageService.source, onboarding: onboardingService.source,
            reco: recoService.source, playlists: playlistsService.source, download: downloadService.source,
            sync: syncService.source, history: historyService.source,
            likes: likesService.source, preview: previewService.source,
            warm: warmService.source, likedSync: likedSyncService.source, appleSync: appleSyncService.source, ingest: ingestService.source, online: onlineService.source,
            settings: settingsService.source,
            update: updateService.source,
          },
        }),
      }, PanelRoot)), 'dsh-music: main panel');

      // Persistent mini player above every column.
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-music.mini-player',
        locale: NS,
        inject: () => ({
          player, lyrics: lyricsService, artistImages: artistImageService, likes: likesService, setMiniHidden, setMiniCollapsed, goBack, openView,
          openNow: () => { openView('now'); ctx.layout.selectPanel(PANEL_ID); },
          /* 迷你条 ··· 里的「歌词不对」：迷你条在面板外，要先把音乐面板选中，再让「正在播放」把修正弹窗打开 */
          openLyricsFix: () => { openView('now', { lyricsFix: true }); ctx.layout.selectPanel(PANEL_ID); },
          openArtistPage: (name) => { if (!name) return; openArtistPage(name); ctx.layout.selectPanel(PANEL_ID); },
          publishRect: (rect) => ui.set({ miniRect: rect }),
          coverAccent, /* §3.13：迷你条的强调色跟封面走 */
          hooks: { player: player.source, ui, lyrics: lyricsService.source, artistImages: artistImageService.source, likes: likesService.source },
        }),
      }, MiniPlayer)), 'dsh-music: mini player');

      // Persistent download/add-to-library status float (bottom-right, stacked above the mini bar), above every column.
      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: 'dsh-music.download-float',
        locale: NS,
        inject: () => ({
          download: downloadService, library, player, ui, ingest: ingestService, warm: warmService,
          openLibrary: () => openView('library'),
          hooks: { download: downloadService.source, library: library.source, ui, ingest: ingestService.source, warm: warmService.source },
        }),
      }, DownloadFloat)), 'dsh-music: download float');

      /* 借鉴清单 §3.7：聊天输入框（发送键左边）的三颗播放控制钮；开关在设置→播放，默认关。 */
      ctx.effect(() => ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'dsh-music.composer-controls',
        locale: NS,
        inject: () => ({
          download: downloadService, library, player, ui, ingest: ingestService, warm: warmService,
          hooks: { player: player.source, ui }, /* ui 本身就是 store（同 main / 迷你条的 inject） */
        }),
      }, ComposerRoot)), 'dsh-music: composer controls');

      /* 借鉴清单 §3.7 第 5 步：聊天输入框正上方的歌词条（conversation.input.dock 是 list 槽位、整行宽；
       * order 30 排在待发队列（20）之下、紧贴输入框卡片）。开关在设置→播放，默认关；没在放歌时这一格返回 null，座位不占。 */
      ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
        name: 'conversation.input.dock',
        id: 'dsh-music.composer-lyrics',
        order: 30,
        locale: NS,
        inject: () => ({
          player, lyrics: lyricsService, ui, coverAccent,
          openNow: () => { openView('now'); ctx.layout.selectPanel(PANEL_ID); },
          hooks: { player: player.source, ui, lyrics: lyricsService.source },
        }),
      }, ComposerLyricsRoot)), 'dsh-music: composer lyrics');

      /* 启动心跳：记录壳层实际看到的 main 入口（排查「点侧栏空白」时区分：入口没注册 / 入口被 abdicate / 渲染抛错）。 */
      try {
        const entriesMain = typeof ctx.slots.entries === 'function' ? ctx.slots.entries('main').map((e) => (e.options && e.options.key) || '?') : null;
        report({ kind: 'event', event: 'boot', detail: { entriesMain, react: React.version, hasLayout: !!(ctx.layout && ctx.layout.selectPanel) } });
      } catch { /* ignore */ }
      /* 自检（一次性）：主机数据目录存在 SELF_CHECK_NOW 标志时，等收藏列表加载完，挑一首「来源是扫描记录对象」
       * 的收藏曲目静默加载到播放器，再切到「正在播放」页并选中面板。
       * 这是 0.8.13「首页播放 → 正在播放空白」（React #31：对象当文本渲染）的回归路径；结果写 client-report.log。 */
      fetch(resolveUrl('/dsh-music/api/debug/self-check')).then((r) => r.json()).then(async (j) => {
        if (!j || !j.run) return;
        try {
          if (likesService && likesService.load) await likesService.load();
          await new Promise((r2) => setTimeout(r2, 1200));
          const items = (likesService.source.getSnapshot().items || []);
          const libTracks = library.source.getSnapshot().tracks || [];
          const it = items.find((x) => x && x.source && typeof x.source === 'object' && (x.audioUrl || (x.trackId && libTracks.some((l) => l.id === x.trackId && l.audioUrl))));
          let picked = null;
          if (it) {
            const local = (!it.audioUrl && it.trackId && libTracks.find((l) => l.id === it.trackId)) || null;
            picked = {
              id: it.trackId || ('liked::' + it.key), key: it.key, title: it.title, artist: it.artist,
              album: it.album || (local ? local.album : ''), duration: (local && local.duration) || Math.round((it.durationMs || 0) / 1000),
              audioUrl: it.audioUrl || (local ? local.audioUrl : null), coverUrl: it.coverUrl || (local ? local.coverUrl : null),
              muted: false, inLibrary: true, durationMs: it.durationMs || null, isrc: it.isrc || null,
              sources: it.sources || null, source: it.source,
            };
            player.playTracks([picked], 0, { autoplay: false });
          }
          openView('now');
          if (ctx.layout && ctx.layout.selectPanel) ctx.layout.selectPanel(PANEL_ID);
          const ps = player.source.getSnapshot();
          report({ kind: 'event', event: 'selfcheck', view: 'now', detail: { picked: picked ? picked.id : null, sourceType: picked ? typeof picked.source : null, playing: !!ps.playing, track: ps.track ? (ps.track.artist + ' - ' + ps.track.title) : null } });
        } catch (err) { report({ kind: 'selfcheck.error', message: String((err && err.message) || err), stack: err && err.stack }); }
      }).catch(() => {});

      // Warm the library so the panel opens populated; errors surface in-view.
      library.load();
      player.restoreSession(); /* §3.2 重启续播：读回上次的队列 + 位置（曲库到了再对 id），不出声 */
      ingestService.warm();
    }

    return { inject, apply };
  },
});
