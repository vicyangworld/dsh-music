/** 借鉴清单 §4.6 的第一颗哨兵：客户端入口体积预算。
 *
 * 客户端是一个没有构建、没有分包的单文件（bundle/client/index.js），整份都在启动路径上——体积只会涨不会掉。
 * panel 用 test/client/client-chunks.test.mjs 把「入口不超过预算」钉成断言防回弹；这里同样只钉一个上限：
 * 超了要么减代码，要么有意识地调高预算（在提交说明里写清为什么）。
 * 第二颗哨兵（播放状态单一事实源）按清单的结论是「不预先重构」，所以没有对应的测试。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const entry = join(repo, 'bundle', 'client', 'index.js')

/** 预算 1.40 MiB。2026-12-11 落地借鉴清单那 23 条之后实测 1,144,133 字节（约 1,117 KB），当时预算 1.25 MiB、留约 15% 余量。
 * 2026-12-12 从 1.25 MiB 调高：收听统计「图表」模式的七张图是手写的 SVG / DOM，不引图表库，自己占约 58 KB；
 * 2026-12-13 落地微信群入口与「平台推荐」独立分区/平台切换后，实测 1,333,865 字节（约 1,303 KB），留约 6% 余量。
 * 2026-12-24 从 1.35 MiB 调高：耳朵年鉴（听歌报告）的故事层——SVG 卡片模板（12 类卡 × 两种皮肤、封面拼贴、取色调色板、
 * 读数列）、中英字典 80 余键、导出 / 先猜后揭 / 年度歌单——一版实测就到 1,413,426；二版把版式、取色、拼贴做对后约 1,423 KB。
 * 2026-12-24 三版（重做）：卡片从手拼坐标的 SVG 文本改成 HTML 书页（<svg><foreignObject> 里自带 <style>），入口收成历史页一行「册子」+ 首页季节上架，
 * 实测 1,440,192 B（+2.9 KB：书页样式随导出一起走；省下了二版的 wrapText / clipText / 读数列模板）。预算不动，剩约 27 KB。
 * 2026-12-25 从 1.40 调高到 1.41 MiB：面板天气两步——十种场景各有的主特征（云团 / 雾带 / 月牙星点 / 闪电 / 朝暮地平线，+8.0 KB，当时仍在 1.40 内，剩 62 B）、
 * 以及「音乐感知」（封面冷暖调粒子颜色、响度力度调粒子大小与浓淡、播放栏一侧升起的一层封面色柔光，+3.4 KB）。§9.5 列的腾地方案（年鉴脚注合并，约 1.5 KB）不够且属年鉴自己的地盘，不替它动。
 * 2026-12-25 从 1.41 调高到 1.44 MiB（1,510,000 B）：把小蓝鱼从背景水印拆成独立动态视觉元素，且原画风与像素风共享同一物理状态机、尺寸、浅/暗双调色板、点击互动与耳机积雪
 * （手写还原 icon.png 的高清矢量小蓝鱼/跟班/音符/积雪绘制 + 像素风耳机与积雪独立层 + 角落陪伴层，实测 1,497,000 B / 1,462 KB）。
 * 2026-12-25 下调到 1.41 MiB（1,475,000 B）：彻底清退已隐藏的「晨雾唱片」主题分支（RecordStage/Disc/Sheet/Arc/ThemeChoices 与 .dshm-record* 样式及词典键，约省 45.6 KB），
 * 仅保留独立的背景预设 `vinyl`；同步修复 430px 窄屏 ListBar 与 PlayBar 换行/挤压问题，实测约 1,451 KB。
 * 2026-12-25 上调到 1,495,000 B（路线图第三期收官：新增单曲歌词偏移步进与 LRU 持久化、四端联动高亮、双语「译」开关与副行样式、正在播放窗台质感、
 * ITU-R BS.1770-4 K 加权响度均衡，以及耳朵年鉴 9:16/1:1 画幅导出与「那年今日」纸感书页卡片弹窗复用；实测 1,488,084 B ≈ 1,453 KB，仍低于曾用的 1,510,000 B 线）。
 * 2026-12-28 上调到 1,550,000 B（v0.9.0 四幕落地：Web Audio 程序化天气声场合成与响度退让 + 一键专注心流态 + 声音琥珀封存与展示架 + Mixtape 卡片与配方码编解码，实测约 1,491 KB）。
 * DSH 的客户端加载契约只认一个入口文件（package.json 的 exports["./client"]），拆不成按需加载的第二文件；
 * 再往上调之前先看 docs/品质与体验跃迁路线图.md 与 docs/耳朵年鉴-听歌报告设计方案.md §9.5。 */
const BUDGET_BYTES = 1550000
const kb = (n) => `${Math.round(n / 1024)} KB`

test('客户端入口体积在预算内（§4.6 哨兵）', (t) => {
  const size = statSync(entry).size
  t.diagnostic(`bundle/client/index.js ${kb(size)} / 预算 ${kb(BUDGET_BYTES)}（已用 ${Math.round((size / BUDGET_BYTES) * 100)}%）`)
  assert.ok(
    size <= BUDGET_BYTES,
    `客户端入口 ${kb(size)} 超过预算 ${kb(BUDGET_BYTES)}：减代码，或者有意识地调高 tests/client-size-budget.test.mjs 里的 BUDGET_BYTES 并在提交说明里写清原因`,
  )
})
