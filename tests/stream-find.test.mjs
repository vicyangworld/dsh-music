/* 跨平台找整首（bundle/host/stream-find.js）：原平台只给试听 / 放不了 → 到别的平台搜同一个录音、再问它要整首。
 * 不联网：假的 providers.search / stream.resolveStreamInfo。
 * 运行：node --test tests/stream-find.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStreamFinder, pickMatch, DURATION_TOLERANCE_MS } from '../bundle/host/stream-find.js'

const TARGET = { title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }

test('pickMatch：只认同一个录音——标题全等（或主标题 + 版本词都对）、歌手有人对上、时长差在容差内；第一位歌手对上的排前', () => {
  const out = pickMatch([
    { provider: 'qq', id: 'orig', title: 'El Dorado', artist: 'Two Steps From Hell', durationMs: 261000 }, // 原版：不是同一首
    { provider: 'qq', id: 'live', title: 'El Dorado (Dubstep Remix) (Live)', artist: 'Two Steps From Hell', durationMs: 186000 }, // 多了版本词
    { provider: 'qq', id: 'other', title: 'El Dorado (Dubstep Remix)', artist: '别人', durationMs: 186000 }, // 歌手对不上
    { provider: 'qq', id: 'short', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 31000 }, // 试听片段的时长
    { provider: 'netease', id: 'n1', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 },
    { provider: 'qq', id: 'q2', title: 'El Dorado Dubstep Remix', artist: 'Two Steps From Hell / 某人', durationMs: 185000 }, // 没括号也对；第一位歌手对上
    { provider: 'qq', id: 'q3', title: 'El Dorado (Dubstep Remix)', artist: '某人 / Two Steps From Hell', durationMs: 186000 }, // 第二位才是 → 排在后面
  ], TARGET)
  assert.deepEqual(out.map((c) => c.id), ['n1', 'q2', 'q3'])
  /* 目标没给时长 → 时长不设限，有版本的照常比 */
  assert.deepEqual(pickMatch([{ provider: 'qq', id: 'x', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 0 }], { ...TARGET, durationMs: 0 }).map((c) => c.id), ['x'])
  /* 歌词版 / 翻唱：标题不相等就不认 */
  assert.equal(pickMatch([{ provider: 'qq', id: 'l', title: 'El Dorado (Dubstep Remix) [Lyrics]', artist: 'Two Steps From Hell', durationMs: 186000 }], TARGET).length, 0)
  assert.ok(DURATION_TOLERANCE_MS >= 5000 && DURATION_TOLERANCE_MS < 20000, '容差：容得下平台标时长的出入，容不下 30 秒片段')
})

function fakeProviders({ netease, qq }) {
  const asked = []
  const providers = {
    netease: { search: async (q) => { asked.push(['search', 'netease', q]); return netease.search(q) }, stream() {} },
    qq: { search: async (q) => { asked.push(['search', 'qq', q]); return qq.search(q) }, stream() {} },
  }
  const resolves = []
  const stream = { resolveStreamInfo: async (p, id) => { resolves.push(p + ':' + id); return (p === 'netease' ? netease : qq).resolve(id) } }
  return { providers, stream, asked, resolves }
}

test('findFullTrack：原平台（skip 掉的那一条）只给试听 → 别的平台有同名录音且肯给整首 → 换过去', async () => {
  const f = fakeProviders({
    netease: { search: async () => [{ id: '190321', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: true, preview: true, url: 'https://p/30s.mp3' }) },
    qq: { search: async () => [{ id: '003a', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: true, preview: false, url: 'https://q/full.mp3', quality: 'high' }) },
  })
  const finder = createStreamFinder({ ...f, now: () => 1000 })
  const out = await finder.findFullTrack({ ...TARGET, skip: ['netease:190321'] })
  assert.deepEqual(out, { ok: true, provider: 'qq', id: '003a', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000, quality: 'high' })
  assert.deepEqual(f.asked.map((a) => a.slice(0, 2)), [['search', 'netease'], ['search', 'qq']], '有搜索的平台都搜了')
  assert.ok(f.asked.every((a) => a[2] === 'Two Steps From Hell El Dorado (Dubstep Remix)'), '查询词 = 第一位歌手 + 完整歌名（版本词留着，不然搜成原版）')
  assert.deepEqual(f.resolves, ['qq:003a'], '原平台那一条不再问')
})

test('findFullTrack：搜到的同名录音都只给试听 / 放不了 → all-restricted，带上各家的原因（不绕过限制）', async () => {
  const f = fakeProviders({
    netease: { search: async () => [{ id: '1', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: false, code: 'NO_STREAM', case: 'need-vip' }) },
    qq: { search: async () => [{ id: '2', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: true, preview: true, url: 'https://q/30s.mp3' }) },
  })
  const finder = createStreamFinder(f)
  const out = await finder.findFullTrack({ ...TARGET, skip: ['netease:1'] })
  assert.deepEqual(out, { ok: false, reason: 'all-restricted', searched: ['netease', 'qq'], cases: [{ provider: 'qq', case: 'preview' }] })
})

