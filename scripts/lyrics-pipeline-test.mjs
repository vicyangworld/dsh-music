#!/usr/bin/env node
/**
 * dsh-music lyrics pipeline unit tests (no network, no build).
 *
 * Covers the 0.8.22 multi-channel pipeline: matching, text parsing, sidecar
 * .lrc, provider fallback (LRCLIB → NetEase → QQ), instrumental detection,
 * the none result shape, caching, and refresh=1 bypassing the none TTL.
 *
 * 0.8.23 歌词反馈与修正: weak (artist-mismatched) LRCLIB hits defer to the
 * platforms; candidates() / pick() / edit() / reset() / feedback(); user fixes
 * survive refresh until reset; feedback.jsonl bookkeeping; mergeLyricsCandidates.
 *
 * Run: node scripts/lyrics-pipeline-test.mjs
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMetadataCache } from '../bundle/host/metadata/cache.js';
import { createLyricsPipeline, mergeLyricsCandidates } from '../bundle/host/metadata/lyrics.js';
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
    library: {
      getRecord: (id) => (id === record.id ? record : null),
      /* 合成 id 的歌手 + 歌名匹配走这条（真实曲库 snapshot 的行带顶层 artist/title）。 */
      snapshot: () => ({ tracks: [{ id: record.id, artist: record.meta?.artist, title: record.meta?.title, album: record.meta?.album, duration: record.meta?.duration }], scannedAt: 1 }),
    },
    cache,
    embedded: { extract: async () => null },
    sidecar: { find: async () => (sidecarText ? { text: sidecarText, path: record.filePath.replace(/\.[^.]+$/, '.lrc') } : null) },
    logger: { warn() {} },
  });
  return {
    pipeline,
    dir,
    cache,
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

/* ---------------- everything misses → AMLL lyrics library fills the gap (0.8.29) ---------------- */
{
  /* LRCLIB 精确 / 搜索、网易云歌词、QQ 歌词全空；平台搜索命中过 id → AMLL 按 id 查 TTML */
  const h = await harness({
    record: baseRecord,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([]);
      if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [{ id: 347230, name: '海阔天空', duration: 324000, artists: [{ name: 'Beyond' }] }] } });
      if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '' } });
      if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [] } } });
      if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '' });
      if (u.includes('api.amll.dev')) return json({ data: { lyrics: '<p begin="00:01.00">今天我</p><p begin="00:02.00">寒夜里看雪飘过</p>' } });
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get(baseRecord.id);
    check('AMLL: platform lyrics empty but ids known → AMLL TTML fills in (0.8.29)', () => {
      assert.equal(out.source, 'amll');
      assert.deepEqual(out.lines.map((l) => l.text), ['今天我', '寒夜里看雪飘过']);
      assert.ok(out.attempts.includes('amll:hit'));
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

/* ================= 0.8.23 歌词反馈与修正 ================= */

/* ---- 候选清单合并（纯函数）：歌手匹配优先、同名弱命中靠后、同键去重、current 标记 ---- */
check('mergeLyricsCandidates: artist match first, weak/scriptMiss after, dedupe, current flag', () => {
  const target = { title: 'Don\'t Break My Heart', artist: '窦唯', duration: 317.4 };
  const list = mergeLyricsCandidates(target, {
    lrclib: [
      { id: 40924844, title: 'Don\'t break my heart', artists: ['Yusei'], duration: 318, synced: true, match: { score: 103.1, artistMatch: false } },
      { id: 2, title: 'Don\'t Break My Heart', artists: ['窦唯'], duration: 318, synced: true, match: { score: 128, artistMatch: true } },
    ],
    netease: [{ id: 357245, title: 'Don\'t Break My Heart', artists: ['黑豹乐队'], duration: 316, match: { score: 97.9, artistMatch: false } }],
    qq: [
      { id: '0047vbLK0VJXsg', title: 'Don\'t Break My Heart', artists: ['窦唯'], duration: 318, match: { score: 129.1, artistMatch: true } },
      /* 和网易云同一条（黑豹乐队 / 同名 / 316s）：应被去掉 */
      { id: '002YJoz04THQD2', title: 'Don\'t Break My Heart', artists: ['黑豹乐队'], duration: 316, match: { score: 97.9, artistMatch: false } },
    ],
  }, { source: 'lrclib', id: '40924844' });
  /* 同键去重：qq 黑豹 ≈ 网易云 黑豹；lrclib 窦唯(318s) ≈ qq 窦唯(318s)。留下三条：
   * 歌手匹配（qq 窦唯 129.1）→ 普通错配（网易云 黑豹 97.9）→ 中英错配（Yusei，scriptMiss） */
  assert.equal(list.length, 3);
  assert.equal(list[0].source, 'qq', 'qq artist-matched 129.1 should beat lrclib 128');
  assert.equal(list[0].artistMatch, true);
  assert.equal(list[0].synced, null, 'providers: synced unknown until fetched');
  assert.equal(list[1].source, 'netease');
  assert.equal(list[1].artistMatch, false);
  assert.equal(list[1].scriptMiss, false);
  assert.equal(list[2].source, 'lrclib');
  assert.equal(list[2].id, '40924844');
  assert.equal(list[2].current, true, 'current = the cached cand');
  assert.equal(list[2].scriptMiss, true, 'CJK target artist vs Latin candidate artist → sorted last');
  assert.equal(list[2].weak, false, 'passed the duration guard → not weak, just lower rank');
  assert.equal(list[2].synced, true);
  assert.equal(list.find((c) => c.id === '002YJoz04THQD2'), undefined, 'duplicate (qq 黑豹) dropped');
  assert.equal(list.find((c) => c.source === 'lrclib' && c.id === '2'), undefined, 'duplicate (lrclib 窦唯 ≈ qq 窦唯) dropped');
});

/* ---- 截图回归：窦唯《Don't Break My Heart》—— LRCLIB 弱命中（Yusei）不能顶掉 QQ 的歌手匹配 ---- */
{
  const record = { ...baseRecord, id: '80102e175acd5795', filePath: '/tmp/fake/窦唯 - Don\'t Break My Heart.m4a', meta: { title: 'Don\'t Break My Heart', artist: '窦唯', album: '希望之光精选辑', duration: 317.4 } };
  const lrclibRow = { id: 40924844, trackName: 'Don\'t break my heart', artistName: 'Yusei', duration: 318, syncedLyrics: '[00:55.90] I just wanna know it from the start\n[01:01.40] But I still didn\'t care' };
  const qqSong = { songmid: '0047vbLK0VJXsg', songname: 'Don\'t Break My Heart', singer: [{ name: '窦唯' }], interval: 318 };
  const neSong = { id: 357245, name: 'Don\'t Break My Heart', duration: 316000, artists: [{ name: '黑豹乐队' }] };
  const net = async (url) => {
    const u = String(url);
    if (u.includes('lrclib.net/api/get/')) return json(lrclibRow);
    if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
    if (u.includes('lrclib.net/api/search')) return json(u.includes(encodeURIComponent('窦唯 Don')) ? [] : [lrclibRow]);
    if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [neSong] } });
    if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '[00:55.90]也许是我不懂的事太多\n[01:01.40]也许是我的错' } });
    if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [qqSong] } } });
    if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '[00:55.90]也许是我不懂的事太多\n[01:01.40]也许是我的错\n[01:04.80]也许一切已是慢慢的错过' });
    return json({});
  };
  const h = await harness({ record, fetchImpl: net });
  try {
    const out = await h.pipeline.get(record.id);
    check('screenshot regression: a weak LRCLIB hit (artist mismatch) no longer beats QQ\'s artist-matched result', () => {
      assert.equal(out.source, 'qq');
      assert.equal(out.picked, false);
      assert.equal(out.cand?.id, '0047vbLK0VJXsg');
      assert.ok(out.attempts.includes('lrclib:Don\'t break my heart'), out.attempts.join(','));
      assert.ok(!out.attempts.includes('lrclib:weak'));
      assert.ok(out.lines.some((l) => l.text.includes('也许是我不懂的事太多')));
    });
    const again = await h.pipeline.get(record.id, { refresh: true });
    check('automatic results are still replaced on refresh (picked stays false)', () => {
      assert.equal(again.source, 'qq');
      assert.equal(again.cached, false);
    });

    /* 候选清单：三条，当前那条（qq）标 current */
    const cands = await h.pipeline.candidates(record.id);
    check('candidates(): merged list with the current pick flagged', () => {
      assert.equal(cands.trackId, record.id);
      assert.equal(cands.current?.source, 'qq');
      assert.equal(cands.current?.picked, false);
      const bySource = cands.list.map((c) => c.source);
      assert.ok(bySource.includes('qq') && bySource.includes('netease') && bySource.includes('lrclib'), bySource.join(','));
      assert.equal(cands.list.filter((c) => c.current).length, 1);
      assert.equal(cands.list.find((c) => c.current).id, '0047vbLK0VJXsg');
      assert.equal(cands.list[0].source, 'qq', 'artist-matched first');
    });

    /* 用户选网易云那一版：写缓存 picked:true；refresh 也不覆盖 */
    const picked = await h.pipeline.pick(record.id, { source: 'netease', id: '357245', title: 'Don\'t Break My Heart', artists: ['黑豹乐队'], duration: 316 }, { reason: 'wrong-lyrics', note: '这是黑豹的版本' });
    check('pick(): saves the chosen version with picked:true and cand', () => {
      assert.equal(picked.source, 'netease');
      assert.equal(picked.picked, true);
      assert.equal(picked.cand?.source, 'netease');
      assert.equal(picked.cand?.id, '357245');
      assert.equal(picked.lines.length, 2);
    });
    const afterPick = await h.pipeline.get(record.id, { refresh: true });
    check('a user pick survives get(refresh) — until reset', () => {
      assert.equal(afterPick.source, 'netease');
      assert.equal(afterPick.picked, true);
      assert.equal(afterPick.cached, true);
    });
    const cands2 = await h.pipeline.candidates(record.id);
    check('candidates(): current reflects the picked version', () => {
      assert.equal(cands2.current?.picked, true);
      assert.equal(cands2.list.find((c) => c.current).source, 'netease');
    });

    /* 手动粘贴 LRC → source manual，picked；refresh 仍然保留 */
    const edited = await h.pipeline.edit(record.id, { text: '[00:01.00] 第一行\n[00:02.00] 第二行' });
    check('edit(): pasted LRC becomes source:manual, synced, picked', () => {
      assert.equal(edited.source, 'manual');
      assert.equal(edited.synced, true);
      assert.equal(edited.picked, true);
      assert.deepEqual(edited.lines.map((l) => l.text), ['第一行', '第二行']);
    });
    const afterEdit = await h.pipeline.get(record.id, { refresh: true });
    check('a manual edit survives refresh', () => {
      assert.equal(afterEdit.source, 'manual');
      assert.equal(afterEdit.cached, true);
    });
    const badEdit = await h.pipeline.edit(record.id, { text: '   ' });
    check('edit(): empty text is rejected with a Chinese message', () => {
      assert.equal(badEdit.error, 'empty');
      assert.ok(badEdit.message);
    });

    /* 标纯音乐 */
    const inst = await h.pipeline.edit(record.id, { instrumental: true });
    check('edit({instrumental:true}) → source:instrumental picked', () => {
      assert.equal(inst.source, 'instrumental');
      assert.equal(inst.instrumental, true);
      assert.equal(inst.picked, true);
    });

    /* 恢复自动匹配：重新联网，picked 清掉 */
    const reset = await h.pipeline.reset(record.id, { reason: 'wrong-pick' });
    check('reset(): re-runs the automatic pipeline and clears picked', () => {
      assert.equal(reset.source, 'qq');
      assert.equal(reset.picked, false);
    });
    const afterReset = await h.pipeline.get(record.id);
    check('after reset the cache is the automatic result again', () => {
      assert.equal(afterReset.source, 'qq');
      assert.equal(afterReset.picked, false);
      assert.equal(afterReset.cached, true);
    });

    /* 只反馈不改 */
    const noReason = await h.pipeline.feedback(record.id, {});
    check('feedback(): requires a reason or a note', () => {
      assert.equal(noReason.error, 'empty');
    });
    const fb = await h.pipeline.feedback(record.id, { reason: 'timing-off', note: '时间轴快了半秒' });
    const afterFb = await h.pipeline.get(record.id);
    check('feedback(): ok without touching the cache', () => {
      assert.equal(fb.ok, true);
      assert.equal(afterFb.source, 'qq');
    });

    /* 留档：feedback.jsonl 每次修正 / 反馈一行，带 from / to */
    const log = (await readFile(join(h.dir, 'cache', 'lyrics', 'feedback.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    check('feedback.jsonl records every pick / edit / reset / feedback with from → to', () => {
      const actions = log.map((l) => l.action);
      assert.deepEqual(actions, ['pick', 'edit', 'mark-instrumental', 'reset', 'feedback']);
      assert.equal(log[0].from?.source, 'qq');
      assert.equal(log[0].to?.source, 'netease');
      assert.equal(log[0].to?.cand?.id, '357245');
      assert.equal(log[0].reason, 'wrong-lyrics');
      assert.equal(log[1].from?.source, 'netease');
      assert.equal(log[1].to?.source, 'manual');
      assert.equal(log[3].from?.source, 'instrumental');
      assert.equal(log[4].reason, 'timing-off');
      assert.equal(log[4].note, '时间轴快了半秒');
      assert.equal(log[4].trackId, record.id);
      assert.equal(log[4].title, 'Don\'t Break My Heart');
    });
    /* 坏候选被拒 */
    const bad = await h.pipeline.pick(record.id, { source: 'spotify', id: 'x' });
    check('pick(): unknown source is rejected', () => {
      assert.equal(bad.error, 'badcandidate');
    });
    const missing = await h.pipeline.pick('ffffffffffffffff', { source: 'qq', id: 'x' });
    check('pick(): unknown track → notfound', () => {
      assert.equal(missing.error, 'notfound');
    });
  } finally { await h.cleanup(); }
}

