/* 图标资源冒烟：node --test tests/icon-asset-test.mjs
 * 钉住 bundle/icon.png 的「挖空已填」：肚皮 / 耳罩内圈 / 左耳罩内侧原本是透明挖空（靠亮底透出白），暗色主题下透出深底
 * 成了黑肚皮；scripts/icon-fill-holes.py 把它们填成 #eef3ff。这里解码 PNG 复算一遍：
 *   - 任何「身体部位」的内部透明块都不许再出现（≥ 20 px 且外接框短边 ≥ 4 的块只能在头顶以上——那是头带下透气的缝）；
 *   - 头带下的缝必须还是透明（负空间不填，不然暗底上头带下面一块白斑）；
 *   - 肚皮中心就是不透明的填充色。
 * 换新图标后先跑 scripts/icon-fill-holes.py 再跑这里。 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inflateSync } from 'node:zlib'

const buf = await readFile(new URL('../bundle/icon.png', import.meta.url))
const FILL = [0xee, 0xf3, 0xff]
const MIN_PX = 20
const MIN_SIDE = 4
const NEGATIVE_SPACE_ABOVE = 0.41

/* --- 最小 PNG 解码：只认 8-bit RGBA 非隔行（图标一直就是这个格式，别的格式直接判失败） --- */
function decodeRgba(b) {
  assert.ok(b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a, 'PNG 签名')
  let off = 8
  let ihdr = null
  const idat = []
  while (off + 12 <= b.length) {
    const len = b.readUInt32BE(off)
    const type = b.toString('latin1', off + 4, off + 8)
    const data = b.subarray(off + 8, off + 8 + len)
    if (type === 'IHDR') ihdr = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), bitDepth: data[8], colorType: data[9], interlace: data[12] }
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    off += 12 + len
  }
  assert.ok(ihdr && ihdr.width > 0 && ihdr.height > 0, 'IHDR')
  assert.deepEqual([ihdr.bitDepth, ihdr.colorType, ihdr.interlace], [8, 6, 0], '只支持 8-bit RGBA 非隔行')
  const { width: w, height: h } = ihdr
  const stride = w * 4
  const raw = inflateSync(Buffer.concat(idat))
  assert.ok(raw.length >= h * (stride + 1), 'IDAT 长度')
  const out = Buffer.alloc(h * stride)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const cur = Buffer.alloc(stride)
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? cur[i - 4] : 0
      const up = prev[i]
      const c = i >= 4 ? prev[i - 4] : 0
      let v = line[i]
      if (filter === 1) v += a
      else if (filter === 2) v += up
      else if (filter === 3) v += (a + up) >> 1
      else if (filter === 4) {
        const p = a + up - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - up)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c
      } else assert.equal(filter, 0, '未知行过滤器')
      cur[i] = v & 255
    }
    cur.copy(out, y * stride)
    prev = cur
  }
  return { w, h, px: out }
}

/* --- 4 邻域 BFS：从四边的透明像素出发能长到的 = 外部；长不到的透明区域 = 内部挖空 --- */
const { w, h, px } = decodeRgba(buf)
assert.deepEqual([w, h], [256, 256], '图标尺寸 256 × 256')
const alpha = (x, y) => px[y * w * 4 + x * 4 + 3]
const clear = new Uint8Array(w * h)
for (let i = 0; i < w * h; i++) clear[i] = px[i * 4 + 3] === 0 ? 1 : 0
const seen = new Uint8Array(w * h)
const stack = []
for (let x = 0; x < w; x++) for (const y of [0, h - 1]) if (clear[x + y * w]) { seen[x + y * w] = 1; stack.push(x + y * w) }
for (let y = 0; y < h; y++) for (const x of [0, w - 1]) if (clear[x + y * w] && !seen[x + y * w]) { seen[x + y * w] = 1; stack.push(x + y * w) }
while (stack.length) {
  const i = stack.pop()
  const x = i % w
  const y = (i / w) | 0
  for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
    const j = nx + ny * w
    if (clear[j] && !seen[j]) { seen[j] = 1; stack.push(j) }
  }
}
/* 内部挖空的连通块 */
const comps = []
const holeVisited = new Uint8Array(w * h)
for (let i = 0; i < w * h; i++) {
  if (!clear[i] || seen[i] || holeVisited[i]) continue
  const queue = [i]
  holeVisited[i] = 1
  let n = 0
  let x0 = w
  let x1 = -1
  let y0 = h
  let y1 = -1
  while (queue.length) {
    const j = queue.pop()
    const x = j % w
    const y = (j / w) | 0
    n++
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      const k = nx + ny * w
      if (clear[k] && !seen[k] && !holeVisited[k]) { holeVisited[k] = 1; queue.push(k) }
    }
  }
  comps.push({ n, x0, x1, y0, y1 })
}
const body = comps.filter((c) => c.n >= MIN_PX && Math.min(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1) >= MIN_SIDE)
const bodyHoles = body.filter((c) => (c.y0 + c.y1) / 2 >= h * NEGATIVE_SPACE_ABOVE)
const gaps = body.filter((c) => (c.y0 + c.y1) / 2 < h * NEGATIVE_SPACE_ABOVE)

assert.equal(bodyHoles.length, 0, '身体部位的透明挖空必须已填（肚皮 / 耳罩内圈 / 左耳罩内侧）：' + JSON.stringify(bodyHoles))
assert.ok(gaps.some((c) => c.n >= 400), '头带下透气的缝应保持透明（负空间，≥ 400 px）：' + JSON.stringify(gaps))
assert.ok(comps.filter((c) => !(c.n >= MIN_PX && Math.min(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1) >= MIN_SIDE)).length > 0, '描边 / 填充之间的 1–2 px 细缝保持透明')

/* 肚皮中心：不透明、就是填充色 */
const belly = [...px.subarray((175 * w + 100) * 4, (175 * w + 100) * 4 + 4)]
assert.deepEqual(belly, [...FILL, 255], '肚皮中心 (100,175) 应为不透明 #eef3ff')
/* 填充总量：肚皮 + 耳罩内圈等 ≈ 2.9k px，少于 2k 说明填漏了 */
let fillPx = 0
for (let i = 0; i < w * h; i++) if (px[i * 4] === FILL[0] && px[i * 4 + 1] === FILL[1] && px[i * 4 + 2] === FILL[2] && px[i * 4 + 3] === 255) fillPx++
assert.ok(fillPx >= 2000 && fillPx <= 3500, `填充色像素数应在 2000–3500，实际 ${fillPx}`)
/* 外部仍透明（图标外框没有被填成方块） */
assert.equal(alpha(5, 5), 0, '图标外部 (5,5) 应仍透明')
console.log(`icon.png ${w}×${h}：填充 ${fillPx} px；负空间缝 ${gaps.map((c) => c.n + 'px').join(' / ')}；细缝 ${comps.length - body.length} 块`)