test('findFullTrack：搜了没有同名录音 → no-match；一家搜索挂了不连坐；结果留 10 分钟缓存', async () => {
  let clock = 5000
  const f = fakeProviders({
    netease: { search: async () => { throw new Error('风控') }, resolve: async () => null },
    qq: { search: async () => [{ id: 'o', title: 'El Dorado', artist: 'Two Steps From Hell', durationMs: 261000 }], resolve: async () => ({ ok: true, preview: false }) },
  })
  const warns = []
  const finder = createStreamFinder({ ...f, now: () => clock, logger: { warn: (m) => warns.push(m) } })
  const out = await finder.findFullTrack(TARGET)
  assert.deepEqual(out, { ok: false, reason: 'no-match', searched: ['qq'] })
  assert.equal(warns.length, 1, '搜索失败记一条警告')
  await finder.findFullTrack(TARGET)
  assert.equal(f.asked.length, 2, '第二次走缓存，不再搜')
  clock += 600001
  await finder.findFullTrack(TARGET)
  assert.equal(f.asked.length, 4, '过了 10 分钟缓存失效，重新搜')
  /* 目标时长变了 = 另一条缓存键 */
  await finder.findFullTrack({ ...TARGET, durationMs: 200000 })
  assert.equal(f.asked.length, 6)
  /* 一家都没搜到、也没有兜底来源 → 还是 no-source */
  assert.deepEqual(await createStreamFinder({ providers: {}, stream: f.stream }).findFullTrack(TARGET), { ok: false, reason: 'no-source', searched: [] })
  /* 没配 finder 时：平台都搜了没有同名录音 → 照旧 no-match（兜底不改变旧行为） */
  assert.deepEqual(await createStreamFinder(f).findFullTrack({ ...TARGET, durationMs: 999000 }), { ok: false, reason: 'no-match', searched: ['qq'] })
})

/* 三十五期：平台循环搜不到 / 都只给试听时，注入的兜底来源（YouTube）接住。finder 自己负责「是同一个录音」
 * （YouTube 标题形如 "A - B (Official Audio)"，平台循环的标题全等 pickMatch 塞不进去，所以走独立注入点）。 */
test('findFullTrack：平台搜不到同名录音 → 兜底来源命中 → 换过去（和平台换源同形的回包）', async () => {
  const asked = []
  const f = fakeProviders({
    netease: { search: async () => [], resolve: async () => null },
    qq: { search: async () => [{ id: 'o', title: 'El Dorado', artist: 'Two Steps From Hell', durationMs: 261000 }], resolve: async () => ({ ok: true, preview: false }) },
  })
  const finder = createStreamFinder({
    ...f,
    finder: async (input) => {
      asked.push(input)
      if (input.title !== TARGET.title || input.artist !== TARGET.artist) return null
      return { provider: 'youtube', id: 'dQw4w9WgXcQ', durationMs: 186000, quality: 'high' }
    },
  })
  const out = await finder.findFullTrack({ ...TARGET, skip: ['netease:1'] })
  assert.deepEqual(out, { ok: true, provider: 'youtube', id: 'dQw4w9WgXcQ', title: TARGET.title, artist: TARGET.artist, durationMs: 186000, quality: 'high' })
  assert.equal(asked.length, 1, '兜底只被问一次')
  assert.deepEqual(asked[0].skip, ['netease:1'], 'skip 原样传给兜底（别回头再问同一首）')
})

test('findFullTrack：同名录音都有、但都只给试听 → 兜底来源命中 → 换过去；兜底回 null → 照旧 all-restricted', async () => {
  const f = fakeProviders({
    netease: { search: async () => [{ id: '1', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: false, code: 'NO_STREAM', case: 'need-vip' }) },
    qq: { search: async () => [{ id: '2', title: 'El Dorado (Dubstep Remix)', artist: 'Two Steps From Hell', durationMs: 186000 }], resolve: async () => ({ ok: true, preview: true, url: 'https://q/30s.mp3' }) },
  })
  const hit = createStreamFinder({ ...f, finder: async () => ({ provider: 'youtube', id: 'yt1', durationMs: 186000 }) })
  const out = await hit.findFullTrack({ ...TARGET, skip: ['netease:1'] })
  assert.equal(out.ok, true)
  assert.equal(out.provider, 'youtube')
  assert.equal(out.id, 'yt1')
  /* 兜底没有 / 没命中：照旧 all-restricted，各家的原因都在 */
  const miss = createStreamFinder({ ...f, finder: async () => null })
  assert.deepEqual(await miss.findFullTrack({ ...TARGET, skip: ['netease:1'] }),
    { ok: false, reason: 'all-restricted', searched: ['netease', 'qq'], cases: [{ provider: 'qq', case: 'preview' }] })
  /* 兜底抛错不连坐：吞掉警告，照旧 all-restricted */
  const warns = []
  const boom = createStreamFinder({ ...f, finder: async () => { throw new Error('yt-dlp 没装') }, logger: { warn: (m) => warns.push(m) } })
  assert.equal((await boom.findFullTrack({ ...TARGET, skip: ['netease:1'] })).reason, 'all-restricted')
  assert.equal(warns.length, 1, '兜底抛错记一条警告')
})

