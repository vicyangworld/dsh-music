#!/usr/bin/env python3
"""把 bundle/icon.png 里「被轮廓包住的透明挖空」填成浅色，让小蓝鱼在任何底色上都和亮色下一样完整。

为什么要这一步：图标是按亮底设计的——肚皮、耳罩内圈、左耳罩内侧都是透明挖空，靠背景透出「白」。
亮色主题下看不出区别；盖在暗色主题上透出的就是深底，肚皮成了黑肚皮，眼睛也只剩高光点。
这不是 CSS 滤镜能补的（没有像素的地方什么滤镜都填不上），只能在资源本体补。

规则（只动「角色的白色部位」，不动负空间）：
  - 从图像四边的透明像素出发洪水填充（4 邻域）→ 能长到的算「外部」，长不到的透明区域才是「内部挖空」；
  - 内部挖空里：≥ 20 px 且外接框短边 ≥ 4 px 的块才填（1–2 px 的细缝是描边和填充没完全重叠的矢量导出残留，保持透明，
    否则暗底上轮廓内侧会多一圈亮细线）；
  - 中心在头顶以上（y < 高 × 0.41）的大块是头带和头顶之间透气的缝——负空间，保持透明；
  - 其余（肚皮 / 耳罩内圈 / 左耳罩内侧）填 #eef3ff（像素动效调色板 PIXEL_PAL 的 w 白），再用非预乘 over 合成
    把原图叠上去，半透明边缘像素得到正确的「轮廓压在白上」抗锯齿。
输出仍是 8-bit RGBA 非隔行 PNG（和原图同一格式；tests/icon-asset-test.mjs 会钉住「挖空已填」这件事）。

用法：python3 scripts/icon-fill-holes.py bundle/icon.png bundle/icon.png
依赖 numpy + Pillow（DSH 自带运行时的 python 两者都有）。换新图标后重跑一次即可。
"""
import os
import sys

import numpy as np
from PIL import Image

FILL = (0xEE, 0xF3, 0xFF)
MIN_PX = 20
MIN_SIDE = 4
NEGATIVE_SPACE_ABOVE = 0.41  # 占高度的比例：中心高于此线的内部大块 = 头带下的缝


def exterior(alpha):
    """与图像边缘 4 邻域连通的全透明像素。从四边起种，迭代生长到收敛。"""
    free = alpha == 0
    h, w = alpha.shape
    ext = free.copy()
    ext[1:-1, 1:-1] = False
    for _ in range(4 * max(h, w)):
        grown = ext.copy()
        grown[1:, :] |= ext[:-1, :]
        grown[:-1, :] |= ext[1:, :]
        grown[:, 1:] |= ext[:, :-1]
        grown[:, :-1] |= ext[:, 1:]
        grown &= free
        if np.array_equal(grown, ext):
            break
        ext = grown
    return ext


def components(mask):
    """4 邻域连通块：最大值传播到收敛，返回每个块的像素数与外接框。"""
    h, w = mask.shape
    lab = np.where(mask, np.arange(mask.size).reshape(h, w) + 1, 0).astype(np.int64)
    for _ in range(4 * max(h, w)):
        grown = lab.copy()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            neighbour = np.zeros_like(lab)
            neighbour[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)] = \
                lab[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)]
            grown = np.where(mask & (neighbour > 0), np.maximum(grown, neighbour), grown)
        if np.array_equal(grown, lab):
            break
        lab = grown
    out = []
    for ident in np.unique(lab[mask]):
        ys, xs = np.where(lab == ident)
        out.append((ident, int(len(ys)), int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())))
    return lab, out


def fill(src_path, dst_path):
    src = np.asarray(Image.open(src_path).convert("RGBA")).astype(np.float64)
    alpha = src[..., 3]
    h, w = alpha.shape
    holes = (alpha == 0) & ~exterior(alpha)
    lab, comps = components(holes)
    keep = np.zeros_like(holes)
    filled, skipped = [], []
    for ident, n, x0, x1, y0, y1 in sorted(comps, key=lambda c: -c[1]):
        if n >= MIN_PX and min(x1 - x0 + 1, y1 - y0 + 1) >= MIN_SIDE:
            if (y0 + y1) / 2 < h * NEGATIVE_SPACE_ABOVE:
                skipped.append(("头带下的缝", n, x0, x1, y0, y1))
                continue
            keep |= lab == ident
            filled.append((n, x0, x1, y0, y1))
    layer = np.zeros((h, w, 4))
    layer[keep] = (*FILL, 255)
    sa = src[..., 3:4] / 255
    la = layer[..., 3:4] / 255
    out_a = sa + la * (1 - sa)
    out_rgb = np.where(out_a > 0, (src[..., :3] * sa + layer[..., :3] * la * (1 - sa)) / np.maximum(out_a, 1e-9), 0)
    out = np.concatenate([out_rgb, out_a * 255], -1).round().clip(0, 255).astype(np.uint8)
    Image.fromarray(out, "RGBA").save(dst_path, optimize=True)
    print(f"{src_path} → {dst_path}  {os.path.getsize(dst_path)} bytes")
    for n, x0, x1, y0, y1 in filled:
        print(f"  填 {n:5d} px  x{x0}-{x1} y{y0}-{y1}")
    for name, n, x0, x1, y0, y1 in skipped:
        print(f"  留作负空间（{name}）{n} px  x{x0}-{x1} y{y0}-{y1}")
    print(f"  细缝（< {MIN_PX} px 或短边 < {MIN_SIDE}）保持透明：{sum(c[1] for c in comps) - sum(f[0] for f in filled) - sum(s[1] for s in skipped)} px")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__.strip().splitlines()[-1])
    fill(sys.argv[1], sys.argv[2])
