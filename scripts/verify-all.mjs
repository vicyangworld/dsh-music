#!/usr/bin/env node
/**
 * 一键验证：`node scripts/verify-all.mjs [--quick] [--all] [--with-routes]`
 *
 * 仓库根没有 package.json（npm scripts 只存在于 bundle/），所以全量验证是一个独立脚本。
 * 把「验证」集中在这里，是为了让「验证过再存档」有唯一入口：AGENTS.md 里只写这一条命令。
 *
 * 三档步骤：
 *   默认跑  —— 不依赖环境、不吃本机数据、期望不过时的全部测试
 *   --all   —— 连「吃本机数据」（scan-test / v2b3 的断言跟着 ~/Music 漂移）
 *              「期望过时待更新」（s4-d1d2 / v5-d1）「需要跑起来的 DSH」也一起跑
 *   --quick —— 跳过最慢的三道（打包自检、冷装冒烟、面板渲染冒烟）
 *   --with-routes —— 额外跑 scripts/verify-routes.sh（默认连 127.0.0.1:53079）
 *
 * 任何一步非零退出即整体失败；末尾打印 通过 / 失败 / 跳过 汇总。
 */
import { spawnSync } from 'node:child_process'
import { readdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const quick = process.argv.includes('--quick')
const all = process.argv.includes('--all')
const withRoutes = process.argv.includes('--with-routes')

// 每步 = { name, cmd, args, slow?, data?, stale?, live? }；cmd 为 'node' 时统一补 npm 缓存目录（沙箱里 npm pack 要写 /tmp）
const env = { ...process.env, npm_config_cache: '/tmp/dshm-npm-cache', npm_config_logs_dir: '/tmp/dshm-npm-logs' }
const nodeTests = readdirSync(join(repo, 'tests')).filter((f) => f.endsWith('.test.mjs'))
  .map((f) => join('tests', f))

const steps = [
  // ---- 静态：入口语法 + 真实 import 图 ----
  { name: '语法检查（入口 / Host / Client）', cmd: 'node', args: ['--check', 'bundle/index.js', 'bundle/client/index.js'] },
  { name: 'import 图冒烟', cmd: 'node', args: ['scripts/import-smoke.mjs'] },
  { name: '拼音表一致性（build-pinyin-table --check）', cmd: 'node', args: ['scripts/build-pinyin-table.mjs', '--check'] }, /* §3.12：主机表与客户端内嵌块必须是同一份渲染结果 */

  // ---- node:test 套件 ----
  { name: `node --test tests/*.test.mjs（${nodeTests.length} 个文件）`, cmd: 'node', args: ['--test', ...nodeTests] },

  // ---- 独立测试脚本（各自 exit code）----
  ...['apple-sync-test', 'apple-sync-realfs-test', 'download-queue-test', 'download-service-client-test',
    'icon-asset-test', 'icon-route-test', 'ingest-test', 'match-test', 'source-scan-test', 'verify-rank-test',
  ].map((n) => ({ name: n, cmd: 'node', args: [join('tests', n + '.mjs')] })),
  ...['s3-test', 'stream-test', 'lyrics-pipeline-test', 'like-dislike-matrix-test',
    'v2b1-test', 'v2b2-test', 'v3b1-test', 'v5b1-test', 'v6b4-test',
    'v7b2-test', 'v7b2-starter-smoke', 'v8-taste-test',
  ].map((n) => ({ name: n, cmd: 'node', args: [join('scripts', n + '.mjs')] })),

  // ---- 吃本机数据 / 期望过时 / 需要活体 DSH：默认跳过，--all 才跑 ----
  { name: 'scan-test（断言跟着 ~/Music 漂移）', cmd: 'node', args: ['scripts/scan-test.mjs'], data: true },
  { name: 'v2b3-test（断言跟着 ~/Music 漂移）', cmd: 'node', args: ['scripts/v2b3-test.mjs'], data: true },
  { name: 's4-d1d2-retest（期望过时 + 需活体 DSH）', cmd: 'node', args: ['tests/s4-d1d2-retest.mjs'], stale: true, live: true },
  { name: 'v5-d1-playall-retest（期望过时：十三期已改随机起播语义）', cmd: 'node', args: ['tests/v5-d1-playall-retest.mjs'], stale: true },

  // ---- 最慢的三道：面板渲染冒烟、打包自检、冷装冒烟 ----
  { name: 'client-render-smoke', cmd: 'node', args: ['scripts/client-render-smoke.mjs'], slow: true },
  { name: 'packaging-check', cmd: 'node', args: ['tests/packaging-check.mjs'], slow: true },
  { name: 'cold-install-smoke', cmd: 'node', args: ['tests/cold-install-smoke.mjs'], slow: true, cold: true },
  { name: 'cold-start-audit（只审计不判失败）', cmd: 'node', args: ['tests/cold-start-audit.mjs'], slow: true, audit: true },

  // ---- 可选：需要跑起来的 DSH ----
  { name: 'verify-routes.sh（需要 DSH 在跑）', cmd: 'bash', args: ['scripts/verify-routes.sh'], live: true },
]

let pass = 0, fail = 0, skipped = 0
const failures = []
for (const step of steps) {
  const skip = (step.slow && quick) || (step.data && !all) || (step.stale && !all) || (step.live && !all && !withRoutes)
  if (skip) { console.log(`SKIP ${step.name}`); skipped++; continue }
  const label = step.name.padEnd(46, ' ')
  const t0 = Date.now()
  // cold-install-smoke 要一个「解包后的包根」：npm pack --pack-destination 到临时目录再解包（--quick 时跳过）
  let args = step.args
  if (step.cold) {
    const dir = mkdtempSync(join(tmpdir(), 'dshm-cold-'))
    const pack = spawnSync('npm', ['pack', '--pack-destination', dir, '--json'], { cwd: join(repo, 'bundle'), encoding: 'utf8', env })
    const file = JSON.parse(pack.stdout)[0]?.filename
    if (file) spawnSync('tar', ['xzf', join(dir, file), '-C', dir], { env })
    else { console.log(`FAIL ${label}（npm pack 失败）`); fail++; failures.push(step.name); continue }
    args = [...args, join(dir, 'package')]
  }
  const r = spawnSync(step.cmd, args, { cwd: repo, stdio: 'inherit', env, timeout: 10 * 60 * 1000 })
  const secs = ((Date.now() - t0) / 1000).toFixed(1)
  if (r.status === 0 || step.audit) { pass++; console.log(`OK   ${label} ${secs}s`) }
  else { fail++; failures.push(step.name); console.log(`FAIL ${label} ${secs}s (exit ${r.status})`) }
}

console.log(`\n${fail === 0 ? '全部通过' : '有失败'}：通过 ${pass} · 失败 ${fail} · 跳过 ${skipped}${all ? '' : '（--all 连本机数据 / 过时 / 活体步骤一起跑）'}`)
if (failures.length) console.log('失败步骤：\n  - ' + failures.join('\n  - '))
process.exit(fail === 0 ? 0 : 1)
