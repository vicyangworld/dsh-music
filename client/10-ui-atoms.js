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
    /* 纯函数：RGBA 像素 → 三锚点光学调色板 { primary, secondary, deep } 或 null；accentFromPixels 直接复用主光色 */
    function paletteFromPixels(rgba) {
      const count = Math.floor(((rgba && rgba.length) || 0) / 4);
      if (!(count >= 1)) return null;
      const weight = new Array(ACCENT_BUCKETS).fill(0);
      const satSum = new Array(ACCENT_BUCKETS).fill(0);
      const ligSum = new Array(ACCENT_BUCKETS).fill(0);
      const tally = new Array(ACCENT_BUCKETS).fill(0);
      const cosSum = new Array(ACCENT_BUCKETS).fill(0);
      const sinSum = new Array(ACCENT_BUCKETS).fill(0);
      let used = 0, satMax = 0;
      for (let p = 0; p < count; p++) {
        const o = p * 4;
        if (rgba[o + 3] < 128) continue;
        const [hue, sat, lig] = rgbToHsl(rgba[o], rgba[o + 1], rgba[o + 2]);
        if (lig < 0.06 || lig > 0.96) continue;
        const b = Math.min(ACCENT_BUCKETS - 1, Math.floor(hue / (360 / ACCENT_BUCKETS)));
        weight[b] += 0.2 + sat * (1 - Math.abs(lig - 0.5));
        satSum[b] += sat; ligSum[b] += lig; tally[b] += 1;
        const rad = (hue * Math.PI) / 180;
        cosSum[b] += Math.cos(rad); sinSum[b] += Math.sin(rad);
        used += 1;
        if (sat > satMax) satMax = sat;
      }
      if (!used || satMax < 0.18) return null;
      const hueOf = (b) => Math.round(Math.atan2(sinSum[b], cosSum[b]) * (180 / Math.PI) + 360) % 360;
      const dist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
      let best = 0;
      for (let b = 1; b < ACCENT_BUCKETS; b++) if (weight[b] > weight[best]) best = b;
      const h1 = hueOf(best);
      const s1 = Math.max(0.35, Math.min(0.8, (satSum[best] / tally[best]) * 1.15));
      const l1 = Math.max(0.42, Math.min(0.62, ligSum[best] / tally[best]));
      let second = -1, best2 = 0;
      for (let b = 0; b < ACCENT_BUCKETS; b++) {
        if (!tally[b] || b === best) continue;
        if (dist(hueOf(b), h1) >= 36 && weight[b] > best2) { best2 = weight[b]; second = b; }
      }
      const h2 = second >= 0 ? hueOf(second) : (h1 + 34) % 360;
      const s2 = second >= 0 ? Math.max(0.34, Math.min(0.76, (satSum[second] / tally[second]) * 1.08)) : Math.max(0.32, s1 * 0.86);
      const l2 = second >= 0 ? Math.max(0.4, Math.min(0.6, ligSum[second] / tally[second])) : Math.max(0.36, l1 - 0.06);
      const h3 = (h1 + 335) % 360;
      return {
        primary: 'hsl(' + h1 + ' ' + Math.round(s1 * 100) + '% ' + Math.round(l1 * 100) + '%)',
        secondary: 'hsl(' + h2 + ' ' + Math.round(s2 * 100) + '% ' + Math.round(l2 * 100) + '%)',
        deep: 'hsl(' + h3 + ' ' + Math.round(Math.min(0.54, s1 * 0.72) * 100) + '% 18%)',
      };
    }
    function accentFromPixels(rgba) {
      const p = paletteFromPixels(rgba);
      return p ? p.primary : null;
    }
    function trimScaleFromPixels(pixels) {
      if (!pixels || pixels.length < ACCENT_SIDE * ACCENT_SIDE * 4) return 1;
      const S = ACCENT_SIDE;
      const at = (x, y) => (y * S + x) * 4;
      let cSum = 0, cCnt = 0;
      for (let y = 4; y < S - 4; y++) for (let x = 4; x < S - 4; x++) {
        const o = at(x, y); if (pixels[o + 3] < 200) continue;
        cSum += pixels[o] * 0.299 + pixels[o + 1] * 0.587 + pixels[o + 2] * 0.114; cCnt++;
      }
      if (!cCnt) return 1;
      const cLum = cSum / cCnt;
      const match = (v, idx, w) => {
        let hit = 0;
        for (let t = 0; t < S; t++) {
          const o = v ? at(idx, t) : at(t, idx), r = pixels[o], g = pixels[o + 1], b = pixels[o + 2];
          if (pixels[o + 3] >= 200 && (w ? r >= 230 && g >= 230 && b >= 230 : r <= 14 && g <= 14 && b <= 14)) hit++;
        }
        return hit / S >= 0.85;
      };
      let best = 0;
      for (const w of [true, false]) {
        if ((w && cLum > 215) || (!w && cLum < 40)) continue;
        for (const v of [true, false]) {
          let k = 0;
          for (let i = 0; i < 3; i++) { if (match(v, i, w) && match(v, S - 1 - i, w)) k = i + 1; else break; }
          if (k > best) best = k;
        }
      }
      return best ? Math.min(1.42, Number(((S / (S - 2 * best)) * 1.03).toFixed(3))) : 1;
    }
    function createCoverAccent() {
      const cache = new Map(); /* url → Promise<string|null>；null（灰图 / 读不出来）也记着，不反复试 */
      const done = new Map(); /* url → 已经算出来的 string|null：同步可取，换回听过的歌不用再等一帧 */
      const pals = new Map(); /* url → { primary, secondary, deep } | null */
      const trims = new Map(); /* url → 安全裁切倍率（1 = 无留边） */
      let sampler = null;
      const trim = () => {
        while (done.size > ACCENT_CACHE_MAX) {
          const k = done.keys().next().value;
          done.delete(k); pals.delete(k); trims.delete(k);
        }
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
        const job = sample(key).then((pixels) => {
          trims.set(key, trimScaleFromPixels(pixels));
          pals.set(key, paletteFromPixels(pixels));
          return accentFromPixels(pixels);
        }).catch(() => { pals.set(key, null); return null; })
          .then((color) => { done.set(key, color || null); cache.delete(key); trim(); return color || null; });
        cache.set(key, job);
        if (cache.size > ACCENT_CACHE_MAX) cache.delete(cache.keys().next().value);
        return job;
      }
      const peek = (url) => done.get(String(url || '')); /* 没算过 → undefined；算过 → string | null */
      const peekPalette = (url) => pals.get(String(url || '')) || null;
      const trimOf = (url) => trims.get(String(url || '')) || 1;
      return Object.freeze({ pick, peek, peekPalette, trim: trimOf, quantize: accentFromPixels, paletteFromPixels, setSampler: (fn) => { sampler = typeof fn === 'function' ? fn : null; } });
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

    function Cover({ track, size, className, trim }) {
      const [failed, setFailed] = useState(false);
      const id = track && track.id;
      useEffect(() => { setFailed(false); }, [id]);
      const url = track && track.coverUrl && !failed ? resolveUrl(track.coverUrl) : null;
      // With `size`, dimensions are inline; without it, a CSS class owns them
      // (the now-playing hero shrinks through a container query).
      const style = size
        ? (trim > 1 ? { width: size, height: size, '--dshm-cover-scale': String(trim) } : { width: size, height: size })
        : (trim > 1 ? { '--dshm-cover-scale': String(trim) } : undefined);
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

