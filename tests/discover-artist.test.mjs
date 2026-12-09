/* 歌手检索的简繁归一：曲库里是简体「周杰伦」，MusicBrainz 按别名搜到的是繁体「周杰倫」。
 * 以前本地过滤按字面比较把命中丢了 → 歌手页「未找到歌手」；现在走主机共用的 normText（简繁归一后再比）。
 * 不联网：假的 fetch 顶替 MusicBrainz。运行：node --test tests/discover-artist.test.mjs */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDiscover } from '../bundle/host/reco/discover.js'

async function withMb(artists, fn) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dshm-discover-'))
  const fetch_ = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ artists }) })
  try { return await fn(createDiscover({ storage: { dataDir } })) } finally {
    globalThis.fetch = fetch_
    await rm(dataDir, { recursive: true, force: true })
  }
}

test('简体歌手名能命中 MusicBrainz 的繁体条目', async () => {
  const artist = await withMb([{ id: 'mb-1', name: '周杰倫', score: 100, tags: [] }], (d) => d.findArtist('周杰伦'))
  assert.equal(artist?.mbid, 'mb-1')
})

test('归一后仍不相干的条目不认（防误命中）', async () => {
  const artist = await withMb([{ id: 'mb-2', name: '容祖兒', score: 100, tags: [] }], (d) => d.findArtist('陈奕迅'))
  assert.equal(artist, null)
})
