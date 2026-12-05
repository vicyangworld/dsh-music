#!/usr/bin/env python3
"""Headless render of the docked play bar's info area (cover + title + artist) in the hover state,
before (git HEAD CSS) and after (working-tree CSS), measured with PIL.
Usage: python3 scripts/playbar-info-measure.py  -> writes /tmp/dshm-bar-{before,after}.png and prints metrics.
"""
import re, subprocess, sys, os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'bundle/client/index.js')
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

def css_from(text):
    m = re.search(r'    const CSS = `\n(.*?)\n`;', text, re.S)
    assert m, 'CSS template literal not found'
    return m.group(1)

def read_head_css():
    out = subprocess.run(['git', 'show', 'HEAD:bundle/client/index.js'], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return css_from(out)

TOKENS = {
  '--dsw-alias-bg-base': '#fbfcff', '--dsw-alias-bg-layer-1': '#f3f5f9', '--dsw-alias-bg-layer-2': '#eceff5', '--dsw-alias-bg-layer-3': '#e2e6ee',
  '--dsw-alias-border-l1': '#dfe3ea', '--dsw-alias-border-l2': '#cfd5df',
  '--dsw-alias-label-primary': '#1b1f27', '--dsw-alias-label-secondary': '#5b6372', '--dsw-alias-label-tertiary': '#8c94a3', '--dsw-alias-label-primary-inverted': '#fff',
  '--dsw-alias-brand-text': '#3b5bdb', '--dsw-alias-brand-primary': '#4263eb', '--dsw-alias-bg-mask-2': 'rgba(0,0,0,.18)',
  '--dsw-alias-button-primary-fill': '#2f3b52', '--dsw-alias-button-primary-hover': '#3b4862', '--dsw-alias-state-error-primary': '#e5484d',
}

def visibility(hide, which):
    # hidden glyphs keep the layout but produce no ink, so title / artist rows can be measured separately
    return '' if hide != which else ' style="visibility:hidden"'

def html(css, hover=True, lyric_on=False, hide=None):
    state = ('--dshm-playbar-ui-opacity:1;--dshm-playbar-ui-events:auto;--dshm-playbar-lyric-visibility:hidden;--dshm-playbar-ui-transition:none;'
             if hover else '')
    cover = 'background:linear-gradient(135deg,#9db4c8,#4d6a82)'
    return f'''<!doctype html><meta charset="utf-8"><style>
:root{{{';'.join(f'{k}:{v}' for k,v in TOKENS.items())}}}
html,body{{margin:0;background:#eef0ff;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Helvetica Neue",sans-serif;}}
{css}
/* harness: fixed panel height, bar pinned to the bottom like the real panel, entrance animation off */
.dshm-panel{{--dshm-pad:24px;width:1200px;height:120px;}}
.dshm-playbar{{animation:none!important;}}
</style>
<div class="dshm-panel"><div style="flex:1"></div><footer class="dshm-playbar{' dshm-playbar-lyric-on' if lyric_on else ''}" style="{state}" role="region">
  <div class="dshm-playbar-info">
    <div class="dshm-cover" style="width:40px;height:40px;{cover}"></div>
    <div class="dshm-playbar-text">
      <button type="button" class="dshm-playbar-title"{visibility(hide, 'title')}>You Are Wind</button>
      <button type="button" class="dshm-playbar-artist"{visibility(hide, 'artist')}>阿摩司</button>
    </div>
  </div>
  <button type="button" class="dshm-playbar-lyric"><span class="dshm-playbar-lyric-lines"><span class="dshm-playbar-lyric-line dshm-playbar-lyric-prev">prev line</span><span class="dshm-playbar-lyric-line dshm-playbar-lyric-current">current line of lyric</span><span class="dshm-playbar-lyric-line dshm-playbar-lyric-next">next line</span></span></button>
  <div class="dshm-playbar-progress"><span style="width:40%"></span></div>
  <div class="dshm-playbar-ui">
    <div class="dshm-playbar-controls"><button class="dshm-iconbtn">⏮</button><button class="dshm-playbar-play">▶</button><button class="dshm-iconbtn">⏭</button></div>
    <div class="dshm-playbar-seek"><span class="dshm-time">1:02</span><div class="dshm-slider" role="slider"><div class="dshm-slider-track"></div><div class="dshm-slider-thumb"></div></div><span class="dshm-time">-2:58</span></div>
    <div class="dshm-playbar-side"><button class="dshm-iconbtn">♥</button><button class="dshm-iconbtn">👎</button><button class="dshm-iconbtn">⇄</button><button class="dshm-iconbtn">▣</button></div>
  </div>
</footer></div>'''

def shot(name, h):
    p = f'/tmp/dshm-bar-{name}.html'
    open(p, 'w', encoding='utf-8').write(h)
    png = f'/tmp/dshm-bar-{name}.png'
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--virtual-time-budget=3000',
                    '--window-size=1260,120', f'--screenshot={png}', 'file://' + p], capture_output=True, check=True, timeout=60)
    return png

