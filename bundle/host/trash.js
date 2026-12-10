/** 回收站：「删除本地文件」不再直接 unlink，而是把文件挪进数据目录下的 trash/，
 * 用户可在设置页「回收站」里还原或彻底删除（对照 panel 的 services/media/trash.js，只借思路、代码自写）。
 * 红线：
 *  - 只搬用户亲手触发的单个文件；不做过期自动清理（那等于插件替用户删文件）。
 *  - id 只当 trash/ 目录内的文件名用：不得含路径分隔符 / 「..」/ 以 . 开头 / 以 .info.json 结尾。
 *  - 还原目标只认 sidecar（<id>.info.json）记下的原路径，且必须仍在曲库根目录内；原位置被占就另存为「名字 (restored)」。 */
import { mkdir, readdir, writeFile, rename, copyFile, unlink, stat } from 'node:fs/promises'
import { readJsonWithBackup, writeJsonAtomic } from './storage.js'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'

const INFO_SUFFIX = '.info.json'
/* 文件名 = <时间 36 进制>-<6 位随机>-<原文件名>；列目录时把原文件名从后缀里取回来 */
const NAME_RE = /^[0-9a-z]+-[a-z0-9]{6}-(.+)$/
/* 不以 . 开头（跳过 .DS_Store 这类系统文件）、不含路径分隔符；「.」「..」由下面的 resolve 兜底 */
const ID_RE = /^[^/\\]+$/

function fail(status, message) {
  const e = new Error(message)
  e.status = status
  return e
}

/** 先 rename（同卷零拷贝）；跨卷等 rename 失败再 copy + unlink——copy 成功之前绝不碰原文件。
 *  搬运用到的几个 fs 调用走 io（测试可替换，专门造 EXDEV 走跨卷分支）。 */
async function moveFile(from, to, io) {
  await io.mkdir(dirname(to), { recursive: true })
  try {
    await io.rename(from, to)
    return 'rename'
  } catch (err) {
    if (err && err.code && err.code !== 'EXDEV' && err.code !== 'EPERM' && err.code !== 'EACCES' && err.code !== 'ENOTSUP') throw err
    /* 复制失败（磁盘满 / 中断）→ 清掉半截产物再抛，回收站里不留没有 sidecar 的残文件 */
    await io.copyFile(from, to).catch(async (err) => { await io.unlink(to).catch(() => {}); throw err })
    await io.unlink(from)
    return 'copy'
  }
}

export function createTrash({ dir, roots = () => [], io = {} } = {}) {
  if (!dir) throw new Error('createTrash 需要 dir')
  const fsx = { mkdir, rename, copyFile, unlink, writeFile, ...io }
  const infoFile = (id) => join(dir, id + INFO_SUFFIX)

  /** id 合法性 + 必须落在 trash/ 目录内（双保险） */
  function target(id) {
    if (typeof id !== 'string' || !id || id.startsWith('.') || id.endsWith(INFO_SUFFIX) || !ID_RE.test(id)) {
      throw fail(400, '回收站条目 id 无效')
    }
    const p = resolve(dir, id)
    if (!p.startsWith(resolve(dir) + sep)) throw fail(400, '回收站条目 id 无效')
    return p
  }

  function inside(p) {
    const abs = resolve(p)
    return roots().some((root) => abs === root || abs.startsWith(root + sep))
  }

  async function readInfo(id) {
    const v = await readJsonWithBackup(infoFile(id), null) /* sidecar 半截 / 损坏 → 读 .bak */
    return v && typeof v === 'object' ? v : null
  }

  /** 条目没了，sidecar 连同它的 .bak、写到一半被杀留下的 .tmp-* 一起走（原子写会留一份上一版的 .bak） */
  async function removeInfo(id) {
    const names = await readdir(dir).catch(() => [])
    for (const name of names) {
      if (name.startsWith(id + INFO_SUFFIX)) await unlink(join(dir, name)).catch(() => {})
    }
  }

  return {
    dir,
    /** 挪进回收站：{ id, name, originalPath, deletedAt }。sidecar 写失败就把文件搬回原处再报错——要么整个成功，要么原文件不动。 */
    async moveIn(file) {
      if (typeof file !== 'string' || !isAbsolute(file)) throw fail(400, '回收站只收绝对路径的文件')
      await mkdir(dir, { recursive: true })
      const deletedAt = Date.now()
      const id = deletedAt.toString(36) + '-' + Math.random().toString(36).slice(2, 8).padEnd(6, '0') + '-' + basename(file)
      const dest = join(dir, id)
      const how = await moveFile(file, dest, fsx)
      try {
        /* sidecar 走真 fs 原子写（§4.1）：它和回收站同在数据目录，永远同卷，不跟 fsx 的跨卷替身 */
        await writeJsonAtomic(infoFile(id), { path: file, at: deletedAt })
      } catch (err) {
        await moveFile(dest, file, fsx).catch(() => {})
        throw err
      }
      return { id, name: basename(file), originalPath: file, deletedAt, how }
    },
    /** 列表（新删的在前）；目录不存在 = 空 */
    async list() {
      let names
      try {
        names = await readdir(dir)
      } catch {
        return []
      }
      const out = []
      for (const id of names) {
        /* sidecar 本体、它的 .bak 与半路被杀留下的 .tmp-* 都不是条目 */
        if (id.startsWith('.') || id.includes(INFO_SUFFIX)) continue
        const p = join(dir, id)
        const st = await stat(p).catch(() => null)
        if (!st || !st.isFile()) continue
        const info = await readInfo(id)
        const m = NAME_RE.exec(id)
        out.push({
          id,
          name: m ? m[1] : id,
          size: st.size,
          deletedAt: (info && info.at) || Math.round(st.mtimeMs),
          originalPath: (info && typeof info.path === 'string' && info.path) || null,
        })
      }
      out.sort((a, b) => b.deletedAt - a.deletedAt)
      return out
    },
    /** 还原到 sidecar 记的原位置（必须在曲库根内）；原位置被占就另存为「名字 (restored)」「名字 (restored 2)」… */
    async restore(id) {
      const p = target(id)
      const st = await stat(p).catch(() => null)
      if (!st || !st.isFile()) throw fail(404, '回收站里没有这个文件')
      const info = await readInfo(id)
      const original = info && typeof info.path === 'string' ? info.path : ''
      if (!original || !isAbsolute(original)) throw fail(409, '没有记录这个文件原来的位置，无法自动还原')
      if (!inside(original)) throw fail(403, '原位置不在当前曲库目录内，请到曲库目录手动放入')
      const stem = original.slice(0, original.length - extname(original).length)
      const ext = extname(original)
      let dest = original
      for (let n = 1; n < 1000; n++) {
        const occupied = await stat(dest).then(() => true, () => false)
        if (!occupied) break
        dest = n === 1 ? `${stem} (restored)${ext}` : `${stem} (restored ${n})${ext}`
      }
      await moveFile(p, dest, fsx)
      await removeInfo(id)
      return { id, path: dest, renamed: dest !== original }
    },
    /** 彻底删除（只有用户亲手点、二次确认后才走到这里） */
    async purge(id) {
      const p = target(id)
      const st = await stat(p).catch(() => null)
      if (!st || !st.isFile()) throw fail(404, '回收站里没有这个文件')
      await unlink(p)
      await removeInfo(id)
      return { id }
    },
  }
}
