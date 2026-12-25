#!/usr/bin/env node
/**
 * 生成 / 校验「汉字 → 拼音首字母」表（§3.12 拼音搜索）。
 *
 * panel 用运行时依赖 pinyin-pro 现算；这里零运行时依赖，改成构建期算一次、把结果提交进仓：
 *   bundle/host/pinyin-table.js   数据：PINYIN_INITIALS（基本区 U+4E00–U+9FA5，每字一个字母）+ PINYIN_ALT（多音字的其它首字母）
 *   bundle/host/pinyin.js         匹配函数：`pinyin-core` 标记之间是核心
 *   client/03-helpers.js & bundle/client/index.js `pinyin-table` 标记之间 = 同一份数据 + 同一段核心（浏览器侧的四处曲库过滤要用）
 *
 * 用法：
 *   node scripts/build-pinyin-table.mjs           重写上面几处（能加载到 pinyin-pro 就连表一起重算，否则沿用仓库里的表）
 *   node scripts/build-pinyin-table.mjs --check   只校验：主机表、client/03-helpers.js 与 bundle/client/index.js 逐字节一致（不需要 pinyin-pro）
 *
 * pinyin-pro 只在这一步用（3.29.5，MIT），不是运行时依赖，也没写进任何 package.json——
 * 本机 `npm i --no-save pinyin-pro`，或者用本地克隆 dsh-music-panel 里装好的那份。
 */
import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const hostTableFile = join(repo, 'bundle/host/pinyin-table.js')
const hostCoreFile = join(repo, 'bundle/host/pinyin.js')
const clientSourceFile = join(repo, 'client/03-helpers.js')
const clientFile = join(repo, 'bundle/client/index.js')
const checkOnly = process.argv.includes('--check')

const BASE = 0x4E00
const END = 0x9FA5
const ROW = 512 /* 数据每行的字数 */
const ALT_ROW = 10 /* 多音字表每行几条 */

function fail(msg) {
  console.error(`build-pinyin-table: ${msg}`)
  process.exit(1)
}

/** 加载 pinyin-pro：先按正常依赖找，再用本地克隆 dsh-music-panel 里那份；都没有返回 null。返回的是 pinyin() 本身 */
async function loadPinyin() {
  const pick = (mod) => (mod && (mod.pinyin || (mod.default && mod.default.pinyin))) || null
  try {
    return pick(await import('pinyin-pro'))
  } catch { /* 没装在本仓库 */ }
  try {
    const require = createRequire(pathToFileURL(join(repo, 'dsh-music-panel/package.json')))
    return pick(require('pinyin-pro'))
  } catch { /* 没有本地克隆 */ }
  return null
}

/** 从 pinyin-pro 算两张表：常用读音的首字母一位；其它读音的首字母（去重、不算常用那位）另记 */
function buildTable(pinyin) {
  const opts = { type: 'array', pattern: 'first', toneType: 'none', multiple: true }
  let initials = ''
  const alt = []
  for (let code = BASE; code <= END; code++) {
    const readings = pinyin(String.fromCodePoint(code), opts)
    const common = Array.isArray(readings) && /^[a-z]$/.test(readings[0]) ? readings[0] : '*'
    initials += common
    const others = [...new Set(readings.filter((r) => /^[a-z]$/.test(r) && r !== common))].join('')
    if (others) alt.push([code, others])
  }
  return { initials, alt }
}

const indentLines = (text, indent) => text.split('\n').map((l) => (l ? indent + l : '')).join('\n')

function renderInitials(initials, indent, exported) {
  const lines = [`${indent}${exported ? 'export ' : ''}const PINYIN_INITIALS =`]
  for (let i = 0; i < initials.length; i += ROW) {
    lines.push(`${indent}  '${initials.slice(i, i + ROW)}'${i + ROW >= initials.length ? ';' : ' +'}`)
  }
  return lines.join('\n')
}

function renderAlt(alt, indent, exported) {
  const lines = [`${indent}${exported ? 'export ' : ''}const PINYIN_ALT = {`]
  for (let i = 0; i < alt.length; i += ALT_ROW) {
    const row = alt.slice(i, i + ALT_ROW).map(([code, s]) => `0x${code.toString(16)}: '${s}'`).join(', ')
    lines.push(`${indent}  ${row}${i + ALT_ROW >= alt.length ? '' : ','}`)
  }
  lines.push(`${indent}};`)
  return lines.join('\n')
}

