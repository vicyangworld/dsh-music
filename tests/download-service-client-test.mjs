#!/usr/bin/env node
/**
 * 下载队列客户端服务（0.8.12 自愈轮询）测试：主机重启 / 插件重载后由主机续跑的队列，页面不刷新也要接上。
 *
 * 直接加载真实的 bundle/client/index.js（vm 沙箱 + 最小 React mock，和 liked-sync-client-test 同一套），
 * 通过 apply(ctx) 拿到注入到右下角浮层的 download 服务。沙箱里的 setTimeout 把延时缩小 50 倍，
 * 这样 30 s 的空闲复查在测试里 0.6 s 就能跑到。
 *
 * 运行：node tests/download-service-client-test.mjs   （exit 0 = 全部通过）
 */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const src = fs.readFileSync(new URL('../bundle/client/index.js', import.meta.url), 'utf8');
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (err) { console.log('  ✗ ' + name + '\n    ' + (err && err.stack || err)); process.exitCode = 1; }
}
const noop = () => {};
const React = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => ({ type, props: { ...(props || {}) }, children: children.flat(Infinity) }),
  useState: (init) => [typeof init === 'function' ? init() : init, noop],
  useEffect: noop, useMemo: (fn) => fn(), useRef: (init) => ({ current: init ?? null }), useCallback: (fn) => fn,
};
let captured = null;
const windowMock = { __ModuleLoader__: { load: (def) => { captured = def; } }, localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, addEventListener: noop, removeEventListener: noop, innerWidth: 1440, innerHeight: 900 };
const SPEED = 50;
const statusCalls = [];
let reply = null; /* 当前 /download/status 的回包：Error = 网络失败；对象 = 快照 */
const fetchMock = async (url) => {
  if (!url.includes('/download/status')) return { ok: true, status: 200, json: async () => ({}) };
  statusCalls.push(Date.now());
  if (reply instanceof Error) throw reply;
  return { ok: true, status: 200, json: async () => (typeof reply === 'function' ? reply() : reply) };
};
const realSetTimeout = setTimeout;
const sandbox = { window: windowMock, localStorage: windowMock.localStorage, console, setTimeout: (fn, ms) => realSetTimeout(fn, Math.max(1, Math.round((ms || 0) / SPEED))), clearTimeout,
  fetch: fetchMock, TextEncoder, document: { createElement: () => ({ setAttribute: noop, textContent: '', remove: noop }), head: { appendChild: noop }, addEventListener: noop, removeEventListener: noop } };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'client/index.js' });
const mod = captured.factory((id) => { if (id === 'react') return React; throw new Error('unexpected require ' + id); });
const services = {};
/* ctx.effect 的清理函数留到最后一起调：真插件停用时就是这么做的（曲库事件流 / 播放器都靠它收摊） */
const disposers = [];
mod.apply({ effect: (fn) => { const r = fn(); const d = typeof r === 'function' ? r : noop; disposers.push(d); return d; }, locale: { register: noop, bind: () => (k) => k }, layout: { selectPanel: noop },
  slots: { inject: (name, fn) => fn(), register: (def) => { if (def.inject) services[def.key || def.id || def.name] = def.inject(); return { dispose: noop }; } } });
const svc = services['dsh-music.download-float'].download;
const snap = () => svc.source.getSnapshot();
const tick = (ms) => new Promise((r) => realSetTimeout(r, ms));
const item = (title, status, key) => ({ title, status, key, artist: 'a' });

console.log('download service: 自愈轮询');

await test('服务已注入；warm() 时主机不可达（插件重启中）→ 不放弃，几秒后自己再查', async () => {
  assert.equal(typeof svc.warm, 'function');
  reply = new Error('ECONNREFUSED');
  const before = statusCalls.length;
  await svc.warm();
  assert.equal(snap().running, false);
  await tick(150); /* 3 s / 50 = 60 ms，留点余量 */
  assert.ok(statusCalls.length > before + 1, '取不到状态也会按 3 s 节奏复查（而不是查一次就停）');
});

await test('主机回来后队列正在续跑 → 自己接上：store 变成 running，并进入 1.5 s 轮询', async () => {
  let n = 0;
  reply = () => ({ runId: 'r1', running: true, total: 743, done: 10 + n++, pending: 700, error: null, finishedAt: null, items: [item('A', 'downloading', 'a::1'), item('B', 'pending', 'b::2')] });
  await tick(150);
  assert.equal(snap().running, true, '接上了续跑的队列');
  assert.equal(snap().total, 743);
  assert.equal(snap().items.length, 2);
  const d0 = snap().done;
  await tick(100);
  assert.ok(snap().done > d0, '之后按 1.5 s 节奏刷新进度');
});

await test('队列跑完 → running=false、记 finishedAt；之后转入 30 s 空闲复查', async () => {
  reply = { runId: 'r1', running: false, total: 2, done: 2, pending: 0, error: null, finishedAt: 123, items: [item('A', 'ok', 'a::1'), item('B', 'ok', 'b::2')] };
  await tick(100);
  assert.equal(snap().running, false);
  assert.ok(snap().finishedAt > 0);
  const before = statusCalls.length;
  await tick(650); /* 30 s / 50 = 600 ms */
  assert.ok(statusCalls.length >= before + 1, '空闲时仍低频复查');
});

await test('空闲期间主机又续跑了一批（比如插件重载后自动续跑）→ 复查发现 running → 自动接上', async () => {
  reply = () => ({ runId: 'r2', running: true, total: 5, done: 0, pending: 5, error: null, finishedAt: null, items: [item('C', 'pending', 'c::3')] });
  await tick(700);
  assert.equal(snap().running, true);
  assert.equal(snap().total, 5);
  assert.equal(snap().items[0].title, 'C');
});

await test('空闲复查时快照没变就不动 store（不白重渲染）；dispose 后停止一切复查', async () => {
  reply = { runId: 'r2', running: false, total: 5, done: 5, pending: 0, error: null, finishedAt: 9, items: [item('C', 'ok', 'c::3')] };
  await tick(120);
  assert.equal(snap().running, false);
  let changes = 0;
  const unsub = svc.source.subscribe(() => { changes += 1; });
  await tick(1300);
  assert.equal(changes, 0, '同样的快照不触发订阅');
  unsub();
  svc.dispose();
  const before = statusCalls.length;
  await tick(700);
  assert.equal(statusCalls.length, before, 'dispose 后不再请求');
});

await test('插件停用（ctx.effect 的清理函数全跑一遍）→ 事件流与轮询都停，进程能自然退出', async () => {
  for (const d of disposers) d();
  const before = statusCalls.length;
  await tick(900);
  assert.equal(statusCalls.length, before, '停用后不再有任何轮询');
});

console.log(passed === 6 ? `全部通过（${passed} 项）` : `失败：${6 - passed} 项`);
