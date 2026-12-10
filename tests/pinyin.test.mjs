/** §3.12 拼音首字母搜索：表、匹配口径、主机 localSearch、路由，以及客户端内嵌块与主机逐字节一致。
 *  不联网、不吃本机数据。node --test tests/pinyin.test.mjs */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PINYIN_ALT, PINYIN_INITIALS } from '../bundle/host/pinyin-table.js'
import { PINYIN_CACHE_MAX, initialsSeq, isLatinQuery, matchInitials, pinyinCacheSize, queryMatcher } from '../bundle/host/pinyin.js'
import { normalizeZh } from '../bundle/host/t2s.js'
import { createSearch, registerSearchRoutes } from '../bundle/host/search.js'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = 0x4E00
const at = (ch) => PINYIN_INITIALS[ch.codePointAt(0) - BASE]

/* [搜索词, 文本, 该不该命中] —— 主机和客户端内嵌的那一份跑的是同一张表 */
const CASES = [
  ['zjl', '周杰伦', true], ['ZJL', '周杰伦', true], ['zjl', '週杰倫', true], ['zjl', '七里香', false],
  ['zjx', '周杰伦', false], ['zhoujielun', '周杰伦', false], ['yequ', '夜曲', false],
  ['yq', '夜曲', true], ['zjlfyq', '周杰伦 & 费玉清', true], ['fyq', '周杰伦 & 费玉清', true],
  ['cq', '重庆', true], ['zq', '重庆', true], ['zc', '重庆', false],
  ['zc', '长城', true], ['cs', '长沙', true], ['yh', '银行门口', true], ['xh', '银行门口', false], ['hang', '银行门口', false],
  ['sm', '什么', true], ['sy', '什么', true], ['qh', '青花瓷', true], ['qc', '青花瓷', false], ['yj', '遇見', true],
  ['mj', 'Michael Jackson', true], ['mj', 'MichaelJackson', false], ['ts', 'Taylor Swift', true],
  ['jc', 'Jay Chou', true], ['jay', 'Jay Chou', true], ['ls', 'Love Story', true],
  ['ds', "Don't Stop", true], ['dt', "Don't Stop", false], ['iml', "It's My Life", true], ['b4', 'B42 x', true],
  ['周杰伦', '周杰伦《七里香》', true], ['周杰伦', '七里香', false], ['晴天', '晴天 (Live)', true],
  ['a', '爱', false], ['a', 'a-ha', true], ['e', '而', false],
  ['zjl', null, false], ['周杰伦', undefined, false], ['zjl', '', false],
]

test('表：基本区 20,902 个字按码位排成一条字符串，每字一个字母，查不到读音用 *', () => {
  assert.equal(PINYIN_INITIALS.length, 0x9FA5 - BASE + 1)
  assert.match(PINYIN_INITIALS, /^[a-z*]+$/)
  assert.equal(new Set(PINYIN_INITIALS.replace(/\*/g, '')).size, 23, '23 个字母：i / u / v 只当韵母，不做声母')
  assert.ok(!/[iuv]/.test(PINYIN_INITIALS), '表里没有 i / u / v')
  const spot = [['周', 'z'], ['杰', 'j'], ['伦', 'l'], ['庆', 'q'], ['蓝', 'l'], ['夜', 'y'], ['曲', 'q'], ['青', 'q'],
    ['花', 'h'], ['爱', 'a'], ['而', 'e'], ['一', 'y'], ['重', 'z'], ['行', 'x'], ['长', 'c'], ['乐', 'l'], ['调', 't'],
    ['週', 'z'], ['傑', 'j'], ['倫', 'l'], ['愛', 'a']]
  for (const [ch, letter] of spot) assert.equal(at(ch), letter, ch)
  assert.equal(at('龥'), '*', '基本区最后一个字没有读音')
})

test('多音字：其它读音的首字母另记一张小表，常用读音不重复记', () => {
  const entries = Object.entries(PINYIN_ALT)
  assert.ok(entries.length >= 1900, `多音字条数 ${entries.length}`)
  for (const [key, value] of entries) {
    const code = Number(key)
    assert.ok(code >= BASE && code <= 0x9FA5, `码点越界 ${key}`)
    assert.match(value, /^[a-z]+$/, `${key}=${value}`)
    assert.ok(!value.includes(at(String.fromCodePoint(code))), `${key} 不该重复常用读音`)
  }
  assert.equal(PINYIN_ALT[0x91CD], 'c', '重 zhong / chong')
  assert.equal(PINYIN_ALT[0x884C], 'h', '行 xing / hang')
  assert.equal(PINYIN_ALT[0x957F], 'z', '长 chang / zhang')
  assert.equal(PINYIN_ALT[0x4E50], 'y', '乐 le / yue')
  assert.equal(PINYIN_ALT[0x8C03], 'dz', '调 tiao / diao / zhuo')
})

