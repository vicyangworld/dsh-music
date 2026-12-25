/**
 * 客户端字典与 t('...') 引用完整性校验（迁自并替代原过时脚本 tests/s4-d1d2-retest.mjs）。
 *
 * 确认两点：
 * 1) 客户端中每处独立 t('key') 调用在 zh / en 两个字典里都有定义（不暴露原始键名）；
 * 2) zh 与 en 字典键集合完全对称，且无重复键遮蔽。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const clientSrc = readFileSync(join(repo, 'bundle', 'client', 'index.js'), 'utf8')

function sliceObjectLiteral(source, startMarker) {
  const at = source.indexOf(startMarker)
  assert.ok(at >= 0, `未找到 ${startMarker}`)
  const open = source.indexOf('{', at)
  let depth = 0
  let inStr = null
  let esc = false
  for (let i = open; i < source.length; i++) {
    const c = source[i]
    if (inStr) {
      if (esc) { esc = false; continue }
      if (c === '\\') { esc = true; continue }
      if (c === inStr) inStr = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') { inStr = c; continue }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return source.slice(open, i + 1)
    }
  }
  throw new Error(`${startMarker} 对象未闭合`)
}

function findDuplicateKeys(objLiteral) {
  const seen = new Set()
  const dups = []
  for (const m of objLiteral.matchAll(/^[ \t]*(\w+)\s*:/gm)) {
    if (seen.has(m[1])) dups.push(m[1])
    seen.add(m[1])
  }
  return dups
}

test('客户端 zh/en 字典对称、无重复键，且全部 t(...) 调用键齐全', () => {
  const zhLit = sliceObjectLiteral(clientSrc, 'const zh = {')
  const enLit = sliceObjectLiteral(clientSrc, 'const en = {')

  assert.deepEqual(findDuplicateKeys(zhLit), [], 'zh 字典不得有重复键')
  assert.deepEqual(findDuplicateKeys(enLit), [], 'en 字典不得有重复键')

  const zh = vm.runInNewContext(`(${zhLit})`)
  const en = vm.runInNewContext(`(${enLit})`)

  const onlyZh = Object.keys(zh).filter((k) => !(k in en))
  const onlyEn = Object.keys(en).filter((k) => !(k in zh))
  assert.deepEqual(onlyZh, [], 'zh 有而 en 缺失的键')
  assert.deepEqual(onlyEn, [], 'en 有而 zh 缺失的键')

  const used = new Set()
  for (const m of clientSrc.matchAll(/(?:^|[^A-Za-z0-9_$.])t\('([^']+)'\)/g)) {
    used.add(m[1])
  }
  const missZh = [...used].filter((k) => !(k in zh))
  const missEn = [...used].filter((k) => !(k in en))
  assert.deepEqual(missZh, [], 't(...) 在 zh 字典中缺键')
  assert.deepEqual(missEn, [], 't(...) 在 en 字典中缺键')

  assert.equal(zh.recoSimilar, '相近')
  assert.equal(en.recoSimilar, 'Similar')
  assert.equal(zh.recoExplore, '强制探索')
  assert.equal(en.recoExplore, 'Forced exploration')
})