/* ---- 弱命中兜底：两家都没有时才用 LRCLIB 的弱命中，attempts 留痕 lrclib:weak ---- */
{
  const record = { ...baseRecord, id: '2222222222222222', meta: { title: 'Don\'t Break My Heart', artist: '窦唯', album: null, duration: 317.4 } };
  const lrclibRow = { id: 40924844, trackName: 'Don\'t break my heart', artistName: 'Yusei', duration: 318, syncedLyrics: '[00:01.00] I just wanna know' };
  const h = await harness({
    record,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get/')) return json(lrclibRow);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([lrclibRow]);
      if (u.includes('music.163.com/api/search/get') || u.includes('music.163.com/api/song/lyric')) return json({ code: 405 });
      if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [] } } });
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get(record.id);
    check('weak LRCLIB hit is the last resort (after both providers miss) and is marked lrclib:weak', () => {
      assert.equal(out.source, 'lrclib');
      assert.equal(out.cand?.id, '40924844');
      assert.ok(out.attempts.includes('netease:miss'));
      assert.ok(out.attempts.includes('qq:miss'));
      assert.ok(out.attempts.includes('lrclib:weak'));
    });
  } finally { await h.cleanup(); }
}

/* ---- 歌手对得上的 LRCLIB 搜索命中仍然直接用（不多等平台） ---- */
{
  const record = { ...baseRecord, id: '3333333333333333', meta: { title: '海阔天空', artist: 'Beyond', album: null, duration: 323 } };
  const row = { id: 7, trackName: '海阔天空', artistName: 'Beyond', duration: 326, syncedLyrics: '[00:01.00]今天我' };
  const h = await harness({
    record,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get/7')) return json(row);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json([row]);
      if (u.includes('music.163.com/api/search/get')) return json({ result: { songs: [{ id: 1, name: '海阔天空', duration: 323000, artists: [{ name: 'Beyond' }] }] } });
      if (u.includes('music.163.com/api/song/lyric')) return json({ lrc: { lyric: '[00:01.00]网易云版本' } });
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get(record.id);
    check('an artist-matched LRCLIB search hit still wins immediately (no lrclib:weak)', () => {
      assert.equal(out.source, 'lrclib');
      assert.ok(!out.attempts.includes('lrclib:weak'));
    });
  } finally { await h.cleanup(); }
}

/* ---- 旧缓存迁移：0.8.22 写下的 LRCLIB 结果不带 cand，升级后首次播放按新管线重查（截图那首歌的用户就是这样被旧缓存卡住的） ---- */
{
  const record = { ...baseRecord, id: '4444444444444444', filePath: '/tmp/fake/窦唯 - Don\'t Break My Heart.m4a', meta: { title: 'Don\'t Break My Heart', artist: '窦唯', album: null, duration: 317.4 } };
  const lrclibRow = { id: 40924844, trackName: 'Don\'t break my heart', artistName: 'Yusei', duration: 318, syncedLyrics: '[00:55.90] I just wanna know it from the start' };
  const qqSong = { songmid: '0047vbLK0VJXsg', songname: 'Don\'t Break My Heart', singer: [{ name: '窦唯' }], interval: 318 };
  const h = await harness({
    record,
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('lrclib.net/api/get/')) return json(lrclibRow);
      if (u.includes('lrclib.net/api/get')) return json({ code: 404 }, 404);
      if (u.includes('lrclib.net/api/search')) return json(u.includes(encodeURIComponent('窦唯 Don')) ? [] : [lrclibRow]);
      if (u.includes('music.163.com/api/search/get')) return json({ code: 405 });
      if (u.includes('c.y.qq.com/soso')) return json({ data: { song: { list: [qqSong] } } });
      if (u.includes('c.y.qq.com/lyric')) return json({ lyric: '[00:55.90]也许是我不懂的事太多' });
      return json({});
    },
  });
  try {
    const old = await h.pipeline.get(record.id);
    check('precondition: fresh lookup lands on the artist-matched QQ result', () => {
      assert.equal(old.source, 'qq');
    });
    /* 模拟 0.8.22 的缓存文件：有 data、source lrclib、没有 cand / picked 字段 */
    await h.cache.writeJson(h.cache.lyricsFile(record.id), {
      version: 2, source: 'lrclib', data: { synced: true, lines: [{ time: 55.9, text: 'I just wanna know it from the start' }], plain: 'I just wanna know it from the start' },
      instrumental: false, message: null, attempts: ['lrclib:exact-miss', 'lrclib:Don\'t break my heart'], fetchedAt: Date.now(),
    });
    let qqLyricCalls = 0;
    const baseFetch = globalThis.fetch;
    globalThis.fetch = async (url) => { if (String(url).includes('c.y.qq.com/lyric')) qqLyricCalls++; return baseFetch(url); };
    const out = await h.pipeline.get(record.id);
    globalThis.fetch = baseFetch;
    check('a legacy LRCLIB cache entry without cand is re-resolved through the new pipeline (attempts: cache:stale)', () => {
      assert.equal(out.source, 'qq');
      assert.equal(out.cached, false);
      assert.equal(out.cand?.id, '0047vbLK0VJXsg');
      assert.ok(out.attempts.includes('cache:stale'), out.attempts.join(','));
      assert.equal(qqLyricCalls, 1);
    });
    const stored = await h.cache.readJson(h.cache.lyricsFile(record.id));
    const again = await h.pipeline.get(record.id);
    check('the re-resolved result is saved with cand, so the next play is a cache hit', () => {
      assert.equal(stored.source, 'qq');
      assert.ok(stored.cand && stored.cand.id === '0047vbLK0VJXsg');
      assert.equal(again.cached, true);
    });
    /* 其他来源的旧缓存（如 sidecar）不受影响：带了 data 就直接用 */
    await h.cache.writeJson(h.cache.lyricsFile(record.id), {
      version: 2, source: 'sidecar', data: { synced: true, lines: [{ time: 1, text: '本地 lrc' }], plain: '本地 lrc' },
      instrumental: false, message: null, attempts: ['sidecar:hit'], fetchedAt: Date.now(),
    });
    const keep = await h.pipeline.get(record.id);
    check('legacy caches from other sources (sidecar) are kept as-is', () => {
      assert.equal(keep.source, 'sidecar');
      assert.equal(keep.cached, true);
      assert.ok(!keep.attempts.includes('cache:stale'));
    });
  } finally { await h.cleanup(); }
}

