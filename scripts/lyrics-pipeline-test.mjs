#!/usr/bin/env node
/**
 * dsh-music lyrics pipeline unit tests (no network, no build).
 *
 * Covers the 0.8.22 multi-channel pipeline: matching, text parsing, sidecar
 * .lrc, provider fallback (LRCLIB → NetEase → QQ), instrumental detection,
 * the none result shape, caching, and refresh=1 bypassing the none TTL.
 *
 * Run: node scripts/lyrics-pipeline-test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMetadataCache } from '../bundle/host/metadata/cache.js';
import { createLyricsPipeline } from '../bundle/host/metadata/lyrics.js';
import { parseLyricsText } from '../bundle/host/metadata/lrc.js';
import { toSimplified } from '../bundle/host/metadata/chinese.js';
import { scoreCandidate, titleKey } from '../bundle/host/metadata/match.js';

let pass = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('PASS  ' + name); }
  catch (err) { console.error('FAIL  ' + name + '\n      ' + (err && err.message)); process.exitCode = 1; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- pure helpers ---------------- */
check('Trad→simp cover 黃家駒 / 張衛健 / 我不難過 / 海闊天空', () => {
  assert.equal(toSimplified('黃家駒 張衛健 我不難過 海闊天空'), '黄家驹 张卫健 我不难过 海阔天空');
});
check('titleKey strips version suffixes so 海阔天空 matches 海阔天空 (Live)', () => {
  assert.equal(titleKey('海阔天空 (Live)'), titleKey('海阔天空'));
  assert.equal(titleKey('我不難過'), titleKey('我不难过'));
});
check('scoreCandidate prefers the same artist and penalises a live version', () => {
  const target = { artist: '黄家驹', title: '海阔天空', duration: 323 };
  const studio = scoreCandidate(target, { artist: 'Beyond', title: '海阔天空', duration: 324 });
  const live = scoreCandidate(target, { artist: '黄贯中', title: '海阔天空 (Live)', duration: 327 });
  assert.ok(studio && live);
  assert.ok(studio.score > live.score, `studio ${studio.score} !> live ${live.score}`);
});
check('parseLyricsText drops credit/header lines but keeps the song', () => {
  const data = parseLyricsText('[ti:海阔天空]\n[00:00.00] 作词 : 黄家驹\n[00:01.00]今天我\n[00:02.00]寒夜里看雪飘过', { artist: '黄家驹', title: '海阔天空' });
  assert.equal(data.synced, true);
  assert.deepEqual(data.lines.map((l) => l.text), ['今天我', '寒夜里看雪飘过']);
});
check('parseLyricsText treats 「纯音乐，请欣赏」 as instrumental, not a lyric line', () => {
  const data = parseLyricsText('[00:00.00]纯音乐，请欣赏', {});
  assert.equal(data.instrumental, true);
  assert.equal(data.lines.length, 0);
});

