#!/usr/bin/env node
/**
 * 将 `client/` 下的源码模块确定性组装为单文件分发产物 `bundle/client/index.js`。
 *
 * 设计约束：
 * - DSH 插件机制只认 `bundle/client/index.js` 单文件 UMD（package.json `exports["./client"]`），
 *   因此这里不做运行时分包、不引入第三方打包器——只用零依赖 Node 脚本按显式清单拼接。
 * - `client/05-styles.css` 以原生 CSS 维护，构建时校验不含未转义反引号 / `${` 并自动包入 `const CSS = \`...\`;`。
 * - `node scripts/build-client.mjs --check` 已接入 `scripts/verify-all.mjs`，确保源码与产物严格同步。
 *
 * 用法：
 *   node scripts/build-client.mjs          # 重建 bundle/client/index.js
 *   node scripts/build-client.mjs --check  # 校验产物与源码逐字节一致（且 client/ 无漏登文件）
 *   node scripts/build-client.mjs --sizes  # 输出各模块体积账本
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const clientSrcDir = join(repo, 'client')
const clientOutFile = join(repo, 'bundle', 'client', 'index.js')

export const CLIENT_PARTS = Object.freeze([
  { file: '00-prologue.js', label: '入口骨架与插件加载器注册' },
  { file: '01-locale-zh.js', label: '中文字典 zh' },
  { file: '02-locale-en.js', label: '英文字典 en' },
  { file: '03-helpers.js', label: '基础工具、简繁转换、拼音表与二维码' },
  { file: '04-icons.js', label: '手绘 SVG 图标集' },
  { file: '05-styles.css', label: '全局主题化 CSS 样式表', kind: 'css' },
  { file: '06-host-api.js', label: 'Host 同源 HTTP 客户端接口' },
  { file: '07-services-core.js', label: '曲库、元数据、推荐、下载、入库与歌单服务' },
  { file: '08-services-online.js', label: '喜欢/试听、三平台同步、在线歌单与平台推荐' },
  { file: '09-player.js', label: '响度均衡、均衡器、曲间衔接与播放器引擎' },
  { file: '10-ui-atoms.js', label: '共享基础组件、确认弹窗与封面取色' },
  { file: '11-companions.js', label: 'Logo、背景预设、独立小蓝鱼与天气系统' },
  { file: '12-settings.js', label: '设置五分栏与弹窗组件' },
  { file: '13-track-widgets.js', label: '滑条、空态、喜欢/本地下载标记与曲目行/卡' },
  { file: '14-view-library.js', label: 'ListBar、歌单页与曲库主视图' },
  { file: '15-view-now-and-reco.js', label: '正在播放页、推荐页与歌手页' },
  { file: '16-view-history-and-lyrics.js', label: '历史页、统计图表、耳朵年鉴与歌词面板' },
  { file: '17-panel-and-bars.js', label: 'MusicPanel 主壳、PlayBar、迷你条与下载浮层' },
  { file: '18-plugin-body.js', label: 'AI 点歌、错误边界、聊天栏组件与插件 apply()' },
])

const CSS_HEADER =
  '    /* ================================================================\n' +
  '     * 4. Styles — every color is a host theme token (--dsw-alias-*)\n' +
  '     * ================================================================ */\n' +
  '    const CSS = `\n'
const CSS_FOOTER = '`;\n\n'

function fail(msg) {
  console.error(`build-client: ${msg}`)
  process.exit(1)
}

export function assembleClient() {
  const registered = new Set(CLIENT_PARTS.map((p) => p.file))
  const diskFiles = readdirSync(clientSrcDir).filter((f) => !f.startsWith('.'))
  const unlisted = diskFiles.filter((f) => !registered.has(f))
  if (unlisted.length) {
    throw new Error(`client/ 下存在未登记进 CLIENT_PARTS 的文件：${unlisted.join(', ')}`)
  }

  const chunks = []
  const sizes = []
  for (const part of CLIENT_PARTS) {
    const abs = join(clientSrcDir, part.file)
    if (!existsSync(abs)) throw new Error(`缺少客户端源码模块：client/${part.file}`)
    const raw = readFileSync(abs, 'utf8')
    let emitted = raw
    if (part.kind === 'css') {
      if (raw.includes('`') || raw.includes('${')) {
        throw new Error(`client/${part.file} 禁止包含反引号或 "\${" 模板插值，以免破坏内联 CSS 字符串`)
      }
      /* 源码保留完整注释；分发产物剥离 CSS 块注释与行首尾空白，净省体积而不改任何规则字节 */
      const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.trim()).filter(Boolean).join('\n') + '\n'
      emitted = CSS_HEADER + stripped + CSS_FOOTER
    } else if (!emitted.endsWith('\n')) {
      emitted += '\n'
    }
    chunks.push(emitted)
    sizes.push({ file: part.file, label: part.label, bytes: Buffer.byteLength(raw, 'utf8') })
  }
  const code = chunks.join('')
  return { code, sizes, totalBytes: Buffer.byteLength(code, 'utf8') }
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isCli) {
  const checkOnly = process.argv.includes('--check')
  const showSizes = process.argv.includes('--sizes')
  let built
  try {
    built = assembleClient()
  } catch (err) {
    fail(err.message)
  }

  const existing = existsSync(clientOutFile) ? readFileSync(clientOutFile, 'utf8') : null
  if (showSizes) {
    const fmtKb = (b) => `${(b / 1024).toFixed(1)} KB`.padStart(8)
    for (const s of built.sizes) {
      const pct = ((s.bytes / built.totalBytes) * 100).toFixed(1).padStart(4)
      console.log(`  ${s.file.padEnd(32)} ${fmtKb(s.bytes)}  (${pct}%)  ${s.label}`)
    }
    console.log(`  ${'TOTAL (bundle/client/index.js)'.padEnd(32)} ${fmtKb(built.totalBytes)}`)
  }

  if (checkOnly) {
    if (existing !== built.code) {
      fail('bundle/client/index.js 与 client/ 源码不一致，请运行 `node scripts/build-client.mjs` 重新组装')
    }
    console.log(`build-client: ${built.sizes.length} 个模块 → bundle/client/index.js 校验通过（${(built.totalBytes / 1024).toFixed(1)} KB）`)
  } else if (existing === built.code) {
    console.log(`build-client: bundle/client/index.js 已是最新（${(built.totalBytes / 1024).toFixed(1)} KB）`)
  } else {
    writeFileSync(clientOutFile, built.code, 'utf8')
    const prevKb = existing ? (Buffer.byteLength(existing, 'utf8') / 1024).toFixed(1) : '0.0'
    console.log(`build-client: 已重新生成 bundle/client/index.js（${prevKb} KB → ${(built.totalBytes / 1024).toFixed(1)} KB）`)
  }
}