/* ---------------- synthetic ids (liked:: / preview: / online: / pl::) ---------------- */
/* 客户端给未入库 / 在线 / 歌单条目造合成 id（不是曲库 id）：主机按歌手 + 歌名到曲库里找回那条曲目。 */
{
  const rec = { id: 'abcd1234abcd1234', filePath: '/tmp/fake/海阔天空.mp3', meta: { title: '海阔天空', artist: '黄家驹', album: '乐与怒', duration: 323 } };
  const h = await harness({
    record: rec,
    sidecarText: '[00:01.00]今天我\n[00:02.00]寒夜里看雪飘过',
    fetchImpl: async () => { throw new Error('network must not be used'); },
  });
  try {
    const getOut = await h.pipeline.get('liked::黄家驹::海阔天空', { artist: '黄家驹', title: '海阔天空' });
    check('get() resolves a synthetic id to the library record (artist+title)', () => {
      assert.equal(getOut.trackId, rec.id);
      assert.equal(getOut.source, 'sidecar');
    });
    const loose = await h.pipeline.get('preview:黄家驹::海阔天空', { artist: '黄家驹', title: ' 海阔天空 ' });
    check('the synthetic lookup trims whitespace around artist / title', () => assert.equal(loose.trackId, rec.id));
    const candOut = await h.pipeline.candidates('pl::0', '黄家驹', '海阔天空');
    check('candidates() accepts a synthetic id + artist/title', () => {
      assert.equal(candOut.trackId, rec.id);
      assert.equal(candOut.artist, '黄家驹');
    });
    const editOut = await h.pipeline.edit('online:netease:123', { text: '[00:01.00]手贴的词', artist: '黄家驹', title: '海阔天空' });
    check('edit() writes the manual version under the resolved record id', () => {
      assert.equal(editOut.trackId, rec.id);
      assert.equal(editOut.source, 'manual');
    });
    const resetOut = await h.pipeline.reset('pl::1', {}, '黄家驹', '海阔天空');
    check('reset() re-runs the pipeline for a synthetic id', () => assert.ok(resetOut.source, String(resetOut.source)));
    const miss = await h.pipeline.get('liked::谁谁谁::没这首歌', { artist: '谁谁谁', title: '没这首歌' });
    check('a synthetic id not in library falls back to virtual record (network pipeline)', () => {
      assert.match(String(miss.trackId), /^syn_[0-9a-f]{16}$/);
      assert.equal(miss.source, 'none');
    });
    const bare = await h.pipeline.get('liked::黄家驹::海阔天空', {});
    check('a synthetic id with no artist/title → {error:"unmatched"} (not a crash)', () => assert.equal(bare.error, 'unmatched'));
    const notfound = await h.pipeline.get('deadbeefdeadbeef');
    check('an unknown real id still → {error:"notfound"}', () => assert.equal(notfound.error, 'notfound'));
    const fb = await h.pipeline.feedback('liked::黄家驹::海阔天空', { reason: 'Timing', artist: '黄家驹', title: '海阔天空' });
    check('feedback() accepts a synthetic id + artist/title', () => assert.equal(fb.ok, true));
  } finally { await h.cleanup(); }
}