/* ---------------- pipeline harness ---------------- */
const dirs = [];
async function harness({ record, sidecarText = null, fetchImpl }) {
  const dir = await mkdtemp(join(tmpdir(), 'dshm-lyrics-test-'));
  dirs.push(dir);
  const oldFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl || (async () => ({ ok: false, text: async () => '' }));
  const cache = createMetadataCache(dir);
  const pipeline = createLyricsPipeline({
    library: { getRecord: () => record },
    cache,
    embedded: { extract: async () => null },
    sidecar: { find: async () => (sidecarText ? { text: sidecarText, path: record.filePath.replace(/\.[^.]+$/, '.lrc') } : null) },
    logger: { warn() {} },
  });
  return {
    pipeline,
    restore: () => { globalThis.fetch = oldFetch; },
    cleanup: async () => { globalThis.fetch = oldFetch; await rm(dir, { recursive: true, force: true }); },
  };
}
const baseRecord = {
  id: '0123456789abcdef',
  filePath: '/tmp/fake/海阔天空.mp3',
  meta: { title: '海阔天空', artist: '黄家驹', album: '乐与怒', duration: 323 },
};
function json(body, status = 200) {
  return {
    ok: status >= 200 && status < 300, status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

/* ---------------- sidecar wins before any network ---------------- */
{
  let calls = 0;
  const h = await harness({
    record: baseRecord,
    sidecarText: '[00:01.00]今天我\n[00:02.00]寒夜里看雪飘过',
    fetchImpl: async () => { calls++; throw new Error('network must not be used'); },
  });
  try {
    const out = await h.pipeline.get(baseRecord.id);
    check('sidecar .lrc is used first, without a network call', () => {
      assert.equal(calls, 0);
      assert.equal(out.source, 'sidecar');
      assert.equal(out.lines.length, 2);
      assert.equal(out.instrumental, false);
    });
    const again = await h.pipeline.get(baseRecord.id);
    check('a found result is cached (cached=true, no second network pass)', () => {
      assert.equal(again.cached, true);
      assert.equal(again.source, 'sidecar');
    });
    await sleep(0);
  } finally { await h.cleanup(); }
}

/* ---------------- instrumental ---------------- */
{
  const h = await harness({
    record: { ...baseRecord, id: '1111111111111111', meta: { title: '夜曲', artist: 'Yanni', duration: 300 } },
    fetchImpl: async (url) => String(url).includes('/api/get')
      ? json({ instrumental: true, trackName: '夜曲', artistName: 'Yanni', duration: 300 })
      : json([]),
  });
  try {
    const out = await h.pipeline.get('1111111111111111');
    check('a provider-positive instrumental returns source:instrumental and data:null', () => {
      assert.equal(out.source, 'instrumental');
      assert.equal(out.instrumental, true);
      assert.equal(out.data, null);
      assert.equal(out.lines.length, 0);
    });
  } finally { await h.cleanup(); }
}

/* ---------------- LRCLIB miss → NetEase fallback ---------------- */
{
  const neSearch = {
    result: { songs: [{ id: 347230, name: '海阔天空', duration: 324000, artists: [{ name: 'Beyond' }] }] },
  };
  const h = await harness({
    record: baseRecord,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([]);
      if (u.includes('music.163.com/api/search/get')) return json(neSearch);
      if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '[00:01.00]今天我\n[00:02.00]寒夜里看雪飘过' } });
      if (u.includes('c.y.qq.com')) return json({ data: { song: { list: [] } } });
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get(baseRecord.id);
    check('when LRCLIB misses, NetEase search + lyric fills the song', () => {
      assert.equal(out.source, 'netease');
      assert.equal(out.synced, true);
      assert.deepEqual(out.lines.map((l) => l.text), ['今天我', '寒夜里看雪飘过']);
      assert.ok(out.attempts.includes('lrclib:exact-miss'));
      assert.ok(out.attempts.includes('netease:hit'));
    });
  } finally { await h.cleanup(); }
}

/* ---------------- everything misses → visible none + cache + refresh ---------------- */
{
  let phase = 'miss';
  const h = await harness({
    record: baseRecord,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([]);
      if (u.includes('music.163.com/api/search/get') || u.includes('music.163.com/api/song/lyric')) return json({ code: 405, msg: '操作频繁' });
      if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [] } } });
      if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '' });
      if (u.includes('lyrics')) return json({});
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get(baseRecord.id);
    check('all channels exhausted → source:none, data:null, message and attempts survive', () => {
      assert.equal(out.source, 'none');
      assert.equal(out.data, null);
      assert.equal(out.instrumental, false);
      assert.ok(out.message && out.message.length > 0);
      assert.ok(out.attempts.some((a) => a.startsWith('lrclib:')));
      assert.ok(out.attempts.some((a) => a.startsWith('netease:')));
      assert.ok(out.attempts.some((a) => a.startsWith('qq:')));
    });

    /* same payload shape the client reads: a second call must be cached. */
    const cached = await h.pipeline.get(baseRecord.id);
    check('the none result is cached (so the bar shows the hint without refetching every second)', () => {
      assert.equal(cached.cached, true);
      assert.equal(cached.source, 'none');
    });

    /* refresh=1 skips the none cache and can now find lyrics. */
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([]);
      if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [{ id: 1, name: '海阔天空', duration: 323000, artists: [{ name: 'Beyond' }] }] } });
      if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '[00:01.00]今天我' } });
      return json({});
    };
    const refreshed = await h.pipeline.get(baseRecord.id, { refresh: true });
    check('get(id,{refresh:true}) bypasses the none cache and searches every channel again', () => {
      assert.equal(refreshed.source, 'netease');
      assert.equal(refreshed.lines.length, 1);
    });
    globalThis.fetch = originalFetch;
    await sleep(0);
  } finally { await h.cleanup(); }
}

for (const dir of dirs) { try { await rm(dir, { recursive: true, force: true }); } catch { /* gone */ } }
console.log(`\n${pass} checks passed`);
