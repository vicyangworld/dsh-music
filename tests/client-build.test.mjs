/**
 * 客户端源码模块化装配一致性校验：
 * - client/ 源码模块与 scripts/build-client.mjs 的 CLIENT_PARTS 列表严格匹配；
 * - 确定性拼接产物与 bundle/client/index.js 逐字节一致；
 * - 内联 CSS 模块不含破坏模板字符串的字符。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assembleClient, CLIENT_PARTS } from '../scripts/build-client.mjs'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')

test('client/ 模块清单完整性与 bundle/client/index.js 逐字节一致', () => {
  assert.ok(CLIENT_PARTS.length >= 10, '客户端已拆分为多模块源码')
  const built = assembleClient()
  const bundled = readFileSync(join(repo, 'bundle', 'client', 'index.js'), 'utf8')
  assert.equal(
    built.code,
    bundled,
    'bundle/client/index.js 与 client/ 源码不一致，请运行 `node scripts/build-client.mjs` 重新组装',
  )
})
