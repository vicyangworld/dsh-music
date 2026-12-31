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
      { id: 'spring', nameKey: 'bgSpring' },
    ];
    const BG_IDS = BG_PRESETS.map((p) => p.id);

    const SPRING_SPARKS = [[4,11,-2,14],[11,15,-8,-12],[18,13,-5,18],[82,12,-3,-16],[89,16,-10,12],[95,14,-6,-14],[26,18,-9,10],[74,17,-4,-10]];
    function SpringLanternSvg({ cls, ch }) {
      return h('svg', { className: 'dshm-spring-lantern ' + cls, viewBox: '0 0 44 78', focusable: 'false' },
        h('line', { x1: 22, y1: 0, x2: 22, y2: 12, stroke: '#e8b34a', strokeWidth: 1.6 }),
        h('rect', { x: 16, y: 11, width: 12, height: 4, rx: 1.5, fill: '#e8b34a' }),
        h('ellipse', { cx: 22, cy: 31, rx: 17, ry: 17, fill: '#c82420', stroke: '#f0bf62', strokeWidth: 1.3 }),
        h('ellipse', { cx: 22, cy: 31, rx: 10, ry: 16.5, fill: 'none', stroke: 'rgba(244,197,106,.55)', strokeWidth: 1 }),
        h('ellipse', { cx: 22, cy: 30, rx: 6, ry: 9, fill: 'rgba(255,222,138,.28)' }),
        h('text', { x: 22, y: 36, textAnchor: 'middle', fill: '#fde29f', fontSize: 13, fontWeight: 700, fontFamily: 'Songti SC,STSong,serif' }, ch),
        h('rect', { x: 16, y: 47, width: 12, height: 4, rx: 1.5, fill: '#e8b34a' }),
        h('line', { x1: 22, y1: 51, x2: 22, y2: 72, stroke: '#e8b34a', strokeWidth: 1.8 }),
        h('line', { x1: 19, y1: 53, x2: 18, y2: 68, stroke: '#d9382e', strokeWidth: 1.2 }),
        h('line', { x1: 25, y1: 53, x2: 26, y2: 68, stroke: '#d9382e', strokeWidth: 1.2 }));
    }
    /* 背景层：五套氛围底纹；选中岁华时在主面板安全留白区挂出双宫灯「福/羊」与边缘金箔微粒。 */
    function BgLayer({ bg, kind }) {
      const id = BG_IDS.includes(bg) ? bg : 'logo';
      const isSpringPanel = id === 'spring' && (kind || 'panel') === 'panel';
      return h('div', { className: 'dshm-bg', 'data-dshm-bg': id, 'data-dshm-bg-kind': kind || 'panel', 'aria-hidden': true },
        isSpringPanel ? h('div', { className: 'dshm-spring-orn' },
          h(SpringLanternSvg, { cls: 'dshm-spring-lantern-a', ch: '福' }),
          h(SpringLanternSvg, { cls: 'dshm-spring-lantern-b', ch: '羊' }),
          h('div', { className: 'dshm-spring-sparks' }, SPRING_SPARKS.map(([x, dur, del, sx], i) => h('i', { key: i, style: { left: x + '%', animationDuration: dur + 's', animationDelay: del + 's', '--sx': sx + 'px' } })))) : null);
    }

    /* 零码表农历与跨年节庆窗判断（Node/Chromium V8 内置 en-US-u-ca-chinese，覆盖元旦 12/28–01/05 与非闰月腊月廿三–正月十五）。 */
    const FESTIVE_LUNAR_FMT = typeof Intl !== 'undefined' && Intl.DateTimeFormat
      ? new Intl.DateTimeFormat('en-US-u-ca-chinese', { year: 'numeric', month: 'numeric', day: 'numeric' })
      : null;
    function festiveSeason(now = new Date()) {
      const m = now.getMonth() + 1;
      const d = now.getDate();
      const y = now.getFullYear();
      if ((m === 12 && d >= 28) || (m === 1 && d <= 5)) {
        return { active: true, kind: 'newyear', targetYear: m === 12 ? y + 1 : y };
      }
      if (FESTIVE_LUNAR_FMT) {
        try {
          const map = {};
          for (const p of FESTIVE_LUNAR_FMT.formatToParts(now)) map[p.type] = p.value;
          const rawM = String(map.month || '');
          const isLeap = /bis/i.test(rawM);
          const lm = Number(rawM.replace(/\D/g, ''));
          const ld = Number(map.day);
          const ry = Number(map.relatedYear) || y;
          if (!isLeap && ((lm === 12 && ld >= 23) || (lm === 1 && ld <= 15))) {
            return { active: true, kind: 'cny', targetYear: lm === 12 ? ry + 1 : ry };
          }
        } catch { /* Intl 不可用时退回公历窗口 */ }
      }
      return { active: false, kind: null, targetYear: y };
    }

    /* ================================================================
     * 独立小蓝鱼系统（原画风 classic 与像素风 pixel 100% 同构）。
     *   - 偏好：
     *       fishStyle : 'classic'（原画风，默认）| 'pixel'（像素风）| 'off'（关闭）
     *       fishMotion: 'dock'（右下角陪伴，默认）| 'swim'（正在播放页带三条小鱼自由游动，其余页角落陪伴）
     *     向后兼容老版本 prefs.nowMotion === 'pixel'（自动迁移为 fishStyle='pixel', fishMotion='swim'）。
     *   - 同一套逻辑坐标、尺寸、调色板与物理状态机：
     *       主角 44×27 逻辑格、跟班 15×7 逻辑格、角落陪伴 56×44 逻辑格（固定 2 CSS px/格 → 112×88px，鱼身恒为 88×54px），
     *       正在播放页游动 3.5–5 CSS px/格（两种风格物理尺寸分毫不差）。
     *   - 原画风与像素风拥有完全一致的造型特征（还原 bundle/icon.png：电光蓝身 + 额头高光 + 冰白弧形肚皮 + 双胸鳍 +
     *     分叉双叶尾鳍 + 白蓝耳机梁 + 音符耳罩 + 亮眼高光 + 微笑嘴）与动态能力（呼吸浮沉 / 摆尾 / 眨眼 / 播放耳机律动 /
     *     冒气泡与音符 / 点击互动 / 下雪耳机积雪及 90 秒消融 / 正在播放页游动带三条小鱼），仅仅渲染风格不同。
     *   - 浅色 / 暗色共用双套语义调色板，切换主题时通过 MutationObserver 零延迟同步，彻底消除暗色「白肚皮反相」。
     * ================================================================ */
    const FISH_STYLES = [
      { id: 'classic', nameKey: 'fishStyleClassic' },
      { id: 'pixel', nameKey: 'fishStylePixel' },
      { id: 'off', nameKey: 'fishStyleOff' },
    ];
    const NOW_MOTION = [
      { id: 'dock', nameKey: 'nowMotionStatic' },
      { id: 'swim', nameKey: 'nowMotionPixel' },
    ];
    const fishStyleId = (v, fallback = 'classic') => (FISH_STYLES.some((s) => s.id === v) ? v : fallback);
    const nowMotionId = (v) => (v === 'swim' || v === 'pixel' ? 'swim' : 'dock');
    function resolveFishPrefs(prefs) {
      const p = prefs && typeof prefs === 'object' ? prefs : {};
      const hasNew = p.fishStyle !== undefined || p.fishMotion !== undefined;
      if (hasNew) {
        return {
          fishStyle: fishStyleId(p.fishStyle, 'classic'),
          fishMotion: nowMotionId(p.fishMotion != null ? p.fishMotion : p.nowMotion),
        };
      }
      if (p.nowMotion === 'pixel') return { fishStyle: 'pixel', fishMotion: 'swim' };
      return { fishStyle: 'classic', fishMotion: 'dock' };
    }

    /* 四档氛围场景预设：把底纹、小蓝鱼、天气静动与封面染色收束成一键心智，任何单独微调自动显示为自定义。 */
    const AMBIENCE_PRESETS = [
      { id: 'window', nameKey: 'sceneWindowName', descKey: 'sceneWindowDesc', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', quietWeather: false, noTint: false },
      { id: 'night', nameKey: 'sceneNightName', descKey: 'sceneNightDesc', bg: 'vinyl', fishStyle: 'classic', nowMotion: 'swim', quietWeather: false, noTint: false },
      { id: 'focus', nameKey: 'sceneFocusName', descKey: 'sceneFocusDesc', bg: 'mist', fishStyle: 'classic', nowMotion: 'dock', quietWeather: true, noTint: false },
      { id: 'pure', nameKey: 'scenePureName', descKey: 'scenePureDesc', bg: 'logo', fishStyle: 'off', nowMotion: 'dock', quietWeather: true, noTint: true },
      { id: 'spring', nameKey: 'sceneSpringName', descKey: 'sceneSpringDesc', bg: 'spring', fishStyle: 'classic', nowMotion: 'dock', quietWeather: false, noTint: false },
    ];
    function findAmbiencePreset(id) {
      return AMBIENCE_PRESETS.find((p) => p.id === id) || null;
    }
    function matchAmbiencePreset(st) {
      const s = st && typeof st === 'object' ? st : {};
      const bg = BG_IDS.includes(s.bg) ? s.bg : 'logo';
      const fishStyle = fishStyleId(s.fishStyle, 'classic');
      const nowMotion = nowMotionId(s.nowMotion);
      const quietWeather = !!s.quietWeather;
      const noTint = !!s.noTint;
      for (let i = 0; i < AMBIENCE_PRESETS.length; i++) {
        const p = AMBIENCE_PRESETS[i];
        if (p.bg !== bg || p.fishStyle !== fishStyle || p.quietWeather !== quietWeather || p.noTint !== noTint) continue;
        if (p.fishStyle !== 'off' && p.nowMotion !== nowMotion) continue;
        return p.id;
      }
      return null;
    }

    const FISH_PALETTES = Object.freeze({
      light: Object.freeze({
        k: 'rgba(15, 58, 168, 0.72)', b: '#2568ff', s: '#134be0', h: '#92beff', u: '#f2f6ff',
        c: '#cfe0fc', m: '#0c3088', t: '#649aff', w: '#ffffff', n: '#ffffff', p: '#bdd6f2',
        r: '#d9382e', y: '#f2be4a', g: '#ffe599',
      }),
      darkDock: Object.freeze({
        k: 'rgba(104, 160, 255, 0.74)', b: '#2f74ff', s: '#1a56e8', h: '#96c8ff', u: '#dfecff',
        c: '#b8cff8', m: '#0f2f7c', t: '#74abff', w: '#f5f9ff', n: '#eef6ff', p: '#8db4de',
        r: '#ef5347', y: '#f5c75c', g: '#fff0ad',
      }),
      darkSwim: Object.freeze({
        k: 'rgba(118, 174, 255, 0.56)', b: '#3c84ff', s: '#2260ea', h: '#a2d2ff', u: '#c4daff',
        c: '#9ac0f8', m: '#1b47a4', t: '#82b6ff', w: '#eaf2ff', n: '#eaf3ff', p: '#8db4de',
        r: '#e25a4e', y: '#ebb853', g: '#ffe49e',
      }),
    });
    const fishPalette = (dark, mode) => (!dark ? FISH_PALETTES.light : mode === 'swim' ? FISH_PALETTES.darkSwim : FISH_PALETTES.darkDock);
    const isDarkTheme = () => typeof document !== 'undefined' && !!document.body && document.body.hasAttribute('data-ds-dark-theme');

    const PIXEL_FISH = [44, 27]; /* 主角整条（身 + 分叉尾）的逻辑占地 */
    const PIXEL_MATE = [15, 7];
    const FISH_DOCK_BOX = [56, 44]; /* 角落陪伴逻辑舞台（固定 2 CSS px/格 → 112×88px，鱼身 88×54px） */
    const FISH_DOCK_SCALE = 2;
    const FISH_DOCK_ORIGIN = [6, 15]; /* 角落陪伴时鱼身原点 (6..50, 15..42)，上方 0..15 留给音符与气泡 */
    const PIXEL_SPEED = 8; /* 主角基础游速（逻辑格 / 秒），节奏从容不急躁 */
    const PIXEL_FRAME_MS = 46; /* 约 20 帧 / 秒封顶，省电 */
    const PIXEL_MATE_SLOTS = [[16, -9], [30, 8], [44, -3]]; /* 三条跟班各自盯在主人身后的编队槽位 */

    /* 主角像素点阵（36×27，忠实还原 bundle/icon.png：电光蓝身 + 额头高光 + 冰白弧形肚皮 + 双胸鳍 + 大眼 + 微笑嘴） */
    const PIXEL_FISH_BODY = [
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '............kkkkkkkkkk..............',
      '.........kkkbbbbbbbbbbkkk...........',
      '.......kkbbhhbbbbbbbbbbbbkk.........',
      '......kbhhhbbbbbbbbbbbbbbbbk........',
      '.....kbbhbbbbbbbbbbbbbbbbbbbk.......',
      '.....kbbwkkbbbbbbbbbbbbbbbbbbk......',
      '....kbbwkkkbbbbbwkkbbbbbbbbbbk......',
      '....kbbkkkkbbbbwkkkbbbbbbbbbbbk.....',
      '....kbbkkkkbbbbkkkkbbbbbbbbbbbk.....',
      '....kbbbbbmmmmbbbbbbbbbbbbbbbbk.....',
      '....kbbbbmmttmmbbbbbbbbbbbbbbbk.....',
      '...kkbuubmttttmbbbuuuuubbbbbbbk.....',
      '.kkbbkbuuuummmmbuuuuuuuuubbbbbk.....',
      'kbbbbkbuuuuuuuubbbbuuuuuuubbbbbkkbbk',
      'kbbsskbuuuuuuukbbbbkuuuuuuuukbbbbbbk',
      '.ksskkbuuuuuukbbbbbbkuuuuuukbbbbbkk.',
      '..kkkkbuuuuuukbbbbbbkuuuuukbbubkk...',
      '.....kbuuuuuuukbbbbsskuuuukubkk.....',
      '......kkuuuuuuukbbbsskuuuukkk.......',
      '........kkkuuuuukbssskkkkk..........',
      '...........kkkkkkskkk...............',
    ];
    /* 主角像素耳机层（36×27，独立叠画在身体之上，播放音乐时可随节拍微幅律动，含白色头梁、左耳罩、带白色双音符的右耳罩） */
    const PIXEL_FISH_PHONES = [
      '....................................',
      '............kkkkkkkkkk..............',
      '.........kkkwwwwwwwwwwkkk...........',
      '.......kkwwwbbbbbbbbbbwwwkk.........',
      '......kwwbbbbkkkkkkkkbbbbwwk........',
      '.....kwbbkk............kkbbwk.......',
      '....kwbkk................kkbwk......',
      '....kwbk..................kbwk......',
      '...kkbk....................kbkk.....',
      '..kwwbk....................kbwwk....',
      '.kwwbk....................kkwwwwwk..',
      '.kwcbk...................kwwcbbbbbk.',
      '.kwcbk...................kwcbbwwwbbk',
      '.kwcbk...................kwcbbwbwbbk',
      '.kwcbk...................kwcbwwbwwbk',
      '.kwcbk...................kwcbbwbbwbk',
      '..kcbk...................kwcbbbbbbbk',
      '..kck.....................kwccbbbbbk',
      '...k.......................kkwwccbbk',
      '............................kkkkkkkk',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
      '....................................',
    ];
    /* 主角像素分叉双叶尾鳍（10×16，锚在身体右侧 (34, 5)；靠柔性列错位出上 / 中 / 下三帧） */
    const PIXEL_FISH_TAIL = [
      '..kkk.....',
      '.khhbk....',
      '.kbbbhk...',
      '.kbbbbk...',
      '..kbbbk...',
      '..kbbbk...',
      '..kbbbkkk.',
      '..kbbbbbbk',
      '.kbbbbbbbk',
      '.kbbbbbbk.',
      '.kbbbbkk..',
      'kbbbbbkk..',
      'kbbbbkk...',
      'kbbkk.....',
      'kkk.......',
      '..........',
    ];
    const PIXEL_FISH_FLEX = [0, 0, 0, 1, 1, 1, 2, 2, 2, 2];
    /* 主角闭眼（15×4，锚在身体 (7, 11)） */
    const PIXEL_FISH_BLINK = [
      'bbbbbbbbbbbbbbb',
      'bbbbbbbbbbbbbbb',
      'bkkkbbbbbkkkkbb',
      'bbbbbbbbbbbbbbb',
    ];
    /* 主角耳机梁积雪（18×4，锚在 (8, 0)，三档厚度随降水强度与消融变化） */
    const PIXEL_FISH_SNOW = [
      [
        '..................',
        '....nnnnnnnnnn....',
        '..nnppppppppppnn..',
        '..................',
      ],
      [
        '.....nnnnnnnn.....',
        '..nnnnnnnnnnnnnn..',
        '.nnppppppppppppnn.',
        '..................',
      ],
      [
        '....nnnnnnnnnn....',
        '.nnnnnnnnnnnnnnnn.',
        'nnnppppppppppppnnn',
        '.pp............pp.',
      ],
    ];
    /* 跟班小鱼宝宝（10×7 身体 + 7×7 尾鳍，同样电光蓝背 + 冰白肚皮 + 亮眼） */
    const PIXEL_MATE_BODY = [
      '..kkkkkk..',
      '.kbbhbbbkk',
      'kbbwkkbbbk',
      'kbbkkkbbbk',
      'kbuuuuuubk',
      '.kbuuuubk.',
      '..kkkkkk..',
    ];
    const PIXEL_MATE_TAIL = [
      '..kk...',
      '.kbbk..',
      'kbbbbk.',
      'kbbbbbk',
      'kbbbbk.',
      '.kbbk..',
      '..kk...',
    ];
    const PIXEL_MATE_FLEX = [0, 0, 0, 1, 1, 2, 2];
    /* 气泡与音符点阵 */
    const PIXEL_BUBBLE_S = [
      '.bb.',
      'bwb.',
      'b..b',
      '.bb.',
    ];
    const PIXEL_BUBBLE_L = [
      '.bbb.',
      'bwbb.',
      'b...b',
      'b...b',
      '.bbb.',
    ];
    const PIXEL_BUBBLE_POP = [
      'w...w',
      '.....',
      '..b..',
      '.....',
      'w...w',
    ];
    const PIXEL_NOTE = [
      '..kkkk',
      '..kwwk',
      '..kw.k',
      '..kw..',
      'kkww..',
      'kwwk..',
      '.kk...',
    ];
    /* 新春红金福帽（11×5，稳稳戴在耳机顶梁正上方，一眼可见） */
    const PIXEL_FISH_LANTERN = [
      '....yyy....',
      '..yyrrryy..',
      '.yrrrggrry.',
      'yrrrrrrrrry',
      'yyyyyyyyyyy',
    ];

    /* 点阵 → 按色槽归组的横条 [x, y, 宽, …]：运行时按浅/暗调色板取色，不写死色值 */
    function pixelRuns(rows) {
      const layers = new Map();
      rows.forEach((row, y) => {
        for (let x = 0; x < row.length;) {
          const slot = row[x];
          if (!FISH_PALETTES.light[slot]) { x += 1; continue; }
          let end = x + 1;
          while (end < row.length && row[end] === slot) end += 1;
          if (!layers.has(slot)) layers.set(slot, []);
          layers.get(slot).push(x, y, end - x);
          x = end;
        }
      });
      return { w: rows[0].length, h: rows.length, layers: [...layers] };
    }
    function flexTail(rows, flex, k) {
      return rows.map((row, y) => row.replace(/./g, (_c, x) => {
        const from = y - k * flex[x];
        return from < 0 || from >= rows.length ? '.' : rows[from][x];
      }));
    }
    const bothWays = (rows) => ({ l: pixelRuns(rows), r: pixelRuns(rows.map((row) => row.split('').reverse().join(''))) });
    const PIXEL_SPRITES = (() => {
      const tail = (k) => bothWays(flexTail(PIXEL_FISH_TAIL, PIXEL_FISH_FLEX, k));
      const mateTail = (k) => bothWays(flexTail(PIXEL_MATE_TAIL, PIXEL_MATE_FLEX, k));
      return {
        body: bothWays(PIXEL_FISH_BODY),
        phones: bothWays(PIXEL_FISH_PHONES),
        blink: bothWays(PIXEL_FISH_BLINK),
        snow: PIXEL_FISH_SNOW.map((s) => bothWays(s)),
        tail: [tail(-1), tail(0), tail(1)],
        mate: bothWays(PIXEL_MATE_BODY),
        mateTail: [mateTail(-1), mateTail(1)],
        bubble: [pixelRuns(PIXEL_BUBBLE_S), pixelRuns(PIXEL_BUBBLE_L)],
        pop: pixelRuns(PIXEL_BUBBLE_POP),
        note: pixelRuns(PIXEL_NOTE),
        lantern: bothWays(PIXEL_FISH_LANTERN),
      };
    })();
    function paintSprite(ctx, spr, x, y, pal) {
      for (const [slot, runs] of spr.layers) {
        const color = pal[slot];
        if (!color) continue;
        ctx.fillStyle = color;
        for (let i = 0; i < runs.length; i += 3) ctx.fillRect(x + runs[i], y + runs[i + 1], runs[i + 2], 1);
      }
    }

    function pixelRng(seed) {
      let a = (seed >>> 0) || 1;
      return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    /* 统一画布尺寸映射：原画风与像素风共用完全相同的逻辑格数与物理显示尺寸。
     * - mode === 'dock'（角落陪伴）：固定 56×44 格、2 CSS px/格 → 112×88 CSS px（鱼身精确 88×54 CSS px）。
     * - mode === 'swim'（正在播放游动）：逻辑格 3.5–5 CSS px（随面板宽窄），按整数设备像素折算，铺满容器不露边。 */
    function pixelCanvasSize(cssW, cssH, dpr, mode) {
      const ratio = dpr || 1;
      if (mode === 'dock') {
        const scale = Math.max(1, Math.round(FISH_DOCK_SCALE * ratio));
        return { w: FISH_DOCK_BOX[0], h: FISH_DOCK_BOX[1], scale, cssW: FISH_DOCK_BOX[0] * FISH_DOCK_SCALE, cssH: FISH_DOCK_BOX[1] * FISH_DOCK_SCALE };
      }
      const cssUnit = Math.max(3.5, Math.min(5, (cssW || 0) / 240));
      const scale = Math.max(1, Math.round(cssUnit * ratio));
      const w = Math.max(1, Math.ceil(((cssW || 0) * ratio) / scale));
      const h = Math.max(1, Math.ceil(((cssH || 0) * ratio) / scale));
      return { w, h, scale, cssW: (w * scale) / ratio, cssH: (h * scale) / ratio };
    }

    const pixelMaxY = (h) => Math.max(6, h - PIXEL_FISH[1] - 8);
    function clampMate(scene, m) {
      const minX = m.dir < 0 ? 1 : 6;
      m.x = Math.max(minX, Math.min(Math.max(minX, scene.w - PIXEL_MATE[0] + minX - 2), m.x));
      m.y = Math.max(4, Math.min(Math.max(4, scene.h - PIXEL_MATE[1] - 4), m.y));
    }
    function separateMates(scene) {
      const order = scene.mates.slice().sort((p, q) => p.y - q.y);
      const minY = 4;
      const maxY = Math.max(minY, scene.h - PIXEL_MATE[1] - 4);
      const need = (p, q) => 6 * Math.max(0, Math.min(1, (20 - Math.abs(p.x - q.x)) / 8));
      for (let i = 0; i < order.length - 1; i++) {
        const p = order[i];
        const q = order[i + 1];
        const gap = need(p, q);
        if (q.y - p.y < gap) q.y = Math.min(maxY, p.y + gap);
      }
      for (let i = order.length - 2; i >= 0; i--) {
        const p = order[i];
        const q = order[i + 1];
        const gap = need(p, q);
        if (q.y - p.y < gap) p.y = Math.max(minY, q.y - gap);
      }
      for (const m of scene.mates) clampMate(scene, m);
    }
    const within = (v, cap) => Math.max(-cap, Math.min(cap, v));
    const heroRange = (dir, w) => (dir < 0 ? [1, Math.max(1, w - PIXEL_FISH[0] - 1)] : [9, Math.max(9, w - 37)]);

    /* 统一创建场景：mode = 'swim'（正在播放页带三条小鱼巡游）| 'dock'（右下角独立伴随）。 */
    function createPixelScene(w, h, seed, mode = 'swim') {
      const rnd = pixelRng(seed);
      const dock = mode === 'dock';
      const hero = dock
        ? { x: FISH_DOCK_ORIGIN[0], y: FISH_DOCK_ORIGIN[1], ty: FISH_DOCK_ORIGIN[1], v: 0, dir: -1, retarget: 999, wag: 0, ear: 0, poke: 0 }
        : { x: Math.min(Math.max(1, w * 0.22), Math.max(1, w - PIXEL_FISH[0] - 1)), y: Math.min(h * 0.55, pixelMaxY(h)), ty: 0, v: 0, dir: -1, retarget: 3 + rnd() * 2, wag: 0, ear: 0, poke: 0 };
      hero.ty = hero.y;
      const scene = {
        mode: dock ? 'dock' : 'swim',
        w, h, t: 0, rnd, hero, mates: [], bubbles: [], notes: [],
        nextBubble: dock ? 2.2 : 1.2,
        nextNote: dock ? 1.8 : 2.6,
        blink: 0, nextBlink: 2 + rnd() * 2,
      };
      if (!dock) {
        for (const [back, dy] of PIXEL_MATE_SLOTS) {
          const m = { x: hero.x + back, y: hero.y + dy, dir: -1, wag: rnd() * 6, back, dy, phase: rnd() * 6 };
          clampMate(scene, m);
          scene.mates.push(m);
        }
      }
      return scene;
    }

    /* 点击/轻戳小蓝鱼（原画风与像素风共享同一套欢快反应）：上跃 + 眨眼 + 吐出音符与泡泡 */
    function pokeFishScene(scene) {
      if (!scene || !scene.hero) return;
      const { hero, rnd } = scene;
      hero.poke = 0.72;
      scene.blink = 0.22;
      const left = hero.dir < 0;
      const mx = hero.x + (left ? 5 : 30);
      const ex = hero.x + (left ? 24 : 11);
      for (let i = 0; i < 2; i++) {
        if (scene.bubbles.length < 10) {
          scene.bubbles.push({ x: mx + (i ? 3 : 0), y: hero.y + 13 - i * 3, vy: 11 + rnd() * 4, wob: rnd() * 6.28, big: i, pop: 0 });
        }
        if (scene.notes.length < 6) {
          scene.notes.push({ x: ex + (i ? 5 : -2), y: hero.y + 7 - i * 3, vx: (i ? 2.5 : -2.2), vy: 8 + rnd() * 3, wob: rnd() * 6.28, life: 1.5, maxLife: 1.5 });
        }
      }
    }

    /* 推进 dt 秒：原画风与像素风完全共享此纯函数。 */
    function stepPixelScene(scene, dt, playing) {
      dt = Math.max(0, Math.min(dt || 0, 0.1));
      const { w, rnd, hero } = scene;
      const dock = scene.mode === 'dock';
      scene.t += dt;
      if (hero.poke > 0) hero.poke = Math.max(0, hero.poke - dt);
      const excited = hero.poke > 0 ? 1.8 : 1;
      hero.ear = playing ? Math.max(0, Math.sin(scene.t * 5.8)) : (hero.poke > 0 ? Math.sin((hero.poke / 0.72) * Math.PI) : 0);

      if (dock) {
        hero.v = 0;
        hero.wag += dt * (playing ? 6.8 : 2.4) * excited;
      } else {
        const maxY = pixelMaxY(scene.h);
        const want = playing ? PIXEL_SPEED * (0.75 + 0.35 * Math.sin(scene.t * 0.9)) : 0;
        hero.v += (want - hero.v) * Math.min(1, 2 * dt);
        let [minX, maxX] = heroRange(hero.dir, w);
        hero.x += hero.dir * hero.v * dt;
        if (hero.x < minX || hero.x > maxX) {
          if (w >= PIXEL_FISH[0] + 2) {
            hero.dir = -hero.dir;
            [minX, maxX] = heroRange(hero.dir, w);
            hero.x += hero.dir * 8;
          }
          hero.x = Math.max(minX, Math.min(maxX, hero.x));
        }
        hero.retarget -= dt;
        if (hero.retarget <= 0) { hero.retarget = 3 + rnd() * 3; hero.ty = 6 + rnd() * (maxY - 6); }
        hero.y += within((hero.ty - hero.y) * 0.6 * dt, 6 * dt);
        hero.wag += dt * (playing ? 7 : 2.4) * excited;
        for (const m of scene.mates) {
          const tx = hero.x - hero.dir * m.back;
          const ty = hero.y + m.dy + Math.sin(scene.t * 0.7 + m.phase) * 3;
          m.x += within((tx - m.x) * 1.1 * dt, 14 * dt);
          m.y += within((ty - m.y) * 1.1 * dt, 14 * dt);
          if (Math.abs(tx - m.x) > 1.5) m.dir = tx > m.x ? 1 : -1;
          clampMate(scene, m);
          m.wag += dt * (playing ? 9 : 3);
        }
        separateMates(scene);
      }

      if (scene.blink > 0) scene.blink = Math.max(0, scene.blink - dt);
      else if ((scene.nextBlink -= dt) <= 0) { scene.blink = 0.16; scene.nextBlink = 2.5 + rnd() * 4; }

      /* 气泡：播放游动或角落听歌时从嘴边冒出、向上升、到顶破掉 */
      const emitBubbles = dock ? playing : (playing && hero.v > 1.5);
      if (emitBubbles && (scene.nextBubble -= dt) <= 0 && scene.bubbles.length < (dock ? 4 : 10)) {
        scene.nextBubble = (dock ? 2.2 : 0.9) + rnd() * (dock ? 2.4 : 1.6);
        scene.bubbles.push({
          x: hero.x + (hero.dir < 0 ? 4 : 31),
          y: hero.y + 14,
          vy: (dock ? 7.5 : 10) + rnd() * 4,
          wob: rnd() * 6.28,
          big: rnd() < 0.35 ? 1 : 0,
          pop: 0,
        });
      }
      for (let i = scene.bubbles.length - 1; i >= 0; i--) {
        const b = scene.bubbles[i];
        if (b.pop > 0) { if ((b.pop -= dt) <= 0) scene.bubbles.splice(i, 1); continue; }
        b.y -= b.vy * dt;
        b.wob += dt * 3.5;
        if (b.y < 3) b.pop = 0.22;
      }

      /* 音乐音符：播放音乐时从耳机附近轻柔飘出、渐隐消散 */
      if (playing && (scene.nextNote -= dt) <= 0 && scene.notes.length < (dock ? 3 : 5)) {
        scene.nextNote = (dock ? 2.0 : 2.8) + rnd() * 2.4;
        scene.notes.push({
          x: hero.x + (hero.dir < 0 ? 25 : 10),
          y: hero.y + 6,
          vx: (rnd() - 0.5) * 3.2,
          vy: 6.5 + rnd() * 2.5,
          wob: rnd() * 6.28,
          life: 1.7,
          maxLife: 1.7,
        });
      }
      for (let i = scene.notes.length - 1; i >= 0; i--) {
        const n = scene.notes[i];
        n.life -= dt;
        if (n.life <= 0 || n.y < 1) { scene.notes.splice(i, 1); continue; }
        n.x += n.vx * dt;
        n.y -= n.vy * dt;
        n.wob += dt * 3.2;
      }
    }

    function heroMotionOffsets(scene) {
      const { hero } = scene;
      const dock = scene.mode === 'dock';
      const bobAmp = dock ? (hero.ear > 0 ? 1.15 : 0.8) : (0.5 + 0.7 * Math.min(1, hero.v / PIXEL_SPEED));
      const pokeLift = hero.poke > 0 ? Math.sin((hero.poke / 0.72) * Math.PI) * 3.6 : 0;
      const yOff = Math.sin(hero.wag * 0.5) * bobAmp - pokeLift;
      const earLift = hero.ear > 0.55 ? 0.65 : 0;
      return { yOff, earLift, pokeLift };
    }

    /* 规范化积雪参数 → 0..1 深度（0 表示无雪） */
    function resolveSnowLevel(snow) {
      if (!snow) return 0;
      if (typeof snow === 'number') return Math.max(0, Math.min(1, snow));
      const base = snowDepth(snow.power || 2);
      if (typeof snow.depth === 'number') return Math.max(0, Math.min(1, snow.depth));
      if (snow.melting) return Math.max(0.08, base * (1 - Math.max(0, Math.min(1, snow.meltProgress || 0)) * 0.9));
      return base;
    }

    /* ── 像素风渲染器（整像素 fillRect，零糊边） ── */
    function drawPixelScene(ctx, scene, opts) {
      const o = opts || {};
      const pal = o.pal || fishPalette(!!o.dark, scene.mode);
      const snowLevel = resolveSnowLevel(o.snow);
      const { hero } = scene;
      const left = hero.dir < 0;
      const way = left ? 'l' : 'r';
      ctx.clearRect(0, 0, scene.w, scene.h);

      for (const m of scene.mates) {
        const bx = Math.round(m.x);
        const by = Math.round(m.y + Math.sin(m.wag * 0.5) * 0.7);
        paintSprite(ctx, PIXEL_SPRITES.mateTail[Math.sin(m.wag) > 0 ? 0 : 1][m.dir < 0 ? 'l' : 'r'], bx + (m.dir < 0 ? 8 : -5), by, pal);
        paintSprite(ctx, PIXEL_SPRITES.mate[m.dir < 0 ? 'l' : 'r'], bx, by, pal);
      }
      for (const b of scene.bubbles) {
        const spr = b.pop > 0 ? PIXEL_SPRITES.pop : PIXEL_SPRITES.bubble[b.big];
        const bxB = Math.max(0, Math.min(scene.w - spr.w, Math.round(b.x + Math.sin(b.wob) - spr.w / 2)));
        const byB = Math.max(0, Math.min(scene.h - spr.h, Math.round(b.y - spr.h / 2)));
        paintSprite(ctx, spr, bxB, byB, pal);
      }
      for (const n of scene.notes) {
        const nx = Math.max(0, Math.min(scene.w - 6, Math.round(n.x + Math.sin(n.wob) * 1.2 - 3)));
        const ny = Math.max(0, Math.min(scene.h - 7, Math.round(n.y - 3)));
        paintSprite(ctx, PIXEL_SPRITES.note, nx, ny, pal);
      }

      const { yOff, earLift } = heroMotionOffsets(scene);
      const bx = Math.round(hero.x);
      const by = Math.max(1, Math.min(scene.h - PIXEL_FISH[1], Math.round(hero.y + yOff)));
      const earDy = earLift > 0.3 && by > 1 ? -1 : 0;
      const wag = Math.sin(hero.wag);
      paintSprite(ctx, PIXEL_SPRITES.tail[wag > 0.35 ? 0 : wag < -0.35 ? 2 : 1][way], bx + (left ? 34 : -8), by + 5, pal);
      paintSprite(ctx, PIXEL_SPRITES.body[way], bx, by, pal);
      if (scene.blink > 0) paintSprite(ctx, PIXEL_SPRITES.blink[way], bx + (left ? 7 : 14), by + 11, pal);
      paintSprite(ctx, PIXEL_SPRITES.phones[way], bx, by + earDy, pal);
      if (snowLevel > 0.05) {
        const idx = snowLevel >= 0.9 ? 2 : snowLevel >= 0.55 ? 1 : 0;
        const snowY = Math.max(0, by + earDy);
        paintSprite(ctx, PIXEL_SPRITES.snow[idx][way], bx + (left ? 8 : 10), snowY, pal);
      }
      if (o.festive) paintSprite(ctx, PIXEL_SPRITES.lantern[way], bx + (left ? 11 : 14), Math.max(0, by + earDy - 3), pal);
    }

    /* ── 原画风矢量渲染器（与像素风共享完全一致的 44×27 / 15×7 逻辑坐标、调色板与动态状态） ── */
    function drawClassicMate(ctx, m, pal) {
      const bx = m.x;
      const by = m.y + Math.sin(m.wag * 0.5) * 0.7;
      const tailAng = Math.sin(m.wag) * 0.26;
      ctx.save();
      if (m.dir > 0) {
        ctx.translate(bx + 10, by);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(bx, by);
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      /* 尾鳍 */
      ctx.save();
      ctx.translate(9.2, 3.6);
      ctx.rotate(tailAng);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(3.4, -3.2, 5.4, -2.6);
      ctx.quadraticCurveTo(4.0, 0, 5.4, 2.6);
      ctx.quadraticCurveTo(3.4, 3.2, 0, 0);
      ctx.closePath();
      ctx.fillStyle = pal.b;
      ctx.fill();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.restore();
      /* 身体 */
      ctx.beginPath();
      ctx.ellipse(5.1, 3.6, 4.7, 3.0, 0, 0, Math.PI * 2);
      ctx.fillStyle = pal.b;
      ctx.fill();
      /* 冰白小肚皮 */
      ctx.save();
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(5.2, 5.9, 4.3, 2.1, 0, 0, Math.PI * 2);
      ctx.fillStyle = pal.u;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.ellipse(5.1, 3.6, 4.7, 3.0, 0, 0, Math.PI * 2);
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      /* 眼睛 */
      ctx.beginPath();
      ctx.arc(3.3, 3.1, 1.05, 0, Math.PI * 2);
      ctx.fillStyle = pal.k;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(3.0, 2.8, 0.42, 0, Math.PI * 2);
      ctx.fillStyle = pal.w;
      ctx.fill();
      ctx.restore();
    }

    function drawClassicHero(ctx, scene, pal, snowLevel, festive) {
      const { hero } = scene;
      const { yOff, earLift, pokeLift } = heroMotionOffsets(scene);
      const left = hero.dir < 0;
      const bx = hero.x;
      const by = Math.max(0.5, Math.min(scene.h - PIXEL_FISH[1], hero.y + yOff));
      const tailAng = Math.sin(hero.wag) * 0.22;
      const tilt = pokeLift > 0.1 ? -0.08 * (pokeLift / 3.6) : Math.sin(hero.wag * 0.5) * 0.025;
      const earY = -earLift;

      ctx.save();
      if (!left) {
        ctx.translate(bx + 36, by);
        ctx.scale(-1, 1);
      } else {
        ctx.translate(bx, by);
      }
      ctx.translate(18, 15);
      ctx.rotate(tilt);
      ctx.translate(-18, -15);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      /* 1. 分叉双叶尾鳍（锚在身体右侧 (33.5, 16.5)，延伸到 x≈43.5） */
      ctx.save();
      ctx.translate(33.5, 16.5);
      ctx.rotate(tailAng);
      ctx.beginPath();
      ctx.moveTo(-1.2, 2.2);
      ctx.bezierCurveTo(2.4, 0.2, 3.8, -4.6, 2.6, -8.8);
      ctx.bezierCurveTo(2.0, -10.8, 5.2, -11.4, 6.8, -8.8);
      ctx.bezierCurveTo(7.9, -7.0, 6.8, -4.2, 6.6, -3.3);
      ctx.bezierCurveTo(8.8, -4.1, 10.6, -2.5, 9.8, -0.3);
      ctx.bezierCurveTo(9.0, 2.0, 6.0, 2.6, 3.4, 3.8);
      ctx.bezierCurveTo(1.8, 4.5, 0.2, 4.9, -1.4, 4.6);
      ctx.closePath();
      ctx.fillStyle = pal.b;
      ctx.fill();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      /* 尾叶高光 */
      ctx.beginPath();
      ctx.ellipse(4.5, -7.8, 1.3, 0.7, -0.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.h;
      ctx.fill();
      ctx.restore();

      /* 2. 左胸鳍（远侧） */
      ctx.beginPath();
      ctx.moveTo(6.2, 18.0);
      ctx.bezierCurveTo(2.8, 17.6, 0.6, 19.0, 1.1, 20.6);
      ctx.bezierCurveTo(1.7, 22.1, 4.8, 22.2, 7.6, 20.8);
      ctx.closePath();
      ctx.fillStyle = pal.s;
      ctx.fill();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      /* 3. 左耳罩（远侧）+ 顶部耳机头梁（随 earY 轻微律动） */
      ctx.save();
      ctx.translate(0, earY);
      /* 左耳罩 */
      ctx.beginPath();
      ctx.ellipse(4.6, 13.6, 2.6, 4.4, 0.16, 0, Math.PI * 2);
      ctx.fillStyle = pal.w;
      ctx.fill();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      /* 耳机头梁外廓（厚白蓝弓形） */
      ctx.beginPath();
      ctx.moveTo(4.2, 10.2);
      ctx.bezierCurveTo(5.6, 0.9, 25.8, 0.5, 28.4, 11.4);
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 4.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(4.4, 10.0);
      ctx.bezierCurveTo(5.8, 1.3, 25.6, 0.9, 28.2, 11.2);
      ctx.strokeStyle = pal.b;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(5.4, 8.6);
      ctx.bezierCurveTo(7.4, 1.6, 24.4, 1.3, 27.0, 9.6);
      ctx.strokeStyle = pal.w;
      ctx.lineWidth = 1.05;
      ctx.stroke();
      ctx.restore();

      /* 4. 主身体（圆润鲸鱼廓形，连向右侧尾柄） */
      const bodyPath = () => {
        ctx.beginPath();
        ctx.moveTo(5.2, 15.2);
        ctx.bezierCurveTo(5.0, 8.0, 12.2, 5.9, 19.6, 6.7);
        ctx.bezierCurveTo(26.0, 7.4, 29.8, 12.0, 32.8, 16.4);
        ctx.bezierCurveTo(34.6, 18.0, 35.4, 19.2, 33.8, 20.6);
        ctx.bezierCurveTo(30.4, 23.6, 25.2, 25.6, 17.6, 25.7);
        ctx.bezierCurveTo(10.0, 25.8, 5.4, 21.8, 5.2, 15.2);
        ctx.closePath();
      };
      bodyPath();
      ctx.fillStyle = pal.b;
      ctx.fill();

      /* 身体内部裁切：额头高光 + 弧形冰白肚皮 */
      ctx.save();
      bodyPath();
      ctx.clip();
      /* 额头浅蓝斜高光 */
      ctx.beginPath();
      ctx.ellipse(11.4, 9.3, 3.0, 1.15, -0.45, 0, Math.PI * 2);
      ctx.fillStyle = pal.h;
      ctx.fill();
      /* 冰白弧形肚皮（波浪上沿，贴向尾柄下缘） */
      ctx.beginPath();
      ctx.moveTo(4.2, 18.2);
      ctx.bezierCurveTo(7.6, 15.6, 12.6, 19.4, 17.2, 18.2);
      ctx.bezierCurveTo(21.6, 17.1, 26.8, 20.2, 34.4, 19.4);
      ctx.lineTo(35.0, 27.0);
      ctx.lineTo(4.0, 27.0);
      ctx.closePath();
      ctx.fillStyle = pal.u;
      ctx.fill();
      ctx.restore();

      /* 身体半透明质感描边 */
      bodyPath();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.95;
      ctx.stroke();

      /* 5. 右胸鳍（近侧，贴在肚皮右下方） */
      ctx.beginPath();
      ctx.moveTo(18.6, 19.6);
      ctx.bezierCurveTo(16.0, 19.0, 14.9, 21.8, 17.2, 24.4);
      ctx.bezierCurveTo(19.2, 26.3, 22.6, 25.6, 22.2, 23.0);
      ctx.bezierCurveTo(21.9, 21.0, 20.4, 20.0, 18.6, 19.6);
      ctx.closePath();
      ctx.fillStyle = pal.b;
      ctx.fill();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.9;
      ctx.stroke();

      /* 6. 眼睛（睁眼大圆眼 + 双高光 / 眨眼弯弯笑眼）与开心笑嘴 */
      if (scene.blink > 0) {
        ctx.strokeStyle = pal.k;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(9.4, 13.8, 1.8, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(17.2, 14.3, 2.0, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
      } else {
        /* 左眼 */
        ctx.beginPath();
        ctx.ellipse(9.4, 13.4, 1.55, 2.15, 0.08, 0, Math.PI * 2);
        ctx.fillStyle = pal.k;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(9.0, 12.6, 0.62, 0, Math.PI * 2);
        ctx.fillStyle = pal.w;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(9.9, 14.1, 0.28, 0, Math.PI * 2);
        ctx.fillStyle = pal.w;
        ctx.fill();
        /* 右眼 */
        ctx.beginPath();
        ctx.ellipse(17.2, 14.0, 1.85, 2.25, -0.05, 0, Math.PI * 2);
        ctx.fillStyle = pal.k;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(16.6, 13.1, 0.72, 0, Math.PI * 2);
        ctx.fillStyle = pal.w;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(17.8, 14.8, 0.3, 0, Math.PI * 2);
        ctx.fillStyle = pal.w;
        ctx.fill();
      }

      /* 微笑张嘴 + 小舌头 */
      ctx.beginPath();
      ctx.moveTo(10.8, 15.5);
      ctx.quadraticCurveTo(13.1, 15.8, 15.4, 15.8);
      ctx.bezierCurveTo(15.2, 18.8, 11.1, 18.8, 10.8, 15.5);
      ctx.closePath();
      ctx.fillStyle = pal.m;
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(13.1, 18.0, 1.7, 1.1, 0, 0, Math.PI * 2);
      ctx.fillStyle = pal.t;
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.75;
      ctx.stroke();

      /* 7. 右耳罩（近侧饱满大耳罩 + 白色双八分音符，随 earY 微律动） */
      ctx.save();
      ctx.translate(0, earY);
      /* 外圈白/灰蓝厚壳 */
      ctx.beginPath();
      ctx.ellipse(27.0, 14.9, 4.7, 5.2, -0.22, 0, Math.PI * 2);
      ctx.fillStyle = pal.c;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(26.4, 14.6, 4.1, 4.7, -0.22, 0, Math.PI * 2);
      ctx.fillStyle = pal.w;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(27.0, 14.9, 4.7, 5.2, -0.22, 0, Math.PI * 2);
      ctx.strokeStyle = pal.k;
      ctx.lineWidth = 0.95;
      ctx.stroke();
      /* 蓝色圆形盖板 */
      ctx.beginPath();
      ctx.ellipse(28.3, 15.0, 3.3, 3.8, -0.22, 0, Math.PI * 2);
      ctx.fillStyle = pal.b;
      ctx.fill();
      ctx.strokeStyle = pal.w;
      ctx.lineWidth = 0.65;
      ctx.stroke();
      /* 盖板内的白色双八分音符 */
      ctx.fillStyle = pal.w;
      ctx.strokeStyle = pal.w;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(27.5, 16.4);
      ctx.lineTo(27.5, 13.5);
      ctx.lineTo(29.9, 12.9);
      ctx.lineTo(29.9, 15.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(26.9, 16.5, 0.85, 0.62, -0.3, 0, Math.PI * 2);
      ctx.ellipse(29.3, 15.9, 0.85, 0.62, -0.3, 0, Math.PI * 2);
      ctx.fill();

      /* 8. 耳机梁积雪（随降雪强度缩放厚度，停雪后 90 秒平滑消融） */
      if (snowLevel > 0.05) {
        const sh = 0.4 + snowLevel * 1.9;
        ctx.beginPath();
        ctx.moveTo(8.2, 4.3);
        ctx.bezierCurveTo(10.8, 4.1 - sh * 1.35, 14.5, 2.2 - sh * 1.4, 17.8, 2.4 - sh * 1.35);
        ctx.bezierCurveTo(21.2, 2.5 - sh * 1.15, 23.8, 3.6 - sh * 0.7, 25.0, 5.2);
        ctx.bezierCurveTo(22.4, 4.3, 19.6, 3.9, 16.6, 3.7);
        ctx.bezierCurveTo(13.4, 3.5, 10.6, 4.0, 8.2, 4.3);
        ctx.closePath();
        ctx.fillStyle = pal.n;
        ctx.fill();
        ctx.strokeStyle = pal.p;
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
      ctx.restore();
      if (festive) {
        ctx.save();
        ctx.translate(0, earY);
        /* 新春红金福帽：稳稳戴在耳机顶梁正上方，一眼可见 */
        ctx.beginPath();
        ctx.moveTo(10.2, 3.6);
        ctx.bezierCurveTo(11.4, -2.6, 21.6, -2.6, 22.8, 3.6);
        ctx.closePath();
        ctx.fillStyle = pal.r;
        ctx.fill();
        ctx.strokeStyle = pal.y;
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(9.2, 2.5, 14.6, 2.1, 1.0);
        else ctx.rect(9.2, 2.5, 14.6, 2.1);
        ctx.fillStyle = pal.y;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(16.5, -1.3, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.g;
        ctx.fill();
        ctx.strokeStyle = pal.y;
        ctx.lineWidth = 0.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(16.5, 0.2); ctx.lineTo(18.0, 1.4); ctx.lineTo(16.5, 2.5); ctx.lineTo(15.0, 1.4);
        ctx.closePath();
        ctx.fillStyle = pal.g;
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    function drawClassicScene(ctx, scene, opts) {
      const o = opts || {};
      const pal = o.pal || fishPalette(!!o.dark, scene.mode);
      const snowLevel = resolveSnowLevel(o.snow);
      const sc = o.scale || 1;
      ctx.save();
      if (typeof ctx.setTransform === 'function') ctx.setTransform(sc, 0, 0, sc, 0, 0);
      else if (typeof ctx.scale === 'function') ctx.scale(sc, sc);
      ctx.clearRect(0, 0, scene.w, scene.h);

      /* 跟班小鱼 */
      for (const m of scene.mates) drawClassicMate(ctx, m, pal);

      /* 气泡 */
      for (const b of scene.bubbles) {
        const cx = b.x + Math.sin(b.wob);
        const cy = b.y;
        const r = b.big ? 2.1 : 1.5;
        if (b.pop > 0) {
          ctx.strokeStyle = pal.h;
          ctx.lineWidth = 0.7;
          for (let k = 0; k < 4; k++) {
            const a = (Math.PI / 4) + k * (Math.PI / 2);
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(a) * 1.1, cy + Math.sin(a) * 1.1);
            ctx.lineTo(cx + Math.cos(a) * 2.5, cy + Math.sin(a) * 2.5);
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = pal.u;
          ctx.globalAlpha = 0.35;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = pal.b;
          ctx.lineWidth = 0.75;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx - r * 0.32, cy - r * 0.32, r * 0.28, 0, Math.PI * 2);
          ctx.fillStyle = pal.w;
          ctx.fill();
        }
      }

      /* 漂浮小音符 */
      for (const n of scene.notes) {
        const nx = n.x + Math.sin(n.wob) * 1.2;
        const ny = n.y;
        const alpha = Math.max(0, Math.min(1, n.life / (n.maxLife || 1.7)));
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * 1.35);
        ctx.strokeStyle = pal.k;
        ctx.fillStyle = pal.b;
        ctx.lineWidth = 1.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(nx + 0.6, ny + 1.2);
        ctx.lineTo(nx + 0.6, ny - 2.4);
        ctx.lineTo(nx + 3.0, ny - 3.0);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(nx - 0.2, ny + 1.4, 1.25, 0.9, -0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      /* 主角小蓝鱼 */
      drawClassicHero(ctx, scene, pal, snowLevel, !!o.festive);
      ctx.restore();
    }

    /* 统一绘制分发：同一份 scene 状态，按 style 选原画矢量或像素点阵 */
    function drawFishScene(ctx, scene, opts) {
      const o = opts || {};
      if (o.style === 'classic') drawClassicScene(ctx, scene, o);
      else drawPixelScene(ctx, scene, o);
    }

    /* DOM 循环：支持 dock（角落陪伴）与 swim（正在播放页游动），支持 classic 与 pixel 双风格，
     * 监听 prefers-reduced-motion 与 body[data-ds-dark-theme] 变化，点击互动经 controller.poke() 触发。 */
    function startPixelMotion(canvas, playingRef, opts) {
      const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
      if (!ctx) return () => {};
      const cfg = opts || {};
      const mode = cfg.mode === 'dock' ? 'dock' : 'swim';
      const style = cfg.style === 'classic' ? 'classic' : 'pixel';
      const snowRef = cfg.snowRef || null;
      const festiveRef = cfg.festiveRef || null;
      const pokeRef = cfg.pokeRef || null;
      const box = canvas.parentElement;
      const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
      let scene = null;
      let fit = null;
      let alive = true;
      let queued = false;
      let last = -1;
      let meltStart = 0;

      const currentSnow = () => {
        const raw = snowRef && snowRef.current;
        if (!raw) { meltStart = 0; return null; }
        const cover = raw === true ? { power: 2, melting: false } : raw;
        if (!cover.melting) { meltStart = 0; return cover; }
        if (!meltStart) meltStart = Date.now();
        const meltProgress = Math.max(0, Math.min(1, (Date.now() - meltStart) / 90000));
        return { ...cover, meltProgress };
      };
      const draw = () => {
        if (!scene || !fit) return;
        drawFishScene(ctx, scene, {
          style,
          dark: isDarkTheme(),
          snow: currentSnow(),
          festive: !!(festiveRef && festiveRef.current),
          scale: style === 'classic' ? fit.scale : 1,
        });
      };
      const measure = () => {
        const rect = box && typeof box.getBoundingClientRect === 'function' ? box.getBoundingClientRect() : null;
        const next = pixelCanvasSize(rect ? rect.width : 0, rect ? rect.height : 0, (typeof window !== 'undefined' && window.devicePixelRatio) || 1, mode);
        if (scene && fit && scene.w === next.w && scene.h === next.h && fit.scale === next.scale) return;
        fit = next;
        canvas.width = style === 'classic' ? next.w * next.scale : next.w;
        canvas.height = style === 'classic' ? next.h * next.scale : next.h;
        canvas.style.width = next.cssW + 'px';
        canvas.style.height = next.cssH + 'px';
        scene = createPixelScene(next.w, next.h, 1, mode);
        draw();
      };
      if (pokeRef) {
        pokeRef.current = () => {
          if (!alive || !scene) return;
          pokeFishScene(scene);
          draw();
        };
      }
      const frame = (now) => {
        queued = false;
        if (!alive || !scene || reducedMotion()) return;
        if (last < 0) last = now;
        if (now - last >= PIXEL_FRAME_MS) {
          stepPixelScene(scene, (now - last) / 1000, !!(playingRef && playingRef.current));
          last = now;
          draw();
        }
        queued = true;
        requestAnimationFrame(frame);
      };
      const kick = () => { if (alive && !queued && !reducedMotion()) { last = -1; queued = true; requestAnimationFrame(frame); } };
      const onMotion = () => kick();
      const onVisibility = () => { if (!document.hidden) last = -1; };
      const themeObs = typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body
        ? new MutationObserver(() => { if (alive) draw(); })
        : null;
      if (themeObs) themeObs.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
      measure();
      kick();
      if (mq && typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotion);
      document.addEventListener('visibilitychange', onVisibility);
      const ro = mode === 'swim' && typeof ResizeObserver === 'function' && box ? new ResizeObserver(measure) : null;
      if (ro) ro.observe(box);
      else if (mode === 'swim' && typeof window !== 'undefined') window.addEventListener('resize', measure);
      return () => {
        alive = false;
        if (pokeRef) pokeRef.current = null;
        if (themeObs) themeObs.disconnect();
        if (ro) ro.disconnect();
        else if (mode === 'swim' && typeof window !== 'undefined') window.removeEventListener('resize', measure);
        if (mq && typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onMotion);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }

    const pixelScene = Object.freeze({
      id: nowMotionId,
      styleId: fishStyleId,
      resolvePrefs: resolveFishPrefs,
      palette: fishPalette,
      heroSize: PIXEL_FISH,
      mateSize: PIXEL_MATE,
      dockBox: FISH_DOCK_BOX,
      size: pixelCanvasSize,
      create: createPixelScene,
      step: stepPixelScene,
      poke: pokeFishScene,
      draw: drawFishScene,
      drawPixel: drawPixelScene,
      drawClassic: drawClassicScene,
      start: startPixelMotion,
      scenes: AMBIENCE_PRESETS,
      findScene: findAmbiencePreset,
      matchScene: matchAmbiencePreset,
      festiveSeason,
    });

    /* 正在播放页游动层（原画风与像素风共享同一引擎、尺寸与动效，铺在背景底纹之上、内容之下） */
    function NowMotionLayer({ style, playing, snow, festive }) {
      const canvasRef = useRef(null);
      const playingRef = useRef(playing);
      const snowRef = useRef(snow);
      const festiveRef = useRef(festive);
      playingRef.current = playing;
      snowRef.current = snow;
      festiveRef.current = festive;
      useEffect(() => startPixelMotion(canvasRef.current, playingRef, { mode: 'swim', style, snowRef, festiveRef }), [style]);
      const snowKey = snow ? ((snow.power || 2) + ':' + (snow.melting ? 1 : 0)) : '0';
      return h('div', {
        className: 'dshm-now-motion',
        'data-dshm-motion': style,
        'data-dshm-fish-snow': snow ? (snow.melting ? 'melting' : String(snow.power || 2)) : undefined,
        'data-dshm-fish-festive': festive ? 'on' : undefined,
        'data-snow-key': snowKey,
        'aria-hidden': true,
      }, h('canvas', { ref: canvasRef }));
    }

    /* 独立小蓝鱼·角落陪伴层（全页面右下角可常驻；原画风与像素风严格同尺寸 88×54px 鱼身、同动画、同雪帽、同新春小灯笼、同点击互动） */
    function FishDockLayer({ style, playing, snow, festive, noBar, t }) {
      const canvasRef = useRef(null);
      const playingRef = useRef(playing);
      const snowRef = useRef(snow);
      const festiveRef = useRef(festive);
      const pokeRef = useRef(null);
      playingRef.current = playing;
      snowRef.current = snow;
      festiveRef.current = festive;
      useEffect(() => startPixelMotion(canvasRef.current, playingRef, { mode: 'dock', style, snowRef, festiveRef, pokeRef }), [style]);
      return h('div', {
        className: 'dshm-fish-dock',
        'data-dshm-fish-style': style,
        'data-dshm-no-bar': noBar ? 'true' : undefined,
        'data-dshm-fish-snow': snow ? (snow.melting ? 'melting' : String(snow.power || 2)) : undefined,
        'data-dshm-fish-festive': festive ? 'on' : undefined,
      },
        h('canvas', { ref: canvasRef, 'aria-hidden': true }),
        h('button', {
          type: 'button',
          className: 'dshm-fish-dock-hit',
          'aria-label': t ? t('fishPokeAria') : 'Blue fish',
          title: t ? t('fishPokeAria') : undefined,
          onClick: () => { if (pokeRef.current) pokeRef.current(); },
        }));
    }

    /* 积雪落在页签右边剩下的空位。厚度跟着降水强弱；停雪后保留 90 秒慢慢消融。 */
    function snowDepth(power) { return power === 1 ? .6 : power === 3 ? 1 : .82; }
    function SnowDrift({ power = 2, melting = false } = {}) {
      return h('span', { className: cx('dshm-snow-seat', melting && 'dshm-snow-melting'), style: { '--snow-depth': snowDepth(power) }, 'aria-hidden': true },
        h('svg', { viewBox: '0 0 260 14', preserveAspectRatio: 'none', focusable: 'false' },
          h('path', { fill: 'currentColor', d: 'M0 14Q14 9 24 12Q36 10 43 14ZM54 14Q70 9 85 11C100 11 104 3 120 7Q131 10 140 8C156 8 158 1 175 3S192 8 205 7Q217 5 230 10Q248 9 260 14Z' }),
          h('path', { fill: '#fff', opacity: .74, d: 'M59 13Q75 10 85 11C100 11 104 3 120 7Q131 10 140 8C156 8 158 1 175 3S192 8 205 7Q217 5 230 10Q248 9 260 14C227 13 220 9 202 11S174 3 156 9S118 8 99 12Z' })));
    }

    const WEATHER_SCENES = ['sun', 'moon', 'cloud', 'overcast', 'mist', 'rain', 'storm', 'snow', 'dawn', 'dusk'];
    const WEATHER_PHASES = ['day', 'night', 'dawn', 'dusk'];
    const WEATHER_CLOUD = 'M18 44C6 44 1 36 7 29C2 17 17 10 28 17C34 3 57 3 63 18C77 12 91 21 89 32C101 33 104 44 94 44Z';
    const WEATHER_LANES = [3, 92, 13, 98, 7, 84, 21, 95, 1, 75, 17, 89, 10, 81, 5, 97, 25, 87, 15, 93, 8, 78, 19, 99];
    const WEATHER_STARS = [[7,14,3],[22,8,4],[35,22,5],[49,12,3],[63,30,6],[77,18,4],[90,8,3],[86,38,5],[12,34,6],[44,44,4],[70,48,5],[28,52,4],[57,8,3],[94,28,4],[16,62,5],[82,62,3]];

    /* 第二阶段 · 音乐感知：只用本地已有的两个信号——封面强调色（冷暖 / 鲜艳度）与这首歌的响度读数（力度）。
       只在出声时生效，暂停或没有曲目就回到中性；变化都封顶，天气自己的样子不被盖掉，也不动粒子时长（改了会跳位）。 */
    function weatherMood(color, db, playing) {
      if (!playing) return null;
      const m = /^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)$/.exec(color || '');
      const sat = m ? Math.min(1, +m[2] / 100) : 0, lig = m ? +m[3] / 100 : .5, hue = m ? +m[1] : 0;
      const rad = Math.PI / 180;
      const warm = sat * (1 - Math.abs(lig - .5) * 2) * (Math.cos((hue - 30) * rad) - Math.cos((hue - 210) * rad)) / 2;
      const energy = Number.isFinite(db) ? Math.max(-1, Math.min(1, (db + 14) / 7)) : 0;
      const strength = Math.abs(warm);
      if (strength < .12 && !energy) return null;
      return {
        name: strength < .12 ? 'none' : warm > 0 ? 'warm' : 'cool',
        tint: m ? 'hsl(' + hue + ' ' + Math.min(100, Math.round(sat * 100 + 20)) + '% 60%)' : '',
        mix: Math.round(strength * 22) + '%',
        size: (1 + energy * .15).toFixed(3),
        alpha: (1 - Math.max(0, -energy) * .15).toFixed(3),
        glow: Math.min(.16, strength * .14 * (1 + Math.max(0, energy) * .5)).toFixed(3),
      };
    }

    function WeatherLayer({ scene, phase = 'day', wind = 0, power = 2, still = false, mood = null }) {
      const p = [1, 2, 3].includes(power) ? power : 2;
      const w = Math.max(-1, Math.min(1, Number(wind) || 0));
      const wet = scene === 'snow' || scene === 'rain' || scene === 'storm';
      const count = scene === 'snow' ? [9, 15, 22][p - 1] : scene === 'storm' ? WEATHER_LANES.length : [12, 18, 24][p - 1];
      const lanes = wet && !still ? WEATHER_LANES.slice(0, count) : [];
      const extras = [];
      if (scene === 'sun') extras.push(h('div', { key: 'rays', className: 'dshm-sun-rays' }));
      else if (scene === 'moon') {
        extras.push(h('svg', { key: 'moon', className: 'dshm-weather-moon', viewBox: '0 0 32 32', focusable: 'false' },
          h('path', { d: 'M21 4A14 14 0 1 0 31 25A11 11 0 0 1 21 4Z' })));
        WEATHER_STARS.forEach(([x, y, s], i) => extras.push(h('b', { key: 's' + i, className: 'dshm-star', style: { left: x + '%', top: y + '%', animationDelay: -s + 's', animationDuration: (3 + i % 4) + 's' } })));
      } else if (scene === 'cloud' || scene === 'overcast') {
        for (const k of scene === 'cloud' ? ['a', 'b', 'c'] : ['a', 'b']) extras.push(h('svg', { key: k, className: 'dshm-cloud dshm-cloud-' + k, viewBox: '0 0 104 48', focusable: 'false' }, h('path', { d: WEATHER_CLOUD, fill: 'currentColor' })));
      } else if (scene === 'mist') {
        for (const k of ['a', 'b', 'c']) extras.push(h('div', { key: k, className: 'dshm-mist dshm-mist-' + k }));
      } else if (scene === 'storm') {
        extras.push(h('div', { key: 'deck', className: 'dshm-weather-deck' }));
        extras.push(h('svg', { key: 'bolt', className: 'dshm-storm-bolt', viewBox: '0 0 26 44', focusable: 'false' }, h('path', { d: 'M15 0L2 24h8L6 44l17-26h-9L21 0Z' })));
      } else if (scene === 'dawn' || scene === 'dusk') extras.push(h('div', { key: 'low', className: 'dshm-sun-low' }));
      return h('div', { className: cx('dshm-weather', still && 'dshm-weather-still'), 'data-weather': scene, 'data-phase': phase, 'data-power': p, 'data-mood': mood ? mood.name : 'none',
        style: { '--wind': String(w), ...(mood ? { '--mood-tint': mood.tint, '--mood-mix': mood.mix, '--mood-size': mood.size, '--mood-alpha': mood.alpha, '--mood-glow': mood.glow } : {}) }, 'aria-hidden': true },
        extras,
        h('div', { className: 'dshm-weather-fall' }, lanes.map((x, i) => {
          const seconds = (wet && scene !== 'snow' ? 2.6 + (i * 7 % 9) / 4 : 16 + (i * 7 % 13)) * (1 - Math.abs(w) * (scene === 'snow' ? .12 : .08));
          const crystal = scene === 'snow' && i % 5 === 1;
          return h('span', { key: i, style: {
            left: x + '%', animationDuration: seconds.toFixed(2) + 's', animationDelay: (-seconds * ((17 * i + 5) % 23) / 23).toFixed(2) + 's',
            '--wind-x': (w * (scene === 'snow' ? 22 + i % 4 * 8 : 84 + i % 4 * 16)).toFixed(1) + 'px',
            '--sway': (i % 2 ? -1 : 1) * (9 + i % 10) + 'px', '--dot': 'calc(' + (2 + i % 3) + 'px*var(--mood-size,1))',
          } }, crystal
            ? h('svg', { width: 12, height: 12, viewBox: '-6 -6 12 12', focusable: 'false', fill: 'none', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round' },
                [0, 60, 120].map((angle) => h('path', { key: angle, transform: 'rotate(' + angle + ')', d: 'M0 -5V5M-1.4 -4L0 -2.7 1.4 -4M-1.4 4L0 2.7 1.4 4' })))
            : h('i'));
        })));
    }

    /* 天气只在面板挂载时更新。偏好只记选中的城市，搜索词、天气和预览都不落盘。 */
    function weatherCity(value) {
      if (!value || typeof value.label !== 'string' || !value.label.trim()
        || !Number.isFinite(value.lat) || Math.abs(value.lat) > 90
        || !Number.isFinite(value.lon) || Math.abs(value.lon) > 180) return null;
      return { label: value.label.slice(0, 250), lat: value.lat, lon: value.lon };
    }

    function usePanelWeather(ui, useUi, api) {
      const city = useUi((s) => s.weatherCity);
      const current = useUi((s) => s.weatherNow);
      const until = useUi((s) => s.snowUntil);
      const storedCover = useUi((s) => s.weatherCover);
      useEffect(() => {
        if (!until) return;
        const timer = setTimeout(() => ui.set({ snowUntil: 0 }), Math.max(0, until - Date.now()));
        return () => clearTimeout(timer);
      }, [ui, until]);
      useEffect(() => {
        if (!city || !api) return;
        let timer, busy = false, alive = true;
        const active = () => alive && ui.getSnapshot().weatherCity === city;
        const refresh = async () => {
          clearTimeout(timer);
          if (!active() || busy || document.hidden) return;
          const cached = ui.getSnapshot().weatherNow;
          if (cached && cached.until > Date.now()) {
            timer = setTimeout(refresh, cached.until - Date.now());
            return;
          }
          busy = true;
          let weatherNow;
          try {
            const data = await api.current(city);
            if (!data || !WEATHER_SCENES.includes(data.scene)) throw new Error();
            const now = Date.now();
            weatherNow = {
              scene: data.scene,
              phase: WEATHER_PHASES.includes(data.phase) ? data.phase : data.scene === 'moon' ? 'night' : 'day',
              wind: Math.max(-1, Math.min(1, Number(data.wind) || 0)),
              power: [1, 2, 3].includes(Number(data.power)) ? Number(data.power) : 2,
              until: Math.min(now + 900000, Math.max(now + 1000, Number(data.until) || now + 900000)),
            };
          } catch {
            weatherNow = { scene: null, until: Date.now() + 300000 };
          }
          busy = false;
          if (!active()) return;
          ui.set({ weatherNow });
          if (!document.hidden) timer = setTimeout(refresh, weatherNow.until - Date.now());
        };
        document.addEventListener('visibilitychange', refresh);
        refresh();
        return () => {
          alive = false;
          clearTimeout(timer);
          document.removeEventListener('visibilitychange', refresh);
        };
      }, [city, api, ui]);
      const preview = until > Date.now();
      const live = city && current && WEATHER_SCENES.includes(current.scene) ? current : null;
      const visual = preview ? { scene: 'snow', phase: 'day', wind: -.25, power: 2 } : live;
      const scene = visual ? visual.scene : null;
      const power = visual ? visual.power : 2;
      const cover = !scene ? null : scene === 'snow' ? { power, melting: false } : storedCover || null;
      useEffect(() => {
        if (!scene) {
          if (ui.getSnapshot().weatherCover) ui.set({ weatherCover: null });
          return;
        }
        if (scene === 'snow') {
          if (!storedCover || storedCover.melting || storedCover.power !== power) ui.set({ weatherCover: { power, melting: false } });
          return;
        }
        if (storedCover && !storedCover.melting) ui.set({ weatherCover: { ...storedCover, melting: true } });
      }, [scene, power, storedCover, ui]);
      useEffect(() => {
        if (scene === 'snow' || !storedCover?.melting) return undefined;
        const timer = setTimeout(() => {
          if (ui.getSnapshot().weatherCover?.melting) ui.set({ weatherCover: null });
        }, 90000);
        return () => clearTimeout(timer);
      }, [scene, storedCover?.melting, ui]);
      return {
        city, current, api, preview, scene,
        phase: visual ? visual.phase : 'day', wind: visual ? visual.wind : 0, power, cover,
        togglePreview: () => ui.set(preview ? { snowUntil: 0, weatherCover: null } : { snowUntil: Date.now() + 30000 }),
        choose: (value) => {
          const next = weatherCity(value);
          ui.set({ weatherCity: next, weatherNow: null, snowUntil: 0, weatherCover: null });
          writePrefs({ weatherCity: next });
        },
      };
    }