function renderHostTable(table) {
  return [
    '/** 汉字 → 拼音首字母表（§3.12 拼音搜索专用，绝不改写展示文本）。',
    ' * 由 scripts/build-pinyin-table.mjs 生成，别手改（数据源 pinyin-pro 3.29.5，MIT，只在构建期用一次）。',
    ' * 客户端 bundle/client/index.js 的 pinyin-table 标记之间嵌的是同一份数据，--check 会比对两边。',
    ' *',
    ` * PINYIN_INITIALS：基本区 U+4E00–U+9FA5 共 ${table.initials.length} 个字按码位排成一条字符串，每字一个字母 = 常用读音的首字母；`,
    " * 查不到读音的字用 '*'。",
    ' * PINYIN_ALT：多音字的其它读音的首字母（键 = 码点，值 = 字母串；常用读音不重复记）。',
    ' */',
    '',
    renderInitials(table.initials, '', true),
    renderAlt(table.alt, '', true),
    '',
  ].join('\n')
}

function renderClientBlock(table) {
  const core = readFileSync(hostCoreFile, 'utf8')
  const start = core.indexOf('/* pinyin-core:start */')
  const end = core.indexOf('/* pinyin-core:end */')
  if (start < 0 || end < 0 || end < start) fail(`${hostCoreFile} 里找不到成对的 pinyin-core 标记`)
  const body = core
    .slice(start + '/* pinyin-core:start */'.length, end)
    .split('\n')
    .map((l) => l.replace(/^export /, ''))
    .join('\n')
    .replace(/^\n+|\s+$/g, '')
  if (!/function queryMatcher\(/.test(body)) fail('pinyin-core 标记之间没看到 queryMatcher')
  return [
    '    /* ── §3.12 拼音首字母（搜索专用，不改展示文本）── pinyin-table:start',
    '     * 数据和匹配函数与主机 bundle/host/pinyin-table.js、pinyin.js 是同一份，由 scripts/build-pinyin-table.mjs 写进来：',
    '     * 别手改（--check 会比对两边）。全拼不做：表太大，不往浏览器发。 */',
    renderInitials(table.initials, '    ', false),
    renderAlt(table.alt, '    ', false),
    '',
    indentLines(body, '    '),
    '    /* pinyin-table:end */',
  ].join('\n')
}

/** 把客户端文件里标记之间的内容换成 block；标记不在就报错 */
function patchClientFile(targetFile, block) {
  const src = readFileSync(targetFile, 'utf8')
  const open = src.indexOf('pinyin-table:start')
  const close = src.indexOf('pinyin-table:end')
  if (open < 0 || close < 0 || close < open) fail(`${targetFile} 里找不到成对的 pinyin-table 标记`)
  const lineStart = src.lastIndexOf('\n', open) + 1
  const lineEnd = src.indexOf('\n', close)
  return src.slice(0, lineStart) + block + (lineEnd < 0 ? '' : src.slice(lineEnd))
}

const currentText = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null)

function writeIfChanged(file, text) {
  const old = currentText(file)
  if (old === text) return false
  writeFileSync(file, text)
  return true
}

const main = async () => {
  let table
  let how
  const pinyin = checkOnly ? null : await loadPinyin()
  if (pinyin) {
    table = buildTable(pinyin)
    how = `已用 pinyin-pro 重算：${table.initials.length} 字，多音字 ${table.alt.length} 个`
  } else {
    const mod = await import(pathToFileURL(hostTableFile).href)
    const initials = String(mod.PINYIN_INITIALS || '')
    if (initials.length !== END - BASE + 1) fail(`仓库里的 PINYIN_INITIALS 长度不对（${initials.length}），需要 pinyin-pro 重新生成`)
    table = { initials, alt: Object.entries(mod.PINYIN_ALT || {}).map(([k, v]) => [Number(k), String(v)]) }
    how = checkOnly ? `按仓库里的表校验：${table.initials.length} 字，多音字 ${table.alt.length} 个` : `沿用仓库里的表（没加载到 pinyin-pro，表没重算）`
  }
  const clientBlock = renderClientBlock(table)
  const outputs = [
    [hostTableFile, renderHostTable(table)],
    [clientSourceFile, patchClientFile(clientSourceFile, clientBlock)],
    [clientFile, patchClientFile(clientFile, clientBlock)],
  ]
  const changed = outputs.filter(([file, text]) => currentText(file) !== text).map(([file]) => file)
  if (checkOnly) {
    if (changed.length) fail(`下面这些文件和应由表渲染出来的样子不一致，运行 node scripts/build-pinyin-table.mjs 重写：\n  ${changed.join('\n  ')}`)
    console.log(`build-pinyin-table: ${how}；主机表与客户端源码/产物一致`)
    return
  }
  for (const [file, text] of outputs) writeIfChanged(file, text)
  console.log(`build-pinyin-table: ${how}；${changed.length ? '已更新 ' + changed.join('、') : '四处本来就是最新的'}`)
}

main().catch((err) => fail(err && err.stack ? err.stack : String(err)))