test('首字母序列：汉字一位（多音字的几个读音挤在一位里）、字母数字各一位、空格标点跳过；英文单词另留一路词首字母', () => {
  assert.deepEqual(initialsSeq('周杰伦'), { chars: ['z', 'j', 'l'], words: ['z', 'j', 'l'] })
  assert.deepEqual(initialsSeq('重庆'), { chars: ['zc', 'q'], words: ['zc', 'q'] })
  assert.equal(initialsSeq('周杰伦').words, initialsSeq('周杰伦').chars, '纯汉字两路是同一个数组')
  assert.deepEqual(initialsSeq('Jay Chou'), { chars: ['j', 'a', 'y', 'c', 'h', 'o', 'u'], words: ['j', 'c'] })
  assert.deepEqual(initialsSeq("Don't Stop"), { chars: ['d', 'o', 'n', 't', 's', 't', 'o', 'p'], words: ['d', 's'] })
  assert.deepEqual(initialsSeq('B42 x'), { chars: ['b', '4', '2', 'x'], words: ['b', 'x'] })
  assert.deepEqual(initialsSeq('七里香，2004'), { chars: ['q', 'l', 'x', '2', '0', '0', '4'], words: ['q', 'l', 'x', '2'] })
  assert.deepEqual(initialsSeq('龥 ①，。'), { chars: [], words: [] }, '没读音的字和符号不算位')
  assert.deepEqual(initialsSeq(null), { chars: [], words: [] })
  assert.equal(initialsSeq('周杰伦'), initialsSeq('周杰倫'.replace('倫', '伦')), '按文本缓存：同一份文本同一个对象')
})

test('匹配：连续几位、任意起点；多音字任一读音算；同一位的两个读音不算两位；不做全拼', () => {
  for (const [q, text, want] of CASES) {
    const lower = q.toLowerCase()
    if (!isLatinQuery(lower)) continue
    assert.equal(matchInitials(text, lower), want, `${q} × ${text}`)
  }
})

test('搜索词规则：纯英文字母且至少 2 位才走首字母（不分大小写；数字、空格、连字符、汉字都不算）', () => {
  for (const q of ['zjl', 'jay', 'mj', 'lovestory']) assert.ok(isLatinQuery(q), q)
  for (const q of ['a', 'z1', '周', 'a b', '', 'jay-chou', 'zjl ']) assert.ok(!isLatinQuery(q), q)
  assert.equal(queryMatcher('  ZJL ').latin, 'zjl')
  assert.equal(queryMatcher('  ZJL ').nq, 'zjl')
  assert.equal(queryMatcher('周杰伦').latin, null, '汉字搜索词只走子串')
  assert.equal(queryMatcher('a').latin, null, '单个字母只走子串')
  assert.equal(queryMatcher('').nq, '')
})

test('queryMatcher：归一后的子串命中，或首字母命中；多字段任一命中；字段缺了不抛', () => {
  for (const [q, text, want] of CASES) {
    assert.equal(queryMatcher(q).hit(text), want, `${q} × ${text}`)
    assert.equal(queryMatcher(q).hit('不含任何搜索词', text), want, `${q} × (别的字段, ${text})`)
  }
  assert.ok(queryMatcher('zjl').hit('七里香', '周杰伦'), '歌手字段命中')
  assert.ok(!queryMatcher('zjl').hit('七里香', '林俊杰'), '都不命中')
  assert.ok(queryMatcher('光輝歲月'.replace('光輝歲月', '光辉岁月')).hit('光輝歲月'), '简体搜索词命中繁体文本（子串一路，与改动前一致）')
})

test('缓存：按文本记首字母序列，到上限整表清空重来（不漏匹配）', () => {
  for (let i = 0; i < PINYIN_CACHE_MAX + 50; i++) initialsSeq(`缓存-${i}`)
  assert.ok(pinyinCacheSize() <= PINYIN_CACHE_MAX)
  assert.deepEqual(initialsSeq('周杰伦').chars, ['z', 'j', 'l'])
})

const tr = (id, title, artist, album) => ({ id, title, artist, album })
const LIB = [
  tr('a1', '七里香', '周杰伦', '七里香'),
  tr('a2', '夜曲', '周杰伦', '十一月的萧邦'),
  tr('a3', '重庆', '某某', '山城'),
  tr('a4', 'Billie Jean', 'Michael Jackson', 'Thriller'),
  tr('a5', '遇見', '孫燕姿', '自選輯'),
  tr('a6', '稻香', '周杰伦', '魔杰座'),
  tr('a7', '', '', null),
  tr('a8', '晴天', '周杰伦', '叶惠美'),
]
const mkLibrary = () => ({ ensureScanned: async () => {}, snapshot: () => ({ tracks: LIB }) })
const ids = (list) => list.map((x) => x.id)

