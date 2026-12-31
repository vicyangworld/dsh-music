#!/usr/bin/env node
/**
 * 离线真实浏览器视觉回归矩阵（零外部网络、零 npm 依赖）。
 *
 * 用本机 Chrome headless + 本地 HTTP mock 服务把真实的 `bundle/client/index.js`
 * 挂到真实 DOM + React 18 环境里，逐场景切主题（亮/暗）、背景、天气、独立小蓝鱼
 * （原画风 / 像素风 · 角落陪伴 / 正在播放游动 · 积雪）、页面与窄屏尺寸，
 * 校验零控制台报错 / 零裂图 / 零横向溢出，并输出 PNG 到 `visual-check/matrix/`。
 *
 * 用法：node scripts/visual-matrix.mjs
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')
const outDir = join(repo, 'visual-check', 'matrix')

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean)
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  throw new Error('未找到本机 Chrome / Chromium / Edge，可通过 CHROME_PATH 指定')
}

function resolveReactScripts() {
  const umdReact = join(repo, 'scripts/.smoke/vendor/react.production.min.js')
  const umdDom = join(repo, 'scripts/.smoke/vendor/react-dom.production.min.js')
  if (existsSync(umdReact) && existsSync(umdDom)) {
    return ['/vendor/react.js', '/vendor/react-dom.js']
  }
  throw new Error('未找到 React UMD（期望 scripts/.smoke/vendor/react*.production.min.js）')
}

function buildSilentWav(seconds = 10, sampleRate = 8000) {
  const numSamples = seconds * sampleRate
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

function makeCoverSvg(bg1, bg2, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg1}"/><stop offset="100%" stop-color="${bg2}"/></linearGradient></defs>
  <rect width="320" height="320" rx="24" fill="url(#g)"/>
  <circle cx="235" cy="95" r="78" fill="rgba(255,255,255,0.16)"/>
  <circle cx="95" cy="240" r="95" fill="rgba(0,0,0,0.12)"/>
  <text x="28" y="284" fill="#ffffff" font-family="-apple-system,PingFang SC,sans-serif" font-size="36" font-weight="700" opacity="0.92">${label}</text>
</svg>`
}

const COVERS = {
  t1: makeCoverSvg('#e86a4a', '#9c2d41', '晴天'),
  t2: makeCoverSvg('#2563eb', '#1e3a8a', '夜曲'),
  t3: makeCoverSvg('#0d9488', '#134e4a', '微风'),
  t4: makeCoverSvg('#d97706', '#78350f', '落日'),
  a1: makeCoverSvg('#4f46e5', '#312e81', '林海'),
}

const WAV_BYTES = buildSilentWav(12, 8000)

function createFixtureData() {
  const now = Date.now()
  const day = 86400000
  const tracks = [
    { id: 't1', title: '晴天', artist: '周杰伦', album: '叶惠美', duration: 269, format: 'm4a', source: 'dsh-music', audioUrl: '/dsh-music/audio/t1', coverUrl: '/dsh-music/cover/t1' },
    { id: 't2', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', duration: 226, format: 'flac', source: 'dsh-music', audioUrl: '/dsh-music/audio/t2', coverUrl: '/dsh-music/cover/t2' },
    { id: 't3', title: '夏夜晚风', artist: '伍佰', album: '爱情的尽头', duration: 254, format: 'm4a', source: 'spotify-liked', audioUrl: '/dsh-music/audio/t3', coverUrl: '/dsh-music/cover/t3' },
    { id: 't4', title: '山海', artist: '草东没有派对', album: '丑奴儿', duration: 251, format: 'mp3', source: 'dsh-music', audioUrl: '/dsh-music/audio/t4', coverUrl: '/dsh-music/cover/t4' },
  ]
  const daily = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(now - (29 - i) * day)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    return { date: key, plays: (i % 5) + 2, seconds: ((i % 5) + 2) * 240 }
  })
  const likesItems = [
    { key: '周杰伦::晴天', title: '晴天', artist: '周杰伦', album: '叶惠美', durationMs: 269000, inLibrary: true, trackId: 't1', audioUrl: '/dsh-music/audio/t1', coverUrl: '/dsh-music/cover/t1', sources: { netease: { id: '186016' } } },
    { key: '周杰伦::夜曲', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', durationMs: 226000, inLibrary: true, trackId: 't2', audioUrl: '/dsh-music/audio/t2', coverUrl: '/dsh-music/cover/t2', sources: { qq: { id: '001' } } },
    { key: '孙燕姿::遇见', title: '遇见', artist: '孙燕姿', album: 'The Moment', durationMs: 210000, inLibrary: false, trackId: null, coverUrl: '/dsh-music/cover/t3', sources: { netease: { id: '287035' } } },
  ]
  const recoToday = [
    { artist: '陈绮贞', title: '旅行的意义', album: '华丽的冒险', category: 'similar', reason: '因为你常听民谣与华语流行', coverUrl: '/dsh-music/cover/t3', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/1', verifiedAt: now } },
    { artist: 'Norah Jones', title: 'Come Away With Me', album: 'Come Away With Me', category: 'explore', axis: 'genre', tag: 'jazz', reason: '换换口味 · 深夜爵士', coverUrl: '/dsh-music/cover/t4', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/2', verifiedAt: now } },
    /* 与真实批次同形：核实替补进意外之喜位后 axis=wildcard，理由仍是原轴的「探索·语言」。旧夹具用 axis:'surprise'，修完识别后既不遮面、顶栏也没有盲盒。 */
    { artist: '宇多田光', title: 'First Love', album: 'First Love', category: 'explore', axis: 'wildcard', languageHint: '日语', reason: '探索·语言：试试日语——宇多田光《First Love》，换换口味', coverUrl: '/dsh-music/cover/t2', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/3', verifiedAt: now } },
  ]
  const historyEvents = [
    { playId: 'p1', trackId: 't1', title: '晴天', artist: '周杰伦', album: '叶惠美', durationSeconds: 269, completion: 0.98, skipped: false, startedAt: now - 3600 * 1000, timestamp: now - 3331 * 1000, coverUrl: '/dsh-music/cover/t1' },
    { playId: 'p2', trackId: 't2', title: '夜曲', artist: '周杰伦', album: '十一月的萧邦', durationSeconds: 226, completion: 0.62, skipped: false, startedAt: now - 7200 * 1000, timestamp: now - 7060 * 1000, coverUrl: '/dsh-music/cover/t2' },
    { playId: 'p3', trackId: 't4', title: '山海', artist: '草东没有派对', album: '丑奴儿', durationSeconds: 251, completion: 0.14, skipped: true, startedAt: now - 10800 * 1000, timestamp: now - 10765 * 1000, coverUrl: '/dsh-music/cover/t4' },
  ]
  const reportYear = {
    meta: { range: 'ytd', kind: 'year', year: 2026, from: '2026-01-01', to: '2026-12-25', firstTs: now - 320 * day, since: '2026-02-08', plays: 1774, artists: 19, songs: 48, days: 359, activeDays: 142, scope: 'all', generatedAt: now },
    thin: false,
    cards: [
      { kind: 'cover', year: 2026, plays: 1774, since: '2026-02-08', from: '2026-01-01', to: '2026-12-25', covers: ['t1', 't2', 't3', 't4'] },
      { kind: 'hours', seconds: 338400, hours: 94, daysEquiv: 3.9 },
      { kind: 'bookends', first: { title: '晴天', artist: '周杰伦', startedAt: now - 320 * day, trackId: 't1' }, last: { title: '夜曲', artist: '周杰伦', startedAt: now - 3600000, trackId: 't2' } },
      { kind: 'artist', answer: '周杰伦', plays: 312, pct: 18, candidates: ['陈绮贞', '周杰伦', '草东没有派对', '伍佰'] },
      { kind: 'song', same: false, byPlays: { title: '晴天', artist: '周杰伦', plays: 68, trackId: 't1' }, byTime: { title: '夜曲', artist: '周杰伦', seconds: 16800, trackId: 't2' } },
      { kind: 'rhythm', peakHour: 22, nightPct: 38, grid: Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => (h >= 20 || h <= 1 ? 4 : 1))) },
      { kind: 'dayslice', date: '2026-10-18', plays: 12, slots: Array.from({ length: 24 }, (_, h) => (h === 21 ? 5 : h === 9 ? 2 : 0)) },
      { kind: 'craziest', date: '2026-08-14', plays: 46, hours: 3.1, topSong: { title: '山海', artist: '草东没有派对', plays: 9 } },
      { kind: 'reach', owned: 4, playedOwned: 3, pct: 75, online: 12 },
      { kind: 'streak', longest: 19, activeDays: 142, days: 359, opener: { title: '夏夜晚风', artist: '伍佰', trackId: 't3', days: 34 } },
      { kind: 'sign', key: 'streak', char: '恒', name: '连听不断', modifiers: [{ key: 'night' }, { key: 'whole' }], value: 19, threshold: 14 },
      { kind: 'playlist', items: tracks.map((t) => ({ trackId: t.id, title: t.title, artist: t.artist, album: t.album, durationMs: t.duration * 1000, coverUrl: t.coverUrl })) },
    ],
  }
  return { tracks, daily, likesItems, recoToday, historyEvents, reportYear }
}

