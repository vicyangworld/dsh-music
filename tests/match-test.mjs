/* 十七期：导入曲目的「正宗音源」匹配 —— 查询链 / 评分偏好原版 / 核实留档 / 候选回传 / pick 写回 / 路由 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, readdir, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildQueryChain, rankCandidates, sanitizeHit, sanitizeCandidate, toCandidate, createMatch, registerMatchRoutes, SCAN_VERSION } from '../bundle/host/match.js'
import { normalizeIsrc, versionMarkers, primaryArtist, isUnknownArtist, normText, cleanTitle, artistsOf, artistVariants } from '../bundle/host/match-text.js'
import { scoreYtEntries } from '../bundle/host/media-core.js'
import { createStorage } from '../bundle/host/storage.js'
import { createLikes, isrcFromManifest } from '../bundle/host/likes.js'

let pass = 0
const test = async (name, fn) => { await fn(); pass++; console.log('PASS:', name) }

const rec = (id, title, artists, extra = {}) => ({
  id, title, 'artist-credit': artists.map((name) => ({ name })), length: extra.length ?? null, score: extra.score ?? 100,
  'first-release-date': extra.first ?? null, video: false,
  releases: extra.releases ?? [{ title: extra.album ?? '专辑', status: 'Official', 'release-group': { 'secondary-types': extra.live ? ['Live'] : [] } }],
  tags: extra.tags ?? [],
})

await test('文本工具：ISRC 规整、主歌手、未知歌手、版本标记', () => {
  assert.equal(normalizeIsrc('gbAHS1200172'), 'GBAHS1200172')
  assert.equal(normalizeIsrc('GB-AHS-12-00172'), 'GBAHS1200172')
  assert.equal(normalizeIsrc('abc'), null); assert.equal(normalizeIsrc(null), null)
  assert.equal(primaryArtist('伍佰 & China Blue'), '伍佰'); assert.equal(primaryArtist('周杰伦 / 费玉清'), '周杰伦'); assert.equal(primaryArtist('A feat. B'), 'A')
  assert.ok(isUnknownArtist('未知歌手')); assert.ok(isUnknownArtist('')); assert.ok(!isUnknownArtist('群星组合'))
  assert.equal(normText('費玉清'), normText('费玉清')); assert.equal(normText('Bob  Dylan!'), 'bobdylan')
  assert.deepEqual(versionMarkers('Knockin\' on Heaven\'s Door (Live at the Royal Albert Hall)'), { strong: ['live'], weak: [] })
  assert.deepEqual(versionMarkers('Song (Remastered 2011)'), { strong: [], weak: [] })
  assert.deepEqual(versionMarkers('Song (Karaoke Version)'), { strong: ['karaoke'], weak: ['version'] })
  assert.deepEqual(versionMarkers('千里之外（Live版）'), { strong: ['live'], weak: [] })
  assert.deepEqual(versionMarkers('Cover Me'), { strong: ['cover'], weak: [] })
  // cleanTitle 不能把歌名中间的 "with" 当合作标记裁掉（曾把 Dancing With Your Ghost 裁成 Dancing）；feat./ft. 尾巴照旧裁
  assert.equal(cleanTitle('Dancing With Your Ghost'), 'Dancing With Your Ghost')
  assert.equal(cleanTitle('Here With You'), 'Here With You')
  assert.equal(cleanTitle('Song (with Someone)'), 'Song'); assert.equal(cleanTitle('Song feat. Someone'), 'Song')
  // 歌手名括号里是同一个人的另一个名字：拆出来各自算一个歌手，整串不再是一个「歌手」
  assert.deepEqual(artistsOf('冯沁苑(买辣椒也用券)'), ['冯沁苑', '买辣椒也用券'])
  assert.deepEqual(artistsOf('宗 哲(胡中泽)'), ['宗哲', '胡中泽'])
  assert.deepEqual(artistsOf('张茜（张惜淇）'), ['张茜', '张惜淇'])
  assert.deepEqual(artistsOf('周杰伦 / 费玉清'), ['周杰伦', '费玉清'], '无括号时行为不变')
  assert.deepEqual(artistVariants('冯沁苑(买辣椒也用券)'), ['冯沁苑', '买辣椒也用券', '冯沁苑(买辣椒也用券)'])
  assert.deepEqual(artistVariants('Two Steps From Hell / Thomas Bergersen'), ['Two Steps From Hell', 'Two Steps From Hell / Thomas Bergersen'])
  assert.deepEqual(artistVariants('周杰伦'), ['周杰伦'])
})

await test('查询链：isrc → 字段+时长 → 字段 → 去括号 → 专辑（浅层）→ 全库歌名 → dismax 自由文本（deep）', () => {
  const c = buildQueryChain({ artist: '伍佰 & China Blue', title: '痛哭的人 (Live)', album: '爱你伍佰年', durationMs: 282145, isrc: 'TWK010301001' })
  // 主歌手 伍佰 三级 → 完整歌手字串三级（同一歌手常见两种署名）→ 专辑 → 全库歌名（deep）→ 自由文本（deep）
  assert.deepEqual(c.map((s) => s.level), ['isrc', 'fields+dur', 'fields', 'fields-clean', 'fields+dur', 'fields', 'fields-clean', 'album', 'recording', 'recording-clean', 'freetext'])
  assert.equal(c[0].query, 'isrc:TWK010301001')
  assert.equal(c[1].query, 'artist:"伍佰" AND recording:"痛哭的人 (Live)" AND dur:[270145 TO 294145]')
  assert.equal(c[1].limit, 25); assert.ok(!c[1].deep)
  assert.equal(c[2].query, 'artist:"伍佰" AND recording:"痛哭的人 (Live)"')
  assert.equal(c[3].query, 'artist:"伍佰" AND recording:"痛哭的人"')
  assert.equal(c[4].query, 'artist:"伍佰 & China Blue" AND recording:"痛哭的人 (Live)" AND dur:[270145 TO 294145]')
  assert.equal(c[7].query, 'artist:"伍佰" AND release:"爱你伍佰年"')
  assert.equal(c[8].query, 'recording:"痛哭的人 (Live)"'); assert.equal(c[8].deep, true); assert.equal(c[8].limit, 50)
  assert.equal(c[9].query, 'recording:"痛哭的人"'); assert.equal(c[9].deep, true)
  assert.equal(c[10].query, '伍佰 & China Blue 痛哭的人 (Live)'); assert.deepEqual(c[10].params, { dismax: 'true' }); assert.equal(c[10].deep, true)
  // 去括号的歌名单独成一级（在原歌名之后）
  const c2 = buildQueryChain({ artist: '周杰伦', title: '千里之外 (Remastered 2011)', album: '依然范特西' })
  assert.deepEqual(c2.map((s) => s.level), ['fields', 'fields-clean', 'album', 'recording', 'recording-clean', 'freetext'])
  assert.equal(c2[1].query, 'artist:"周杰伦" AND recording:"千里之外"')
  // 未知歌手：只按歌名找；Lucene 特殊字符转义
  const c3 = buildQueryChain({ artist: '未知歌手', title: 'A "Quote" & (Bracket)' })
  assert.deepEqual(c3.map((s) => s.level), ['fields', 'fields-clean', 'recording', 'recording-clean', 'freetext'])
  assert.equal(c3[0].query, 'recording:"A \\"Quote\\" & (Bracket)"')
  // 多歌手条目：主歌手先查，再查完整字串
  const c4 = buildQueryChain({ artist: '周杰伦 / 费玉清', title: '千里之外' })
  assert.equal(c4[0].query, 'artist:"周杰伦" AND recording:"千里之外"')
  assert.equal(c4[1].query, 'artist:"周杰伦 / 费玉清" AND recording:"千里之外"')
  // 歌手括号里的别名也各查一遍 artist: 字段（MB 上「起风了」只署「买辣椒也用券」）
  const c5 = buildQueryChain({ artist: '冯沁苑(买辣椒也用券)', title: '起风了', album: '起风了', durationMs: 325868 })
  assert.deepEqual(c5.map((s) => s.level), ['fields+dur', 'fields', 'fields+dur', 'fields', 'fields+dur', 'fields', 'album', 'recording', 'freetext'])
  assert.equal(c5[0].query, 'artist:"冯沁苑" AND recording:"起风了" AND dur:[313868 TO 337868]')
  assert.equal(c5[2].query, 'artist:"买辣椒也用券" AND recording:"起风了" AND dur:[313868 TO 337868]')
  assert.equal(c5[4].query, 'artist:"冯沁苑(买辣椒也用券)" AND recording:"起风了" AND dur:[313868 TO 337868]')
  assert.equal(c5[6].query, 'artist:"冯沁苑" AND release:"起风了"', '专辑级用第一个写法')
  // 歌名里的 with 不再触发「去括号」级（cleanTitle 与原歌名相同 → 没有 fields-clean / recording-clean）
  const c6 = buildQueryChain({ artist: 'Sasha Alex Sloan', title: 'Dancing With Your Ghost', album: 'Dancing With Your Ghost', durationMs: 197787 })
  assert.deepEqual(c6.map((s) => s.level), ['fields+dur', 'fields', 'album', 'recording', 'freetext'])
})

await test('评分：原版 > 现场 bootleg > 翻唱；时长/专辑/版本标记/官方发行各就各位；歌手对不上只能当候选', () => {
  const item = { artist: 'Bob Dylan', title: "Knockin' on Heaven's Door", album: 'Pat Garrett & Billy The Kid', durationMs: 150933 }
  const original = toCandidate(rec('orig', "Knockin' on Heaven's Door", ['Bob Dylan'], { length: 150933, first: '1973-07-13', score: 43, releases: Array.from({ length: 5 }, () => ({ title: 'Pat Garrett & Billy The Kid', status: 'Official', 'release-group': {} })) }), 'fields', 'q')
  const bootlegLive = toCandidate(rec('live', "Knockin' on Heaven's Door", ['Bob Dylan'], { length: 278200, first: '1997', releases: [{ title: 'Satisfied Man', status: 'Bootleg', 'release-group': { 'secondary-types': ['Live'] } }] }), 'fields', 'q')
  const cover = toCandidate(rec('gnr', "Knockin' on Heaven's Door", ['Guns N\' Roses'], { length: 287000, first: '1987', releases: [{ title: 'Use Your Illusion II', status: 'Official', 'release-group': {} }] }), 'freetext', 'q')
  const titledLive = toCandidate(rec('live2', "Knockin' on Heaven's Door (Live)", ['Bob Dylan'], { length: 258613, first: '1994', releases: [{ title: 'MTV Unplugged', status: 'Official', 'release-group': { 'secondary-types': ['Live'] } }] }), 'fields', 'q')
  const r = rankCandidates(item, [cover, bootlegLive, titledLive, original])
  assert.equal(r.hit.id, 'orig', '原版（时长一致 + 官方专辑 + 首次发行早）必须排第一')
  assert.deepEqual(r.eligible.map((x) => x.id), ['orig', 'live', 'live2'], '翻唱（歌手对不上）不能进 eligible；两种现场版都排在原版之后')
  assert.deepEqual(r.ranked.map((x) => x.id), ['orig', 'live', 'live2', 'gnr'])
  const d = Object.fromEntries(r.details.map((x) => [x.hit.id, x]))
  assert.ok(d.orig.score > d.live.score + 20 && d.live.score > d.live2.score, JSON.stringify(r.details.map((x) => [x.hit.id, x.score])))
  assert.ok(d.live.reasons.some((x) => x.startsWith('duration-off')) && d.live.reasons.includes('live-release') && d.live.reasons.includes('no-official-release'))
  assert.ok(d.live2.reasons.includes('version:live') && !d.live2.reasons.includes('live-release'), '标题已带 live 就不再按现场发行二次扣分')
  assert.ok(d.gnr.reasons.includes('artist-mismatch'))
  // 目标标题自己带 live：候选的 live 标记不再扣分
  const r2 = rankCandidates({ artist: 'Bob Dylan', title: "Knockin' on Heaven's Door (Live)" }, [titledLive, original])
  assert.equal(r2.hit.id, 'live2')
  // 专辑同名加分：两首同歌手同歌名，专辑对得上的赢
  const a1 = toCandidate(rec('a1', '千里之外', ['周杰伦'], { album: '依然范特西' }), 'q', 'q')
  const a2 = toCandidate(rec('a2', '千里之外', ['周杰伦'], { album: '黃金甲', first: '2006-09-05' }), 'q', 'q')
  const r3 = rankCandidates({ artist: '周杰伦', title: '千里之外', album: '依然范特西' }, [a2, a1])
  assert.equal(r3.hit.id, 'a1')
  // 旧语义保留：歌名对不上 / 非歌曲项 / 无核实记录 / 视频 都不要；歌手未知只看歌名
  assert.equal(rankCandidates(item, [{ kind: 'song', artist: 'Bob Dylan', title: '别的歌', verification: {} }]).hit, null)
  assert.equal(rankCandidates(item, [{ kind: 'artist', title: "Knockin' on Heaven's Door", verification: {} }]).hit, null)
  assert.equal(rankCandidates(item, [{ kind: 'song', artist: 'Bob Dylan', title: "Knockin' on Heaven's Door" }]).hit, null)
  assert.equal(rankCandidates(item, [{ kind: 'song', artist: 'Bob Dylan', title: "Knockin' on Heaven's Door", verification: {}, video: true }]).hit, null)
  assert.ok(rankCandidates({ artist: '未知歌手', title: '因为爱情' }, [toCandidate(rec('x', '因为爱情', ['王菲']), 'q', 'q')]).hit)
})

await test('中日韩歌名的前后缀容差：「序幕：天地孤影任我行」=「天地孤影任我行」（差 ≤3 字且一方包含另一方）；拉丁歌名仍按 0.8 长度比', () => {
  const item = { artist: '陈勋奇', title: '天地孤影任我行', durationMs: 169667 }
  const cue = toCandidate(rec('cue', '序幕：天地孤影任我行', ['陳勳奇'], { length: 168666, first: '1994' }), 'fields+dur', 'q')
  const r = rankCandidates(item, [cue])
  assert.equal(r.hit && r.hit.id, 'cue', '繁体歌手 + 带「序幕：」前缀的录音就是同一首（时长只差 1 秒）')
  const d = r.details.find((x) => x.hit.id === 'cue')
  assert.ok(d.reasons.includes('near-title') && !d.reasons.includes('artist-mismatch'))
  // 不包含的仍然不行；差太多字（>3）也不行；拉丁歌名 "Love" 不能匹配 "Love Story"
  assert.equal(rankCandidates(item, [toCandidate(rec('n1', '天地任我行', ['陈勋奇']), 'q', 'q')]).hit, null)
  assert.equal(rankCandidates({ artist: '周传雄', title: '男人海洋' }, [toCandidate(rec('n2', '男人海洋之当爱已成往事', ['周传雄']), 'q', 'q')]).hit, null)
  assert.equal(rankCandidates({ artist: 'X', title: 'Love' }, [toCandidate(rec('n3', 'Love Story', ['X']), 'q', 'q')]).hit, null)
  // 括号别名歌手：「冯沁苑(买辣椒也用券)」的录音在 MB 只署「买辣椒也用券」→ 歌手对得上
  const r2 = rankCandidates({ artist: '冯沁苑(买辣椒也用券)', title: '起风了', durationMs: 325868 }, [toCandidate(rec('qf', '起风了', ['买辣椒也用券'], { length: 325903 }), 'q', 'q')])
  assert.equal(r2.hit && r2.hit.id, 'qf'); assert.equal(r2.details[0].cover, 1); assert.equal(r2.details[0].coverTotal, 2)
})

await test('sanitize：hit 只保留入库字段；候选带判断依据', () => {
  const h = sanitizeHit({ kind: 'song', id: 'r1', artist: 'a', title: 't', album: 'al', durationMs: 1000, verification: { source: 'MusicBrainz' }, extra: 'x' })
  assert.deepEqual(Object.keys(h).sort(), ['album', 'artist', 'durationMs', 'id', 'kind', 'source', 'title', 'verification'])
  assert.equal(sanitizeHit(null), null)
  const c = sanitizeCandidate({ ...h, firstReleaseDate: '1973', releases: 5, official: 3, live: false }, { score: 42, artistOk: true, reasons: ['clean-title'] })
  assert.equal(c.score, 42); assert.equal(c.artistOk, true); assert.deepEqual(c.reasons, ['clean-title']); assert.equal(c.firstReleaseDate, '1973'); assert.equal(c.releases, 5); assert.equal(c.official, 3)
})

/* ---- 与真实 likes + 注入的 MusicBrainz stub 协作 ---- */
{
  const dir = await mkdtemp(join(tmpdir(), 'dshm-match-'))
  const storage = createStorage({ dataDir: join(dir, 'data') })
  const recs = {}
  const library = { snapshot: () => ({ tracks: [] }), ensureScanned: async () => {}, getRecord: (id) => recs[id] || null }
  const logger = { warn: () => {} }
  const likes = createLikes({ storage, library, logger })
  await likes.importItems('netease', [
    { platformId: 2, title: '痛哭的人', artist: '伍佰 & China Blue', durationMs: 282145, album: '爱你伍佰年' },
    { platformId: 3, title: '查无此歌', artist: '无名氏' },
    { platformId: 4, title: '原版难寻', artist: '某人', durationMs: 200000 },
    { platformId: 5, title: '带码的歌', artist: '甲', isrc: 'gbahs1200172' },
    { platformId: 6, title: 'Unbreakable', artist: 'Two Steps From Hell / Thomas Bergersen', durationMs: 256560 },
  ])
  const calls = []
  let failNext = false
  const hit = rec('r9', '痛哭的人', ['伍佰 & China Blue'], { length: 282145, album: '爱你伍佰年', first: '1998' })
  const fetchJson = async (url) => {
    const q = new URL(url).searchParams.get('query') || ''
    calls.push(q)
    if (failNext) { failNext = false; throw new Error('MusicBrainz HTTP 429') }
    if (q === 'isrc:GBAHS1200172') return { recordings: [rec('isrc1', '带码的歌', ['甲'])] }
    if (q.startsWith('artist:"伍佰" AND recording:"痛哭的人"')) return { recordings: [hit] }
    if (/unbreakable/i.test(q)) {
      // MB 上这首录音只署 Thomas Bergersen：所有带 artist: 的浅层查询都是 0；全库歌名只有别的歌手；自由文本才带出 Thomas Bergersen
      if (q.startsWith('artist:')) return { recordings: [] }
      if (q.startsWith('recording:')) return { recordings: [rec('wp', 'Unbreakable', ['Winds of Plague'], { length: 256413 })] }
      return { recordings: [rec('wp', 'Unbreakable', ['Winds of Plague'], { length: 256413 }), rec('tb', 'Unbreakable', ['Thomas Bergersen'], { length: 256560 })] }
    }
    if (q.includes('原版难寻')) {
      // 字段查询只有翻唱（歌手对不上）→ 当候选回传；全库歌名有原版
      if (q.startsWith('recording:')) return { recordings: [rec('deep1', '原版难寻', ['某人'], { length: 200000 })] }
      return { recordings: [rec('c1', '原版难寻', ['翻唱歌手'], { length: 201000 }), rec('c2', '原版难寻 (Live)', ['翻唱歌手'], { length: 240000 })] }
    }
    return { recordings: [] }
  }
  const matcher = createMatch({ storage, likes, logger, fetchJson })

  await test('浅层匹配（后台扫描口径）：字段查询命中即停，写回 found + 留档', async () => {
    calls.length = 0
    const r = await matcher.match(await likes.get('伍佰 & china blue::痛哭的人'), { key: '伍佰 & china blue::痛哭的人', deep: false })
    assert.equal(r.hit.id, 'r9'); assert.equal(r.level, 'fields+dur', '有时长先走 字段+时长 这一级'); assert.deepEqual(r.candidates, [])
    assert.deepEqual(calls, ['artist:"伍佰" AND recording:"痛哭的人" AND dur:[270145 TO 294145]'])
    const src = (await likes.get('伍佰 & china blue::痛哭的人')).source
    assert.equal(src.status, 'found'); assert.equal(src.hit.id, 'r9'); assert.equal(src.v, SCAN_VERSION); assert.equal('junk' in src.hit, false)
    assert.equal(src.hit.verification.source, 'MusicBrainz')
    assert.equal(src.hit.verification.url, 'https://musicbrainz.org/recording/r9')
    // 留档：下载管线 validate 会交叉比对 verifications/<raw-key>.json（archiveKey = sha1(artist::title) 前 16 位）
    const files = await readdir(join(dir, 'data', 'verifications'))
    assert.equal(files.length, 1)
    const archived = JSON.parse(await readFile(join(dir, 'data', 'verifications', files[0]), 'utf8'))
    const records = Array.isArray(archived) ? archived : [archived]
    assert.ok(records.some((x) => x.verification && x.verification.url === 'https://musicbrainz.org/recording/r9'))
  })

  await test('ISRC 优先：有码直接 isrc: 查，第一级就命中', async () => {
    calls.length = 0
    const r = await matcher.match(await likes.get('甲::带码的歌'), { key: '甲::带码的歌', deep: false })
    assert.equal(r.hit.id, 'isrc1'); assert.equal(r.level, 'isrc'); assert.deepEqual(calls, ['isrc:GBAHS1200172'])
  })

  await test('浅层找不到 → none（带最接近的候选）；deep 再走全库歌名找到原版', async () => {
    calls.length = 0
    let r = await matcher.match(await likes.get('某人::原版难寻'), { key: '某人::原版难寻', deep: false })
    assert.equal(r.hit, null); assert.equal(r.level, 'fields+dur', '候选来自第一级（歌手对不上，只能当候选）')
    assert.deepEqual(r.candidates.map((c) => c.id), ['c1', 'c2'])
    assert.ok(r.candidates.every((c) => c.artistOk === false))
    let src = (await likes.get('某人::原版难寻')).source
    assert.equal(src.status, 'none'); assert.equal(src.hit, null); assert.equal(src.candidates.length, 2)
    assert.deepEqual(calls, ['artist:"某人" AND recording:"原版难寻" AND dur:[188000 TO 212000]', 'artist:"某人" AND recording:"原版难寻"'])
    calls.length = 0
    r = await matcher.match(await likes.get('某人::原版难寻'), { key: '某人::原版难寻' })
    assert.equal(r.hit.id, 'deep1'); assert.equal(r.level, 'recording')
    assert.deepEqual(r.searched, ['fields+dur', 'fields', 'recording'])
    src = (await likes.get('某人::原版难寻')).source
    assert.equal(src.status, 'found'); assert.equal(src.hit.id, 'deep1')
  })

  await test('deepOnMiss（一键入库口径）：浅层一个候选都没有才走 deep 级；浅层已有候选（只是歌手对不上）就不再多花请求', async () => {
    calls.length = 0
    const key = 'two steps from hell / thomas bergersen::unbreakable'
    let r = await matcher.match(await likes.get(key), { key, deep: false })
    assert.equal(r.hit, null, '纯浅层： artist:"Two Steps From Hell" 全是 0 → none')
    assert.deepEqual(r.searched, ['fields+dur', 'fields', 'fields+dur', 'fields'])
    calls.length = 0
    r = await matcher.match(await likes.get(key), { key, deep: false, deepOnMiss: true })
    assert.equal(r.hit && r.hit.id, 'tb', 'deepOnMiss：浅链全空 → 继续走 recording / freetext，自由文本带出 Thomas Bergersen 的原版')
    assert.equal(r.level, 'freetext')
    assert.deepEqual(r.searched, ['fields+dur', 'fields', 'fields+dur', 'fields', 'recording', 'freetext'])
    assert.equal((await likes.get(key)).source.status, 'found')
    // 浅层已有歌名对得上、歌手对不上的候选 → fallback 非空 → 不走 deep（deep 会带回同一批，白花 3 个请求）
    calls.length = 0
    r = await matcher.match(await likes.get('某人::原版难寻'), { key: '某人::原版难寻', deep: false, deepOnMiss: true })
    assert.equal(r.hit, null)
    assert.deepEqual(calls, ['artist:"某人" AND recording:"原版难寻" AND dur:[188000 TO 212000]', 'artist:"某人" AND recording:"原版难寻"'])
  })

  await test('pick：用户在候选里选定 → 从上次写回的候选取，核实留档后写回 found；过期 404', async () => {
    await likes.setSource('某人::原版难寻', { status: 'none', checkedAt: 1, query: 'q', level: 'fields', hit: null, v: SCAN_VERSION,
      candidates: [{ kind: 'song', id: 'c1', artist: '翻唱歌手', title: '原版难寻', album: null, durationMs: 201000, source: 'musicbrainz', verification: { source: 'MusicBrainz', url: 'https://musicbrainz.org/recording/c1', verifiedAt: 1, note: 'x' } }] })
    calls.length = 0
    const r = await matcher.match(await likes.get('某人::原版难寻'), { key: '某人::原版难寻', pick: 'c1' })
    assert.equal(r.hit.id, 'c1'); assert.equal(r.level, 'pick'); assert.deepEqual(calls, [], 'pick 不联网')
    assert.equal((await likes.get('某人::原版难寻')).source.status, 'found')
    await assert.rejects(matcher.match(await likes.get('某人::原版难寻'), { key: '某人::原版难寻', pick: 'nope' }), /候选不存在或已过期/)
  })

  await test('联网失败：错误带 MusicBrainz 字样向上抛（扫描回队重试）', async () => {
    failNext = true
    await assert.rejects(matcher.match({ artist: '无名氏', title: '查无此歌' }), /MusicBrainz 匹配失败：MusicBrainz HTTP 429/)
  })

  await test('路由：POST /dsh-music/api/library/match；缺参 400；pick 过期 404；GET 405', async () => {
    let handler = null
    const webServer = { register: (r) => { handler = r.handler; return () => {} } }
    const disposers = registerMatchRoutes(webServer, { match: matcher, logger })
    assert.equal(disposers.length, 1)
    const call = async (method, body) => {
      const req = { method, on(ev, f) { if (ev === 'data') setTimeout(() => body && f(Buffer.from(JSON.stringify(body))), 0); if (ev === 'end') setTimeout(f, 1); }, destroy() {} }
      const res = { code: 0, body: null, writeHead(code, headers) { this.code = code; this.headers = headers }, end(b) { this.body = b } }
      await handler(req, res)
      return { code: res.code, body: res.body ? JSON.parse(res.body) : null, headers: res.headers }
    }
    const bad = await call('POST', { artist: 'x' })
    assert.equal(bad.code, 400); assert.equal(bad.body.error, '缺少歌手名 artist 或歌名 title')
    const m = await call('POST', { artist: '伍佰 & China Blue', title: '痛哭的人', durationMs: 282145, key: '伍佰 & china blue::痛哭的人', deep: false })
    assert.equal(m.code, 200); assert.equal(m.body.hit.id, 'r9'); assert.equal(m.headers['Cache-Control'], 'no-store')
    const nf = await call('POST', { artist: '某人', title: '原版难寻', key: '某人::原版难寻', pick: 'nope' })
    assert.equal(nf.code, 404); assert.equal(nf.body.error, '候选不存在或已过期，请重新搜索')
    const mm = await call('GET', null)
    assert.equal(mm.code, 405)
  })

  await test('likes 条目带 isrc：importItems / set 都能存，list 原样带出', async () => {
    const items = (await likes.list()).items
    assert.equal(items.find((it) => it.title === '带码的歌').isrc, 'GBAHS1200172')
    await likes.set({ artist: '带码歌手', title: '带码歌二', liked: true, isrc: 'US-ABC-12-34567' })
    assert.equal((await likes.get('带码歌手::带码歌二')).isrc, 'USABC1234567')
    assert.equal('isrc' in (await likes.get('某人::原版难寻')), false)
  })

  await test('spotify-liked 来源的曲目：按文件名反查 ~/Music/spotify-liked/manifest.json 补 isrc（只读、按 mtime 缓存、其他目录不管）', async () => {
    const base = join(dir, 'data')
    const sd = join(base, 'spotify-liked')
    await mkdir(sd, { recursive: true })
    const mp = join(sd, 'manifest.json')
    await writeFile(mp, JSON.stringify([
      { artist: 'Fall Out Boy', title: 'Centuries', duration_ms: 1000, isrc: 'usum71412644' },
      { artist: '甲', title: 'B: 回声？', isrc: 'NOPE' },
      { artist: '无码', title: '没写 isrc 键' },
    ]))
    const file = join(sd, 'Fall Out Boy - Centuries.m4a')
    const noCode = join(sd, '无码 - 没写 isrc 键.m4a')
    assert.equal(await isrcFromManifest({ filePath: file, source: 'spotify-liked' }), 'USUM71412644')
    assert.equal(await isrcFromManifest({ filePath: join(sd, '甲 - B_ 回声？.m4a') }), null, '非法码不当 isrc')
    assert.equal(await isrcFromManifest({ filePath: noCode }), null)
    assert.equal(await isrcFromManifest({ filePath: join(base, 'dsh-music', 'Fall Out Boy - Centuries.m4a') }), null, '目录不叫 spotify-liked 不查')
    assert.equal(await isrcFromManifest(null), null)
    recs['a'.repeat(16)] = { filePath: file, source: 'spotify-liked', meta: { artist: 'Fall Out Boy', title: 'Centuries', album: 'x', duration: 1 } }
    recs['b'.repeat(16)] = { filePath: noCode, source: 'spotify-liked', meta: { artist: '无码', title: '没写 isrc 键' } }
    await likes.set({ trackId: 'a'.repeat(16), liked: true })
    assert.equal((await likes.get('fall out boy::centuries')).isrc, 'USUM71412644', 'set() 走 resolveInput → 从 manifest 补码')
    await likes.set({ trackId: 'b'.repeat(16), liked: true })
    assert.equal('isrc' in (await likes.get('无码::没写 isrc 键')), false)
    /* manifest 变了（mtime/内容）→ 重新读 */
    await new Promise((r) => setTimeout(r, 8))
    await writeFile(mp, JSON.stringify([{ artist: '无码', title: '没写 isrc 键', isrc: 'ZZABC1234567' }]))
    assert.equal(await isrcFromManifest({ filePath: noCode }), 'ZZABC1234567')
  })

  await test('YouTube 候选打分：排除翻唱/歌词/卡拉OK，偏好歌手频道与时长一致', () => {
    const meta = { artist: '周杰伦', title: '千里之外', targetS: 252 }
    const e = (id, title, extra = {}) => ({ id, title, duration: extra.d ?? 252, channel: extra.ch ?? '', view_count: extra.v ?? 0, track: extra.track })
    const r = scoreYtEntries([
      e('cover', '千里之外（翻唱版）', { ch: '某翻唱' }),
      e('lyrics', '周杰伦 - 千里之外 Lyrics', { ch: 'Vevo' }),
      e('kara', '千里之外 KTV 卡拉OK'),
      e('live', '周杰伦 - 千里之外 (Live)', { ch: 'Jay Chou - Topic' }),
      e('official', '周杰伦 - 千里之外', { ch: 'Jay Chou - Topic', track: '千里之外', v: 5000000 }),
      e('other', '周杰伦 - 千里之外', { ch: '某个用户', d: 262 }),
    ], meta)
    assert.equal(r.best.id, 'official')
    assert.deepEqual(r.ranked.slice(0, 2).map((x) => x.entry.id), ['official', 'other'])
    assert.ok(r.ranked.find((x) => x.entry.id === 'cover').reasons[0].startsWith('bad:'))
    // 目标标题自带 live：live 版不排除
    const r2 = scoreYtEntries([e('live', '周杰伦 - 千里之外 (Live)'), e('studio', '周杰伦 - 千里之外')], { artist: '周杰伦', title: '千里之外 (Live)' })
    assert.ok(r2.ranked.every((x) => x.score > -100))
    // 全被排除 → 退回按时长最接近
    const r3 = scoreYtEntries([e('a', '千里之外 cover', { d: 300 }), e('b', '千里之外 karaoke', { d: 252 })], meta)
    assert.equal(r3.best.id, 'b'); assert.deepEqual(r3.ranked[0].reasons, ['fallback-duration'])
    assert.equal(scoreYtEntries([], meta), null)
  })

  await rm(dir, { recursive: true, force: true })
}
console.log(`全部通过（音源匹配：${pass} 项）`)