{
  // 未入库的 online:netease:<id> 直接用自带平台 id 拉原平台歌词，跳过本地 sidecar/embedded
  const rec = { id: 'abcd1234abcd1234', filePath: '/tmp/fake/其他歌.mp3', meta: { title: '其他歌', artist: '其他歌手', album: '', duration: 200 } };
  const h = await harness({
    record: rec,
    fetchImpl: async (url) => {
      if (String(url).includes('music.163.com/api/song/lyric') && String(url).includes('id=26430727')) {
        return json({ lrc: { lyric: '[00:01.00]Lo que pides no es muestra gratis\n[00:05.00]Con locura' } });
      }
      return json({});
    },
  });
  try {
    const out = await h.pipeline.get('online:netease:26430727', { artist: 'suā / Jiggy Drama', title: 'Con Locura' });
    check('unimported online:netease:<id> fetches lyrics directly by platform id', () => {
      assert.equal(out.source, 'netease');
      assert.equal(out.synced, true);
      assert.equal(out.lines.length, 2);
      assert.ok(Array.isArray(out.attempts) && out.attempts.includes('netease:direct'));
    });
    const cached = await h.pipeline.get('online:netease:26430727', { artist: 'suā / Jiggy Drama', title: 'Con Locura' });
    check('unimported online track lyrics are cached under synthetic id', () => {
      assert.equal(cached.cached, true);
      assert.equal(cached.source, 'netease');
    });
  } finally { await h.cleanup(); }
}

for (const dir of dirs) { try { await rm(dir, { recursive: true, force: true }); } catch { /* gone */ } }
console.log(`\n${pass} checks passed`);
