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
    const IconChevronRight = makeIcon([['path', { d: 'M9.5 6l6 6-6 6' }]]);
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
    const IconCopy = makeIcon([['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }], ['path', { d: 'M5 15V6a2 2 0 0 1 2-2h9' }]]);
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
    const IconImage = makeIcon([
      ['rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.2 }],
      ['circle', { cx: 8.5, cy: 9.5, r: 1.4 }],
      ['path', { d: 'M20.5 15.5l-4.5-4.5-6.5 6.5' }],
    ]);
    const IconMore = makeIcon([
      ['circle', { cx: 5.5, cy: 12, r: 1.4, ...FILLED }],
      ['circle', { cx: 12, cy: 12, r: 1.4, ...FILLED }],
      ['circle', { cx: 18.5, cy: 12, r: 1.4, ...FILLED }],
    ]);
    /* §3.3 睡眠定时器：一轮月牙（路径自绘） */
    const IconMoon = makeIcon([['path', { d: 'M20.8 13.1A8.5 8.5 0 1 1 10.9 3.2a7.2 7.2 0 0 0 9.9 9.9z' }]]);
    /* §3.7 迷你页「在播放列表中定位」：一圈准星——圆 + 十字四个刻度 + 中心点 */
    const IconLocate = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 5.5 }],
      ['path', { d: 'M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2' }],
      ['circle', { cx: 12, cy: 12, r: 1.4, ...FILLED }],
    ]);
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
    /* 设置页左侧导航图标 */
    const IconLink = makeIcon([
      ['path', { d: 'M10 13a5 5 0 0 0 7.5.5l2.5-2.5a5 5 0 0 0-7.1-7.1l-1.4 1.4' }],
      ['path', { d: 'M14 11a5 5 0 0 0-7.5-.5L4 13a5 5 0 0 0 7.1 7.1l1.4-1.4' }],
    ]);
    const IconSliders = makeIcon([
      ['path', { d: 'M4 7h4M12 7h8M4 12h10M18 12h2M4 17h6M14 17h6' }],
      ['circle', { cx: 10, cy: 7, r: 2 }],
      ['circle', { cx: 16, cy: 12, r: 2 }],
      ['circle', { cx: 12, cy: 17, r: 2 }],
    ]);
    const IconLayers = makeIcon([
      ['path', { d: 'M12 3 3 7.5 12 12l9-4.5L12 3z' }],
      ['path', { d: 'M3 12l9 4.5 9-4.5' }],
      ['path', { d: 'M3 16.5 12 21l9-4.5' }],
    ]);
    const IconDatabase = makeIcon([
      ['ellipse', { cx: 12, cy: 5.5, rx: 7.5, ry: 2.5 }],
      ['path', { d: 'M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13' }],
      ['path', { d: 'M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5' }],
    ]);
    const IconChat = makeIcon([
      ['path', { d: 'M4.5 10.5c0-3.6 3.4-6.5 7.5-6.5s7.5 2.9 7.5 6.5-3.4 6.5-7.5 6.5c-1.2 0-2.4-.3-3.4-.7L4.8 18l1-3.3c-.8-1.2-1.3-2.6-1.3-4.2z' }],
      ['circle', { cx: 9.2, cy: 10.5, r: .9, ...FILLED }],
      ['circle', { cx: 12, cy: 10.5, r: .9, ...FILLED }],
      ['circle', { cx: 14.8, cy: 10.5, r: .9, ...FILLED }],
    ]);
    /* 专注心流态：内外双环共鸣 */
    const IconFocus = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 8.2 }],
      ['circle', { cx: 12, cy: 12, r: 3.4 }],
    ]);
    /* 声音琥珀：六边形结晶书签 */
    const IconAmber = makeIcon([
      ['path', { d: 'M12 3.2 18.6 7v10L12 20.8 5.4 17V7z' }],
      ['path', { d: 'M12 8.2v7.6M8.7 10.1l6.6 3.8M15.3 10.1l-6.6 3.8' }],
    ]);
    /* 环境声场：微风细雨波纹 */
    const IconWaves = makeIcon([
      ['path', { d: 'M3.5 8.5c2.2-2 4.8-2 7 0s4.8 2 7 0 2.5-1 3-.5' }],
      ['path', { d: 'M3.5 15.5c2.2-2 4.8-2 7 0s4.8 2 7 0 2.5-1 3-.5' }],
    ]);
    /* 声学空间舱：同心声场波弧 */
    const IconStage = makeIcon([
      ['circle', { cx: 12, cy: 12, r: 2.2, ...FILLED }],
      ['path', { d: 'M7.8 8.2a5.6 5.6 0 0 0 0 7.6M16.2 8.2a5.6 5.6 0 0 1 0 7.6' }],
      ['path', { d: 'M4.8 5.6a9.4 9.4 0 0 0 0 12.8M19.2 5.6a9.4 9.4 0 0 1 0 12.8' }],
    ]);
    /* 沉浸剧场态：电影宽银幕取景角 */
    const IconCinema = makeIcon([
      ['path', { d: 'M4 8.5V6a1.5 1.5 0 0 1 1.5-1.5H8.5M15.5 4.5H18.5A1.5 1.5 0 0 1 20 6v2.5' }],
      ['path', { d: 'M20 15.5V18a1.5 1.5 0 0 1-1.5 1.5H15.5M8.5 19.5H5.5A1.5 1.5 0 0 1 4 18v-2.5' }],
    ]);