test('主机 localSearch：zjl 找到周杰伦的歌（歌手一路）、cq 找到重庆；汉字搜索词的行为不变', () => {
  const { localSearch } = createSearch({ library: mkLibrary(), logger: { warn() {} } })
  assert.deepEqual(ids(localSearch('zjl', 'song')), ['a1', 'a2', 'a6', 'a8'])
  assert.deepEqual(ids(localSearch('ZJL', 'song')), ['a1', 'a2', 'a6', 'a8'], '不分大小写')
  assert.deepEqual(ids(localSearch('cq', 'song')), ['a3'])
  assert.deepEqual(ids(localSearch('yq', 'song')), ['a2'])
  assert.deepEqual(ids(localSearch('mj', 'song')), ['a4', 'a6'], '英文按词首字母（a6 是专辑名「魔杰座」的 m / j）')
  assert.deepEqual(ids(localSearch('yj', 'song')), ['a5'], '繁体文本也认')
  assert.deepEqual(ids(localSearch('周杰伦', 'song')), ['a1', 'a2', 'a6', 'a8'], '改动前的子串口径照旧')
  assert.deepEqual(ids(localSearch('十一', 'song')), ['a2'], '专辑名一路照旧')
  assert.deepEqual(localSearch('', 'song'), [])
  assert.deepEqual(localSearch('   ', 'song'), [])
  assert.deepEqual(ids(localSearch('zzzz', 'song')), [], '没有命中就是空（客户端据此走联网补全）')
  assert.equal(new Set(ids(localSearch('zjl', 'song'))).size, 4, '不重复')
})

test('type=artist：只按歌手算首字母（歌名 / 专辑不算）', () => {
  const { localSearch } = createSearch({ library: mkLibrary(), logger: { warn() {} } })
  assert.deepEqual(ids(localSearch('zjl', 'artist')), ['a1', 'a2', 'a6', 'a8'])
  assert.deepEqual(ids(localSearch('yq', 'artist')), [], '「夜曲」只是歌名，不算歌手')
  assert.deepEqual(ids(localSearch('syz', 'artist')), ['a5'], '孫燕姿（繁体文本也认）')
  assert.deepEqual(ids(localSearch('mj', 'artist')), ['a4'])
})

test('路由：q=zjl 的 local 里有周杰伦；方法 / type 不对照旧 405 / 400', async () => {
  const routes = new Map()
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => {} } }
  registerSearchRoutes(webServer, { search: createSearch({ library: mkLibrary(), logger: { warn() {} } }) })
  const call = async (method, url) => {
    const res = { status: 0, head: {}, chunks: [], writeHead(status, head) { this.status = status; this.head = head }, end(body) { this.chunks.push(body) } }
    await routes.get('/dsh-music/api/library/search')({ method, url }, res)
    return { status: res.status, head: res.head, body: JSON.parse(res.chunks[0] || 'null') }
  }
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ recordings: [], artists: [] }), { status: 200 })
  try {
    const ok = await call('GET', '/dsh-music/api/library/search?q=zjl&type=song')
    assert.equal(ok.status, 200)
    assert.equal(ok.head['Cache-Control'], 'no-store')
    assert.deepEqual(ids(ok.body.local), ['a1', 'a2', 'a6', 'a8'])
    assert.equal(ok.body.query, 'zjl')
    assert.equal((await call('POST', '/dsh-music/api/library/search?q=zjl')).status, 405)
    assert.equal((await call('GET', '/dsh-music/api/library/search?q=zjl&type=foo')).status, 400)
  } finally {
    globalThis.fetch = realFetch
  }
})

/** 客户端是单文件：把标记之间的那一块当成一段程序跑起来（normalizeZh 用主机那份，两边本来就一样） */
function clientCore() {
  const src = readFileSync(join(repo, 'bundle/client/index.js'), 'utf8')
  const open = src.indexOf('pinyin-table:start')
  const close = src.indexOf('pinyin-table:end')
  assert.ok(open > 0 && close > open, '客户端里有成对的 pinyin-table 标记')
  const block = src.slice(src.lastIndexOf('\n', open) + 1, src.lastIndexOf('\n', close))
  assert.doesNotThrow(() => new Function(block), '内嵌块语法合法')
  return new Function('normalizeZh', `${block}\nreturn { PINYIN_INITIALS, PINYIN_ALT, initialsSeq, isLatinQuery, matchInitials, queryMatcher };`)(normalizeZh)
}

test('客户端内嵌的那一份与主机是同一份数据、同一段核心', () => {
  const client = clientCore()
  assert.equal(client.PINYIN_INITIALS, PINYIN_INITIALS)
  assert.deepEqual(client.PINYIN_ALT, PINYIN_ALT)
  for (const [q, text, want] of CASES) {
    assert.equal(client.queryMatcher(q).hit(text), want, `客户端 ${q} × ${text}`)
    assert.equal(client.queryMatcher(q).hit(text), queryMatcher(q).hit(text), `两边一致 ${q} × ${text}`)
  }
  assert.deepEqual(client.initialsSeq("Jay Chou 七里香"), initialsSeq("Jay Chou 七里香"))
  assert.equal(client.queryMatcher('  ZJL ').latin, 'zjl')
})

test('生成脚本的 --check：主机表和客户端内嵌块都是「应由仓库里的表渲染出来的样子」', () => {
  const run = spawnSync(process.execPath, [join('scripts/build-pinyin-table.mjs'), '--check'], { cwd: repo, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr || run.stdout)
  assert.match(run.stdout, /一致/)
})