function createHarnessHtml(reactScripts) {
  const scriptTags = reactScripts.map((s) => `<script src="${s}"></script>`).join('\n')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DSHM-VISUAL:BOOT</title>
<style>
  :root {
    --dsw-font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif;
    --dsw-radius-sm: 6px;
    --dsw-alias-bg-base: #ffffff;
    --dsw-alias-bg-layer-1: #f7f8fa;
    --dsw-alias-bg-layer-2: #eff1f5;
    --dsw-alias-bg-layer-3: #e6e9ef;
    --dsw-alias-bg-mask-1: rgba(0,0,0,.35);
    --dsw-alias-bg-mask-2: rgba(0,0,0,.52);
    --dsw-alias-bg-module-platform: #f4f5f8;
    --dsw-alias-bg-skeleton: #eaedf2;
    --dsw-alias-border-l1: rgba(15,23,42,.08);
    --dsw-alias-border-l2: rgba(15,23,42,.13);
    --dsw-alias-border-l3: rgba(15,23,42,.2);
    --dsw-alias-brand-primary: #1a5bf6;
    --dsw-alias-brand-text: #154bd6;
    --dsw-alias-button-primary-fill: #1a5bf6;
    --dsw-alias-button-primary-hover: #154cd6;
    --dsw-alias-interactive-bg-hover: rgba(15,23,42,.05);
    --dsw-alias-interactive-bg-active: rgba(15,23,42,.09);
    --dsw-alias-label-primary: #171a21;
    --dsw-alias-label-primary-inverted: #ffffff;
    --dsw-alias-label-secondary: #535a68;
    --dsw-alias-label-tertiary: #848c9c;
    --dsw-alias-link: #1a5bf6;
    --dsw-alias-scrollbar-bg-l2: rgba(15,23,42,.16);
    --dsw-alias-scrollbar-hover-l2: rgba(15,23,42,.28);
    --dsw-alias-state-error-primary: #dc2626;
    --dsw-alias-state-success-primary: #16a34a;
    --dsw-alias-state-warn-primary: #d97706;
  }
  body[data-ds-dark-theme="true"] {
    --dsw-alias-bg-base: #141519;
    --dsw-alias-bg-layer-1: #1c1e24;
    --dsw-alias-bg-layer-2: #242730;
    --dsw-alias-bg-layer-3: #2d313c;
    --dsw-alias-bg-mask-1: rgba(0,0,0,.55);
    --dsw-alias-bg-mask-2: rgba(0,0,0,.72);
    --dsw-alias-bg-module-platform: #181a20;
    --dsw-alias-bg-skeleton: #262933;
    --dsw-alias-border-l1: rgba(255,255,255,.09);
    --dsw-alias-border-l2: rgba(255,255,255,.15);
    --dsw-alias-border-l3: rgba(255,255,255,.22);
    --dsw-alias-brand-primary: #4c82ff;
    --dsw-alias-brand-text: #7ea6ff;
    --dsw-alias-button-primary-fill: #3b72f6;
    --dsw-alias-button-primary-hover: #5284ff;
    --dsw-alias-interactive-bg-hover: rgba(255,255,255,.07);
    --dsw-alias-interactive-bg-active: rgba(255,255,255,.12);
    --dsw-alias-label-primary: #eef1f7;
    --dsw-alias-label-primary-inverted: #141519;
    --dsw-alias-label-secondary: #a5adbd;
    --dsw-alias-label-tertiary: #737c8f;
    --dsw-alias-link: #7ea6ff;
    --dsw-alias-scrollbar-bg-l2: rgba(255,255,255,.18);
    --dsw-alias-scrollbar-hover-l2: rgba(255,255,255,.32);
    --dsw-alias-state-error-primary: #ef4444;
    --dsw-alias-state-success-primary: #22c55e;
    --dsw-alias-state-warn-primary: #f59e0b;
  }
  html, body { height: 100%; margin: 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family); overflow: hidden; }
  #root { height: 100%; width: 100%; display: flex; flex-direction: column; position: relative; }
  .shell-main { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; position: relative; }
  .shell-chat { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; justify-content: flex-end; max-width: 760px; width: 100%; margin: 0 auto; padding: 24px 20px 28px; box-sizing: border-box; gap: 14px; }
  .shell-chat-msg { align-self: flex-start; max-width: 78%; padding: 12px 15px; border-radius: 14px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); font-size: 13.5px; line-height: 1.6; color: var(--dsw-alias-label-primary); }
  .shell-composer-wrap { display: flex; flex-direction: column; gap: 4px; }
  .shell-composer-box { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border-radius: 16px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); box-shadow: 0 4px 18px var(--dsw-alias-bg-mask-1); }
  .shell-composer-input { font-size: 13.5px; color: var(--dsw-alias-label-tertiary); min-height: 24px; }
  .shell-composer-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .shell-composer-tools { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
  .shell-composer-right { display: flex; align-items: center; gap: 6px; }
  .shell-pill { padding: 4px 10px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }
</style>
</head>
<body>
<div id="root"></div>
<script>
window.__errors = [];
window.addEventListener('error', (e) => window.__errors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => window.__errors.push('rejection: ' + String(e.reason)));
window.__ModuleLoader__ = { load(m) { window.__DSHM_MOD__ = m; } };
</script>
${scriptTags}
<script src="/bundle/client/index.js"></script>
<script>
(async function boot() {
  try {
    const mod = window.__DSHM_MOD__;
    if (!mod) throw new Error('module did not register');
    const req = (name) => {
      if (name === 'react') return window.React;
      if (name === 'react-dom') return window.ReactDOM;
      throw new Error('unexpected require: ' + name);
    };
    const { apply } = mod.factory(req);
    const slots = {};
    const dicts = {};
    const ctx = {
      effect(fn) { const d = fn(); return typeof d === 'function' ? d : () => {}; },
      locale: {
        register(ns, map) { dicts[ns] = map; return () => {}; },
        bind(ns) { return (key) => (dicts[ns] && dicts[ns].zh && dicts[ns].zh[key]) || key; },
      },
      layout: { selectPanel() {} },
      slots: {
        inject(slotName, fn) { return fn(); },
        register(reg, Comp) {
          const entry = { reg, Comp };
          (slots[reg.name] = slots[reg.name] || []).push(entry);
          return () => {};
        },
      },
    };
    apply(ctx);
    const mainReg = (slots.main || [])[0];
    if (!mainReg) throw new Error('main panel not registered');
    const injectProps = mainReg.reg.inject();
    const dockReg = (slots['conversation.input.dock'] || [])[0] || null;
    const dockProps = dockReg ? dockReg.reg.inject() : null;
    const rightReg = (slots['conversation.input.right'] || [])[0] || null;
    const rightProps = rightReg ? rightReg.reg.inject() : null;
    const t = ctx.locale.bind('dshMusic');

    function useSlotHooks(propsObj) {
      const bound = {};
      if (propsObj && propsObj.hooks) {
        for (const [k, store] of Object.entries(propsObj.hooks)) {
          bound['use' + k[0].toUpperCase() + k.slice(1)] = (sel) => {
            const [val, setVal] = window.React.useState(() => sel(store.getSnapshot()));
            const selRef = window.React.useRef(sel);
            selRef.current = sel;
            window.React.useEffect(() => {
              const sync = () => {
                const next = selRef.current(store.getSnapshot());
                setVal((prev) => (Object.is(prev, next) ? prev : next));
              };
              sync();
              return store.subscribe(sync);
            }, [store]);
            return val;
          };
        }
      }
      return bound;
    }

    function ComposerPreview({ composer }) {
      const dockBound = useSlotHooks(dockProps);
      const rightBound = useSlotHooks(rightProps);
      if (!composer) return null;
      return window.React.createElement('div', { className: 'shell-chat' },
        window.React.createElement('div', { className: 'shell-chat-msg' }, '已切换到正在播放队列，聊天栏下方可直接点开音乐控件并查看实时歌词。'),
        window.React.createElement('div', { className: 'shell-composer-wrap' },
          dockReg ? window.React.createElement('div', {
            style: composer.dockSide ? { position: 'fixed', left: '12px', bottom: '44px', width: '140px' } : undefined,
          }, window.React.createElement(dockReg.Comp, { ...dockProps, ...dockBound, t })) : null,
          window.React.createElement('div', { className: 'shell-composer-box' },
            window.React.createElement('div', { className: 'shell-composer-input' }, '向 DSH 发送消息…'),
            window.React.createElement('div', { className: 'shell-composer-row' },
              window.React.createElement('div', { className: 'shell-composer-tools' },
                window.React.createElement('span', { className: 'shell-pill' }, 'DeepSeek')),
              window.React.createElement('div', { className: 'shell-composer-right' },
                rightReg ? window.React.createElement(rightReg.Comp, { ...rightProps, ...rightBound, t }) : null,
                window.React.createElement('span', { className: 'shell-pill' }, '发送'))))));
    }

    let setShellMode = null;
    function Shell() {
      const [mode, setMode] = window.React.useState(null);
      setShellMode = setMode;
      const bound = useSlotHooks(injectProps);
      if (mode && mode.composer) {
        return window.React.createElement(ComposerPreview, { key: mode.composer.dockSide ? 'side' : 'dock', composer: mode.composer });
      }
      return window.React.createElement('div', { className: 'shell-main' },
        window.React.createElement(mainReg.Comp, { ...injectProps, ...bound, t }));
    }

    const root = window.ReactDOM.createRoot(document.getElementById('root'));
    root.render(window.React.createElement(Shell));

    window.__dshmVisual = {
      ui: injectProps.ui,
      player: injectProps.player,
      library: injectProps.library,
      history: injectProps.history,
      reco: injectProps.reco,
      async setState(cfg) {
        if (cfg.dark) document.body.setAttribute('data-ds-dark-theme', 'true');
        else document.body.removeAttribute('data-ds-dark-theme');
        if (cfg.play) {
          const tracks = injectProps.library.source.getSnapshot().tracks || [];
          if (tracks.length) {
            injectProps.player.playTracks(tracks, 0, { autoplay: cfg.playing !== false });
            if (cfg.playing === false) injectProps.player.pause();
          }
        }
        if (cfg.weather) {
          injectProps.ui.set({
            weatherCity: { label: '哈尔滨', lat: 45.8, lon: 126.5 },
            weatherNow: cfg.weather,
            weatherCover: cfg.weather.scene === 'snow' ? { power: cfg.weather.power || 2, melting: !!cfg.weather.melting } : null,
          });
        } else if (cfg.weather === null) {
          injectProps.ui.set({ weatherCity: null, weatherNow: null, snowUntil: 0, weatherCover: null });
        }
        const patch = {};
        for (const k of ['view', 'bg', 'fishStyle', 'nowMotion', 'settingsSection', 'reportKind', 'firstRun', 'libTabWish', 'composerControls', 'composerLyrics']) {
          if (cfg[k] !== undefined) patch[k] = cfg[k];
        }
        if (Object.keys(patch).length) injectProps.ui.set(patch);
        if (setShellMode) setShellMode(cfg.composer ? { composer: cfg.composer } : null);
        await new Promise((r) => setTimeout(r, 260));
        if (cfg.openComposerPopover) {
          const ci = document.querySelector('.dshm-composer .dshm-ci');
          if (ci && !document.querySelector('.dshm-pop')) ci.click();
          await new Promise((r) => setTimeout(r, 220));
          window.__expectComposerPop = true;
        } else {
          window.__expectComposerPop = false;
        }
        if (cfg.unsealReport) {
          const seal = document.querySelector('.dshm-rpt-seal-btn, .dshm-rpt-seal');
          if (seal) { seal.click(); await new Promise((r) => setTimeout(r, 620)); }
        }
        if (typeof cfg.reportPage === 'number') {
          const segs = document.querySelectorAll('.dshm-rpt-seg');
          if (segs[cfg.reportPage]) { segs[cfg.reportPage].click(); await new Promise((r) => setTimeout(r, 950)); }
        }
        if (cfg.reportRatio) {
          const btn = document.querySelector('.dshm-rpt-ratio-' + cfg.reportRatio.replace(':', 'x'));
          if (btn) { btn.click(); await new Promise((r) => setTimeout(r, 950)); }
        }
        if (cfg.openMemoryCard) {
          const mbtn = document.querySelector('.dshm-mem-card-btn');
          if (mbtn) { mbtn.click(); await new Promise((r) => setTimeout(r, 220)); }
          if (cfg.memoryRatio) {
            const mr = document.querySelector('.dshm-mem-ratio-' + cfg.memoryRatio.replace(':', 'x'));
            if (mr) { mr.click(); await new Promise((r) => setTimeout(r, 150)); }
          }
          if (cfg.memorySkin) {
            const ms = document.querySelector('.dshm-mem-skin-' + cfg.memorySkin);
            if (ms) { ms.click(); await new Promise((r) => setTimeout(r, 150)); }
          }
        }
        if (cfg.nowStage === true) {
          const tab = document.querySelector('.dshm-cinema-tab:nth-child(2)') || document.querySelectorAll('.dshm-now-tab')[2];
          if (tab) { tab.click(); await new Promise((r) => setTimeout(r, 200)); }
        } else if (cfg.nowStage === false) {
          const tab = document.querySelector('.dshm-cinema-tab:nth-child(1)') || document.querySelectorAll('.dshm-now-tab')[0];
          if (tab) { tab.click(); await new Promise((r) => setTimeout(r, 200)); }
        }
        if (cfg.nowCinema === true) {
          const cbtn = document.querySelector('.dshm-cinema-btn');
          if (cbtn && cbtn.getAttribute('aria-pressed') !== 'true') { cbtn.click(); await new Promise((r) => setTimeout(r, 180)); }
        } else if (cfg.nowCinema === false) {
          const exit = document.querySelector('.dshm-cinema-exit');
          if (exit) { exit.click(); await new Promise((r) => setTimeout(r, 180)); }
        }
        if (cfg.acousticStage && injectProps.player && injectProps.player.setStage) {
          injectProps.player.setStage(cfg.acousticStage);
          await new Promise((r) => setTimeout(r, 120));
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      },
      audit() {
        const imgs = Array.from(document.querySelectorAll('img'));
        const brokenImgs = imgs.filter((i) => i.style.display !== 'none' && (!i.complete || i.naturalWidth === 0)).map((i) => i.getAttribute('src'));
        const doc = document.documentElement;
        const overflowX = doc.scrollWidth - doc.clientWidth;
        const canvases = Array.from(document.querySelectorAll('canvas')).map((c) => {
          const r = c.getBoundingClientRect();
          return { cls: c.parentElement ? c.parentElement.className : '', w: c.width, h: c.height, rectW: Math.round(r.width), rectH: Math.round(r.height) };
        });
        const layoutIssues = [];
        for (const btn of document.querySelectorAll('.dshm-seg-btn')) {
          const r = btn.getBoundingClientRect();
          if (r.height > 32) layoutIssues.push('seg-btn wrap h=' + Math.round(r.height) + ' text=' + btn.textContent);
          if (btn.scrollHeight > btn.clientHeight + 2) layoutIssues.push('seg-btn clip sh=' + btn.scrollHeight + ' ch=' + btn.clientHeight);
        }
        const cnt = document.querySelector('.dshm-listbar-count');
        if (cnt && cnt.getBoundingClientRect().height > 26) {
          layoutIssues.push('listbar-count wrap h=' + Math.round(cnt.getBoundingClientRect().height));
        }
        const lb = document.querySelector('.dshm-listbar');
        if (lb && lb.getBoundingClientRect().height > 92) {
          layoutIssues.push('listbar too tall h=' + Math.round(lb.getBoundingClientRect().height));
        }
        const pbTitle = document.querySelector('.dshm-playbar-title');
        if (pbTitle && pbTitle.offsetParent !== null && pbTitle.getBoundingClientRect().width < 24) {
          layoutIssues.push('playbar-title squeezed w=' + Math.round(pbTitle.getBoundingClientRect().width));
        }
        const cl = document.querySelector('.dshm-cl');
        if (cl) {
          const cr = cl.getBoundingClientRect();
          if (cr.height > 34) layoutIssues.push('composer-lyrics multi-line h=' + Math.round(cr.height));
          const clClose = cl.querySelector('.dshm-cl-close');
          if (!clClose) layoutIssues.push('composer-lyrics close btn missing');
          const cbox = document.querySelector('.shell-composer-box');
          if (cbox) {
            const br = cbox.getBoundingClientRect();
            if (Math.abs(cr.left - br.left) > 4 || cr.bottom > br.top + 4 || cr.width < br.width - 8) {
              layoutIssues.push('composer-lyrics misaligned cl=' + Math.round(cr.left) + ',' + Math.round(cr.bottom) + ',' + Math.round(cr.width) + ' box=' + Math.round(br.left) + ',' + Math.round(br.top) + ',' + Math.round(br.width));
            }
          }
        }
        const pop = document.querySelector('.dshm-pop');
        if (window.__expectComposerPop && !pop) {
          layoutIssues.push('composer-pop missing');
        }
        if (pop) {
          const pr = pop.getBoundingClientRect();
          if (pr.top < 0 || pr.right > window.innerWidth + 1 || pr.left < -1) {
            layoutIssues.push('composer-pop clipped rect=' + Math.round(pr.left) + ',' + Math.round(pr.top) + ',' + Math.round(pr.right));
          }
        }
        const rptCard = document.querySelector('.dshm-rpt-card');
        if (rptCard) {
          const rc = rptCard.getBoundingClientRect();
          if (rc.width < 120 || rc.height < 120 || rc.bottom > window.innerHeight + 2) {
            layoutIssues.push('rpt-card bad rect=' + Math.round(rc.width) + 'x' + Math.round(rc.height) + ' b=' + Math.round(rc.bottom));
          }
        }
        const panel = document.querySelector('.dshm-panel');
        if (panel) {
          const pr = panel.getBoundingClientRect();
          const nowEl = panel.querySelector('.dshm-now');
          if (nowEl && Math.abs(nowEl.getBoundingClientRect().width - pr.width) > 1) {
            layoutIssues.push('now-canvas-clipped nowW=' + Math.round(nowEl.getBoundingClientRect().width) + ' panelW=' + Math.round(pr.width));
          }
          const histEl = panel.querySelector('.dshm-history-page');
          if (histEl) {
            const hr = histEl.getBoundingClientRect();
            if (Math.abs(hr.width - pr.width) > 1) {
              layoutIssues.push('history-scrollbox-narrow histW=' + Math.round(hr.width) + ' panelW=' + Math.round(pr.width));
            }
            if (histEl.scrollWidth > histEl.clientWidth + 1) {
              layoutIssues.push('history-overflow-x sw=' + histEl.scrollWidth + ' cw=' + histEl.clientWidth);
            }
          }
        }
        return { errors: window.__errors.slice(), brokenImgs, overflowX, canvases, layoutIssues };
      },
    };

    setTimeout(() => { document.title = 'DSHM-VISUAL:READY'; }, 500);
  } catch (e) {
    document.title = 'DSHM-VISUAL:ERR ' + e.message;
  }
})();
</script>
</body>
</html>`
}

function startMockServer(reactScripts) {
  const fix = createFixtureData()
  const html = createHarnessHtml(reactScripts)
  const clientCode = readFileSync(join(repo, 'bundle/client/index.js'))
  const iconPng = readFileSync(join(repo, 'bundle/icon.png'))

  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const p = url.pathname
    const json = (obj, status = 200) => {
      const b = JSON.stringify(obj)
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b) })
      res.end(b)
    }
    if (p === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(html)
    }
    if (p === '/vendor/react.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
      return res.end(readFileSync(join(repo, 'scripts/.smoke/vendor/react.production.min.js')))
    }
    if (p === '/vendor/react-dom.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
      return res.end(readFileSync(join(repo, 'scripts/.smoke/vendor/react-dom.production.min.js')))
    }
    if (p === '/bundle/client/index.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
      return res.end(clientCode)
    }
    if (p === '/dsh-music/icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      return res.end(iconPng)
    }
    if (p.startsWith('/dsh-music/cover/')) {
      const key = p.split('/').pop()
      const svg = COVERS[key] || COVERS.t1
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' })
      return res.end(svg)
    }
    if (p.startsWith('/dsh-music/audio/')) {
      const range = req.headers.range
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range)
        const start = m ? Number(m[1]) : 0
        const end = m && m[2] ? Math.min(WAV_BYTES.length - 1, Number(m[2])) : WAV_BYTES.length - 1
        const chunk = WAV_BYTES.subarray(start, end + 1)
        res.writeHead(206, {
          'Content-Type': 'audio/wav',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${WAV_BYTES.length}`,
          'Content-Length': chunk.length,
        })
        return res.end(chunk)
      }
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': WAV_BYTES.length })
      return res.end(WAV_BYTES)
    }
    if (p === '/dsh-music/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
      res.write(': ok\n\n')
      req.on('close', () => res.end())
      return
    }
    if (p === '/dsh-music/api/control/pending') {
      const t = setTimeout(() => { if (!res.writableEnded) json({ action: null }) }, 15000)
      req.on('close', () => clearTimeout(t))
      return
    }
    if (p === '/dsh-music/api/library') return json({ tracks: fix.tracks, scannedAt: Date.now() })
    if (p === '/dsh-music/api/library/version') return json({ scannedAt: Date.now(), count: fix.tracks.length })
    if (p === '/dsh-music/api/library/likes') return json({ items: fix.likesItems, total: fix.likesItems.length })
    if (p === '/dsh-music/api/library/dislikes') return json({ items: [], total: 0 })
    if (p === '/dsh-music/api/library/removed') return json({ items: [], total: 0 })
    if (p === '/dsh-music/api/library/trash') return json({ items: [] })
    if (p === '/dsh-music/api/playlists') return json({ playlists: [] })
    if (p === '/dsh-music/api/onboarding/state') return json({ completed: true, mode: 'existing', taste: { genres: ['pop', 'jazz'], languages: ['zh', 'en'] } })
    if (p === '/dsh-music/api/settings') return json({ autoRescan: true, updateCheck: true })
    if (p === '/dsh-music/api/update-check') return json({ loaded: true, current: '0.8.32', latest: '0.8.32', ok: true, hasUpdate: false, enabled: true })
    if (p === '/dsh-music/api/data') return json({ dataDir: '~/.dsh/dsh-music', freeBytes: 1e11, busy: false, busyDetail: [], categories: [], other: [], kept: [], client: [] })
    if (p === '/dsh-music/api/playback') return json({ queue: [], queueIndex: 0, position: 0, playing: false })
    if (p === '/dsh-music/api/audio-focus/status') return json({ active: false, level: 1, fadeMs: 0, reasons: [] })
    if (p === '/dsh-music/api/sync/availability') return json({ available: false, authorized: false, hint: null, searched: [] })
    if (p === '/dsh-music/api/sync/status') return json({ running: false, last: null })
    if (p === '/dsh-music/api/download/status') return json({ running: false, items: [] })
    if (p === '/dsh-music/api/liked/ingest/status') return json({ running: false, items: [] })
    if (p === '/dsh-music/api/library/preview/status') return json({ running: false, rows: [] })
    if (p === '/dsh-music/api/liked-sync/status') return json({ enabled: true, providers: { netease: { connected: false }, qq: { connected: false }, qishui: { connected: false } } })
    if (p === '/dsh-music/api/apple-music/status') return json({ supported: true, platform: 'darwin', connected: false })
    if (p === '/dsh-music/api/reco/sections') {
      return json({
        generatedAt: Date.now(),
        exploreOnly: false,
        note: '',
        today: fix.recoToday,
        new: fix.recoToday.slice(0, 2).map((x) => ({ ...x, releaseDate: '2026-11-18' })),
        artist: [{ name: '周杰伦', genreHint: 'mandopop', imageUrl: '/dsh-music/cover/a1' }, { name: '陈绮贞', genreHint: 'folk', imageUrl: '/dsh-music/cover/t3' }],
      })
    }
    if (p === '/dsh-music/api/reco/platforms') return json({ providers: {} })
    if (p === '/dsh-music/api/reco/artist-image') return json({ imageUrl: '/dsh-music/cover/a1' })
    if (p === '/dsh-music/api/lyrics') {
      return json({
        synced: true,
        hasTrans: true,
        source: 'amll',
        lines: [
          { time: 0, text: '故事的小黄花', trans: 'Little yellow flowers from a story', words: [{ t: 0, d: 0.8, text: '故事' }, { t: 0.8, d: 0.5, text: '的' }, { t: 1.3, d: 1.2, text: '小黄花' }] },
          { time: 4, text: '从出生那年就飘着', trans: 'Floating in the breeze since the year I was born' },
          { time: 8, text: '童年的荡秋千 随记忆一直晃到现在', trans: 'Childhood swings swaying through memory until today' },
        ],
      })
    }
    if (p === '/dsh-music/api/history') return json({ events: fix.historyEvents, total: fix.historyEvents.length })
    if (p === '/dsh-music/api/history/memories') {
      return json({
        today: '2026-12-25',
        groups: [{ kind: 'year', ago: 1, date: '2025-12-25', plays: 3, songs: 2, items: [{ trackId: 't1', title: '晴天', artist: '周杰伦', coverUrl: '/dsh-music/cover/t1', completion: 0.96, plays: 2, startedAt: Date.now() - 365 * 86400000, durationSeconds: 269 }] }],
      })
    }
    if (p === '/dsh-music/api/history/stats') {
      const range = url.searchParams.get('range')
      if (!range) return json({ totalPlays: 249, totalSeconds: 59000, uniqueSongs: 48, uniqueArtists: 19, skippedCount: 12, avgCompletion: 0.86, topSongs: [], topArtists: [], daily: fix.daily.slice(-7) })
      return json({
        range,
        from: fix.daily[0].date,
        to: fix.daily[fix.daily.length - 1].date,
        days: fix.daily.length,
        firstTs: Date.now() - 320 * 86400000,
        totals: { plays: 249, seconds: 59000, songs: 48, artists: 19, listened: 214, earlySkips: 14 },
        baseTotals: { plays: 243, seconds: 57500, songs: 47, artists: 19, listened: 209, earlySkips: 14 },
        prevTotals: { plays: 210, seconds: 52000, songs: 42, artists: 17, listened: 172, earlySkips: 18 },
        daily: fix.daily,
        prevDaily: fix.daily.map((d) => ({ ...d, plays: Math.max(1, d.plays - 1) })),
        streak: { current: 6, longest: 19, activeDays: 24 },
        titles: [{ key: 'completist', pct: 86 }, { key: 'owl', pct: 34 }],
        topSongs: [
          { trackId: 't1', title: '晴天', artist: '周杰伦', plays: 68, prevPlays: 50, move: 'up', spark: [6, 8, 9, 10, 12, 11, 12] },
          { trackId: 't2', title: '夜曲', artist: '周杰伦', plays: 52, prevPlays: 52, move: 'flat', spark: [7, 7, 8, 7, 8, 7, 8] },
          { trackId: 't3', title: '夏夜晚风', artist: '伍佰', plays: 31, prevPlays: 0, move: 'new', spark: [0, 2, 4, 6, 5, 7, 7] },
        ],
        topArtists: [
          { name: '周杰伦', plays: 120, prevPlays: 95, move: 'up', spark: [12, 16, 18, 17, 19, 18, 20] },
          { name: '伍佰', plays: 31, prevPlays: 0, move: 'new', spark: [0, 2, 4, 6, 5, 7, 7] },
        ],
        topAlbums: [
          { album: '叶惠美', artist: '周杰伦', trackId: 't1', plays: 68, prevPlays: 50, move: 'up', spark: [6, 8, 9, 10, 12, 11, 12] },
        ],
      })
    }
    if (p === '/dsh-music/api/history/report') return json(fix.reportYear)
    if (p === '/dsh-music/api/weather/current') return json({ scene: 'snow', phase: 'day', wind: -0.35, power: 2, until: Date.now() + 900000 })
    if (p === '/dsh-music/api/weather/cities') return json({ results: [{ label: '哈尔滨 · 黑龙江 · 中国', lat: 45.8, lon: 126.5 }] })
    return json({})
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