/* 下载最后兜底：兜底来源（YouTube）找的时候就顺手把直链解出来了。以前这个直链被丢掉，客户端紧接着播
 * /dsh-music/stream 时主机又解一次——第二次失败整首就放不了。现在 finder 把 url 带回来，
 * findFullTrack 交给取流服务先记着（stream.offer）；回包里照旧只有 provider + id，直链不外传。 */
test('findFullTrack：兜底来源带回直链 url → 交给取流服务记下（offer，按它说的音质档）；回包不带 url；没带 url 的兜底 / 没有 offer 的取流服务照旧', async () => {
  const f = fakeProviders({
    netease: { search: async () => [], resolve: async () => null },
    qq: { search: async () => [], resolve: async () => null },
  })
  const offered = []
  const stream = { ...f.stream, offer: (provider, id, value, quality) => { offered.push([provider, id, value, quality]); return true } }
  const url = 'https://rr---sn-abc.googlevideo.com/videoplayback?mime=m4a&id=yt1'
  const out = await createStreamFinder({ ...f, stream, finder: async () => ({ provider: 'youtube', id: 'yt1', url, durationMs: 186000, quality: 'high' }) })
    .findFullTrack(TARGET)
  assert.deepEqual(out, { ok: true, provider: 'youtube', id: 'yt1', title: TARGET.title, artist: TARGET.artist, durationMs: 186000, quality: 'high' }, '回包形状不变（不带 url）')
  assert.deepEqual(offered, [['youtube', 'yt1', { url, quality: 'high' }, 'high']], '直链交给取流服务记下')
  /* 没带 url 的兜底（老形状）：没什么可记的 */
  offered.length = 0
  await createStreamFinder({ ...f, stream, finder: async () => ({ provider: 'youtube', id: 'yt2', durationMs: 186000 }) }).findFullTrack({ ...TARGET, durationMs: 999000 })
  assert.deepEqual(offered, [], '兜底没带 url → 不记')
  /* 取流服务没有 offer（老形状）：兜底照常命中，不连坐 */
  const plain = await createStreamFinder({ ...f, finder: async () => ({ provider: 'youtube', id: 'yt3', url, durationMs: 186000 }) }).findFullTrack({ ...TARGET, durationMs: 888000 })
  assert.equal(plain.ok, true)
  assert.equal(plain.id, 'yt3')
})

test('findFullTrack：多平台并发搜索（不串行互相阻塞），并透传已登录账号 cookie 给 search', async () => {
  const events = []
  let releaseNetease
  const neteaseHold = new Promise((r) => { releaseNetease = r })
  const seenCookies = {}
  const providers = {
    netease: {
      search: async (q, opts) => {
        events.push('start:netease')
        seenCookies.netease = opts && opts.cookie
        await neteaseHold
        events.push('end:netease')
        return []
      },
      stream() {},
    },
    qq: {
      search: async (q, opts) => {
        events.push('start:qq')
        seenCookies.qq = opts && opts.cookie
        releaseNetease()
        events.push('end:qq')
        return [{ id: '003a', title: TARGET.title, artist: TARGET.artist, durationMs: 186000 }]
      },
      stream() {},
    },
  }
  const accounts = { get: (p) => (p === 'netease' ? { cookie: 'MUSIC_U=abc' } : null) }
  const stream = { resolveStreamInfo: async () => ({ ok: true, preview: false, url: 'https://q/full.mp3', quality: 'high' }) }
  const out = await createStreamFinder({ providers, stream, accounts }).findFullTrack(TARGET)
  assert.equal(out.ok, true)
  assert.equal(out.provider, 'qq')
  assert.deepEqual(events.slice(0, 2), ['start:netease', 'start:qq'], '两个平台并发起搜，不等网易云结束才搜 QQ')
  assert.equal(seenCookies.netease, 'MUSIC_U=abc', '透传已登录网易云 cookie')
  assert.equal(seenCookies.qq, undefined, '未登录平台不传 cookie')
})