PANEL_PX = 1200 * 2   # .dshm-panel width in the harness, at DPR 2

def measure(png):
    a = np.asarray(Image.open(png).convert('RGB')).astype(int)
    H, W, _ = a.shape
    # play bar band: rows whose colour differs from the page background (#eef0ff) at x=W-4
    border = np.array([0xdf, 0xe3, 0xea]); col = np.abs(a[:, PANEL_PX - 10] - border).sum(axis=1) < 12   # inside the panel's right padding
    ys = np.where(col)[0]; bar_top = int(ys.min()); bar_bot = H - 1
    # cover: strongly saturated / dark block on the left
    sat = (a.max(axis=2) - a.min(axis=2)) > 25
    cov = sat
    cov[:, :20] = False; cov[:, 140:] = False   # cover sits at pad 24px -> cols 48..128; text starts at 144
    cov[:bar_top + 8] = False; cov[bar_bot - 7:] = False   # skip the 2px progress line at the bar bottom
    ys2 = np.where(cov.any(axis=1))[0]; xs2 = np.where(cov.any(axis=0))[0]
    # restrict to the bar band
    inband = cov[bar_top:bar_bot+1]
    ys2 = np.where(inband.any(axis=1))[0] + bar_top; xs2 = np.where(inband.any(axis=0))[0]
    c_top, c_bot, c_left, c_right = ys2.min(), ys2.max(), xs2.min(), xs2.max()
    # text: pixels darker than bar bg to the right of the cover, inside the band
    bg = a[bar_top+4, PANEL_PX - 10]
    tx = (np.abs(a - bg).sum(axis=2) > 60)
    tx[:, :c_right + 6] = False
    tx[:, (24 + 200) * 2:] = False   # only the info column (pad 24px + --dshm-playbar-info-width max 200px); controls/lyric sit to its right
    tx[:bar_top + 4] = False; tx[bar_bot - 5:] = False   # skip the top border and the 2px progress line
    ys3 = np.where(tx.any(axis=1))[0]
    text = (int(ys3.min()), int(ys3.max())) if len(ys3) else None
    return dict(bar=(int(bar_top), int(bar_bot)), cover=(int(c_top), int(c_bot), int(c_left), int(c_right)), text=text)

def report(label, png_title, png_artist):
    mt, ma = measure(png_title), measure(png_artist)
    ct, cb = mt['cover'][0], mt['cover'][1]; assert ma['cover'] == mt['cover']
    cc = (ct + cb) / 2
    print(f'== {label}')
    print(f'  bar rows {mt["bar"]}   cover rows {ct}-{cb} ({(cb-ct+1)/2:.0f} css incl. 1px border)   png: {png_title}')
    for name, m in (('title ', mt), ('artist', ma)):
        if m['text'] is None: print(f'  {name} not visible in this state'); continue
        g0, g1 = m['text']
        print(f'  {name} glyph rows {g0}-{g1} ({(g1-g0+1)/2:.1f} css tall): {g0-ct:+d}px / {g1-cb:+d}px vs cover top/bottom, centre {((g0+g1)/2 - cc)/2:+.1f} css from cover centre')
    if mt['text'] is not None and ma['text'] is not None:
        t0, t1 = mt['text']; a0, a1 = ma['text']
        print(f'  pair block {t0}-{a1}: top {t0-ct:+d}px / bottom {a1-cb:+d}px vs cover, centre {((t0+a1)/2 - cc)/2:+.1f} css from cover centre, gap title->artist {a0-t1-1}px')

if __name__ == '__main__':
    after_css = css_from(open(SRC, encoding='utf-8').read())
    before_css = read_head_css()
    variants = [('before-hover', before_css, dict(hover=True)), ('after-hover', after_css, dict(hover=True)),
                ('after-rest-lyric', after_css, dict(hover=False, lyric_on=True)), ('before-rest-lyric', before_css, dict(hover=False, lyric_on=True))]
    for name, css, kw in variants:
        png_t = shot(name + '-t', html(css, hide='artist', **kw))
        png_a = shot(name + '-a', html(css, hide='title', **kw))
        shot(name, html(css, **kw))   # combined picture for eyeballing: /tmp/dshm-bar-<variant>.png
        report(name, png_t, png_a)
