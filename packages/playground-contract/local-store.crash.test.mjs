import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createState } from './domain.mjs';
import { openLocalStore } from './local-store.mjs';

const start = Date.parse('2026-12-01T13:00:00Z');
const command = { actor: 'u0', key: 'join', type: 'JOIN' };
const seed = () => createState({ seedSong: { id: 'seed', title: 'Fixture', artist: 'Fixture', verified: true }, seedBody: 'Fixture.', users: ['u0'], publishedAt: start });

function initialize(t) {
  const directory = fs.mkdtempSync(join(tmpdir(), 'playground-crash-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  openLocalStore({ directory, initialState: seed() }).close();
  return directory;
}

function killWriter(directory, stage) {
  const moduleUrl = new URL('./local-store.mjs', import.meta.url).href;
  const source = `
    import * as fs from 'node:fs';
    import { openLocalStore } from ${JSON.stringify(moduleUrl)};
    const directory = ${JSON.stringify(directory)};
    const stage = ${JSON.stringify(stage)};
    const kill = () => process.kill(process.pid, 'SIGKILL');
    const io = { ...fs, renameSync(...args) {
      if (stage === 'before-rename') kill();
      fs.renameSync(...args);
      if (stage === 'after-rename') kill();
    } };
    const store = openLocalStore({ directory, io });
    store.send(${JSON.stringify(command)});
    if (stage === 'after-commit') kill();
    process.exit(99);
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.error, undefined, String(child.error));
  assert.equal(child.signal, 'SIGKILL', child.stderr);
  assert.throws(() => openLocalStore({ directory }), { code: 'STORE_LOCKED' });
  // The test runner has already reaped this exact child and owns the private
  // directory. In a real deployment, an operator must establish that there is
  // no live writer before removing this lock; never do so on a timer.
  fs.rmdirSync(join(directory, '.writer.lock'));
}

for (const [stage, committed] of [['before-rename', false], ['after-rename', true], ['after-commit', true]]) {
  test('SIGKILL ' + stage + ': manual stale-lock recovery and idempotent retry', t => {
    const directory = initialize(t);
    killWriter(directory, stage);
    const s = openLocalStore({ directory });
    try {
      assert.equal(s.view('u0').wallet.available, committed ? 20 : 25);
      assert.equal(s.send(command).replayed, committed);
      assert.equal(s.view('u0').wallet.available, 20);
      assert.equal(s.view('u0').ledger.filter(x => x.kind === 'JOIN').length, 1);
    } finally { s.close(); }
  });
}
