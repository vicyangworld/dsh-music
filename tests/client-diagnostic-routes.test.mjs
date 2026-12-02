import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { registerRoutes } from '../bundle/host/routes.js'

test('the diagnostic self-check flag is consumed by only one concurrent request', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-diagnostic-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const routes = new Map()
  registerRoutes({ register(route) { routes.set(route.path, route.handler) } }, {
    library: {}, playback: {}, storage: { dataDir },
  })
  const handler = routes.get('/dsh-music/api/debug/self-check')
  const check = async () => {
    let value
    await handler({ method: 'GET' }, {
      writeHead(status) { assert.equal(status, 200) },
      end(body) { value = JSON.parse(body).run },
    })
    return value
  }
  assert.equal(await check(), false)
  await writeFile(join(dataDir, 'SELF_CHECK_NOW'), '')
  const checks = await Promise.all([check(), check(), check()])
  assert.equal(checks.filter(Boolean).length, 1)
  assert.equal(await check(), false)
})