async function main() {
  const chromePath = findChrome()
  const reactScripts = resolveReactScripts()
  mkdirSync(outDir, { recursive: true })
  const server = await startMockServer(reactScripts)
  const port = server.address().port
  const baseUrl = `http://127.0.0.1:${port}/`
  const profile = join(tmpdir(), `dshm-vis-${Date.now()}`)
  mkdirSync(profile, { recursive: true })

  const chrome = spawn(chromePath, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  let wsUrl = ''
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待 Chrome CDP 启动超时')), 15000)
    chrome.stderr.on('data', (chunk) => {
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(chunk.toString())
      if (m) { wsUrl = m[1]; clearTimeout(timer); resolve() }
    })
    chrome.on('exit', (code) => { clearTimeout(timer); reject(new Error('Chrome 提前退出: ' + code)) })
  })

  const browserWs = new WebSocket(wsUrl)
  await new Promise((r) => browserWs.addEventListener('open', r))
  let cdpSeq = 0
  const cdp = (ws, method, params = {}) => new Promise((resolve, reject) => {
    const id = ++cdpSeq
    const t = setTimeout(() => reject(new Error('CDP 超时: ' + method)), 15000)
    const onMsg = (ev) => {
      const msg = JSON.parse(ev.data)
      if (msg.id === id) {
        clearTimeout(t)
        ws.removeEventListener('message', onMsg)
        if (msg.error) reject(new Error(msg.error.message))
        else resolve(msg.result)
      }
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method, params }))
  })

  const { targetInfos } = await cdp(browserWs, 'Target.getTargets')
  let pageTarget = targetInfos.find((t) => t.type === 'page')
  if (!pageTarget) {
    const created = await cdp(browserWs, 'Target.createTarget', { url: 'about:blank' })
    pageTarget = { targetId: created.targetId }
  }
  const pageWsUrl = wsUrl.replace(/\/devtools\/browser\/.*$/, `/devtools/page/${pageTarget.targetId}`)
  const ws = new WebSocket(pageWsUrl)
  await new Promise((r) => ws.addEventListener('open', r))

  const evalJs = async (expression) => {
    const r = await cdp(ws, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails))
    return r.result ? r.result.value : undefined
  }

  try {
    await cdp(ws, 'Page.enable')
    await cdp(ws, 'Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 2, mobile: false })
    await cdp(ws, 'Page.navigate', { url: baseUrl })
    for (let i = 0; i < 40; i++) {
      const title = await evalJs('document.title')
      if (title === 'DSHM-VISUAL:READY') break
      if (String(title).startsWith('DSHM-VISUAL:ERR')) throw new Error(title)
      await new Promise((r) => setTimeout(r, 150))
    }

    const shots = [
      { file: '01-library-light-classic.png', w: 1200, h: 800, state: { dark: false, view: 'library', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true } },
      { file: '02-library-dark-classic.png', w: 1200, h: 800, state: { dark: true, view: 'library', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null } },
      { file: '03-library-dark-pixel.png', w: 1200, h: 800, state: { dark: true, view: 'library', bg: 'logo', fishStyle: 'pixel', nowMotion: 'dock', weather: null } },
      { file: '04-now-light-swim-classic.png', w: 1200, h: 800, state: { dark: false, view: 'now', bg: 'logo', fishStyle: 'classic', nowMotion: 'swim', weather: null } },
      { file: '05-now-dark-swim-pixel.png', w: 1200, h: 800, state: { dark: true, view: 'now', bg: 'logo', fishStyle: 'pixel', nowMotion: 'swim', weather: { scene: 'snow', phase: 'night', wind: -0.35, power: 2 } } },
      { file: '06-weather-snow-light.png', w: 1200, h: 800, state: { dark: false, view: 'library', bg: 'mist', fishStyle: 'classic', nowMotion: 'dock', weather: { scene: 'snow', phase: 'day', wind: -0.35, power: 3 } } },
      { file: '07-weather-snow-dark.png', w: 1200, h: 800, state: { dark: true, view: 'library', bg: 'mist', fishStyle: 'classic', nowMotion: 'dock', weather: { scene: 'snow', phase: 'night', wind: -0.35, power: 3 } } },
      { file: '08-settings-appearance-light.png', w: 1200, h: 800, state: { dark: false, view: 'settings', settingsSection: 'appearance', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null } },
      { file: '09-reco-light.png', w: 1200, h: 800, state: { dark: false, view: 'reco', bg: 'dune', fishStyle: 'classic', nowMotion: 'dock', weather: null }, expectBlind: true },
      { file: '10-history-dark.png', w: 1200, h: 800, state: { dark: true, view: 'history', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null } },
      { file: '11-report-almanac.png', w: 1200, h: 800, state: { dark: false, view: 'report', reportKind: 'year', bg: 'logo', weather: null, unsealReport: true } },
      { file: '12-narrow-430-dark.png', w: 430, h: 760, state: { dark: true, view: 'library', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: { scene: 'snow', phase: 'night', wind: -0.35, power: 2 } } },
      { file: '13-composer-light.png', w: 1200, h: 800, state: { dark: false, composer: true, composerControls: true, composerLyrics: true, play: true, playing: true } },
      { file: '14-composer-dark-popover.png', w: 1200, h: 800, state: { dark: true, composer: { dockSide: true }, composerControls: true, composerLyrics: true, openComposerPopover: true, play: true, playing: true } },
      { file: '15-report-almanac-9x16.png', w: 1200, h: 800, state: { dark: false, view: 'report', reportKind: 'year', bg: 'logo', weather: null, unsealReport: true, reportPage: 10, reportRatio: '9:16' } },
      { file: '16-history-memory-card-dark.png', w: 1200, h: 800, state: { dark: true, view: 'history', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', openMemoryCard: true, memoryRatio: '1:1' } },
      { file: '17-now-vinyl-stage-dark.png', w: 1200, h: 800, state: { dark: true, view: 'now', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true, nowStage: true, acousticStage: 'vinyl' } },
      { file: '18-now-cinema-light-to-dark.png', w: 1200, h: 800, state: { dark: false, view: 'now', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true, nowStage: true, nowCinema: true, acousticStage: 'hall' } },
      { file: '19-now-cinema-lyrics.png', w: 1200, h: 800, state: { dark: false, view: 'now', bg: 'logo', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true, nowStage: false, nowCinema: true, acousticStage: 'car' } },
      { file: '20-library-spring-light.png', w: 1200, h: 800, state: { dark: false, view: 'library', bg: 'spring', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true } },
      { file: '21-settings-spring-dark.png', w: 1200, h: 800, state: { dark: true, view: 'settings', settingsSection: 'appearance', bg: 'spring', fishStyle: 'pixel', nowMotion: 'dock', weather: null } },
      { file: '22-memory-card-spring.png', w: 1200, h: 800, state: { dark: true, view: 'history', bg: 'spring', fishStyle: 'classic', nowMotion: 'dock', openMemoryCard: true, memorySkin: 'spring', memoryRatio: '4:5' } },
      { file: '23-library-spring-dark.png', w: 1200, h: 800, state: { dark: true, view: 'library', bg: 'spring', fishStyle: 'pixel', nowMotion: 'dock', weather: null, play: true, playing: true } },
      { file: '24-now-vinyl-spring-dark.png', w: 1200, h: 800, state: { dark: true, view: 'now', bg: 'spring', fishStyle: 'classic', nowMotion: 'dock', weather: null, play: true, playing: true, nowStage: true, acousticStage: 'vinyl' } },
    ]

    let failed = 0
    for (const s of shots) {
      await cdp(ws, 'Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: 2, mobile: false })
      await evalJs(`window.__dshmVisual.setState(${JSON.stringify(s.state)})`)
      const audit = await evalJs('window.__dshmVisual.audit()')
      const blind = s.expectBlind
        ? await evalJs(`(() => {
            const btn = document.querySelector('[data-blind-box]');
            const hero = document.querySelector('.dshm-reco-hero');
            const text = hero ? (hero.innerText || '') : '';
            return { on: !!(btn && btn.getAttribute('data-blind-box') === 'on'), mystery: !!(hero && hero.classList.contains('dshm-hero-mystery')), leaked: /First Love|宇多田/.test(text) };
          })()`)
        : null
      const { data } = await cdp(ws, 'Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(outDir, s.file), Buffer.from(data, 'base64'))
      const blindOk = !s.expectBlind || (blind && blind.on && blind.mystery && !blind.leaked)
      const ok = audit.errors.length === 0 && audit.brokenImgs.length === 0 && audit.overflowX <= 1 && (audit.layoutIssues || []).length === 0 && blindOk
      if (!ok) failed++
      console.log(`${ok ? 'PASS' : 'FAIL'} ${s.file.padEnd(32, ' ')} overflowX=${audit.overflowX} imgsBad=${audit.brokenImgs.length} canvases=${audit.canvases.length} layout=${(audit.layoutIssues || []).length} errs=${audit.errors.length}${blind ? ' blind=' + JSON.stringify(blind) : ''}`)
      if (!ok) console.log('  DETAIL:', JSON.stringify(audit))
    }
    console.log(`\n视觉矩阵完成：共 ${shots.length} 帧，失败 ${failed} 帧 → ${outDir}`)
    if (failed > 0) process.exitCode = 1
  } finally {
    try { ws.close() } catch {}
    try { browserWs.close() } catch {}
    chrome.kill('SIGKILL')
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
    server.close()
    rmSync(profile, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('visual-matrix 失败:', err)
  process.exit(1)
})
