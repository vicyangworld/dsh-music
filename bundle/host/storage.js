/** 本地数据目录与 JSON 持久化工具。只写 ~/.dsh/dsh-music/，不写任何音乐源目录。
 *
 * 落盘策略（借鉴面板 json-store，代码自写）：
 *  - 原子写：临时文件 + fsync + rename，进程被杀也不留半截 JSON；
 *  - 同路径写串行：两个并发写不会互相覆盖；
 *  - 旧文件备份 `.bak`：rename 前 copy 一份，主文件坏了读回落它；
 *  - Windows 偶发拒绝 rename-over-existing（有读者开着）：重试一次，再退化为整文件复制。
 */
import { copyFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 同一路径的写串行化：后到的写等先到的写完，不会丢更新。 */
const locks = new Map()
export function withLock(file, task) {
  const previous = locks.get(file) ?? Promise.resolve()
  const next = previous.then(task, task)
  const tracked = next.finally(() => { if (locks.get(file) === tracked) locks.delete(file) })
  locks.set(file, tracked)
  return tracked
}

async function exists(file) {
  try { await stat(file); return true } catch { return false }
}

/** 原子写：tmp + fsync + rename；rename 前把旧文件备份成 `.bak`（best-effort）。 */
export async function writeJsonAtomic(file, value, options = {}) {
  return withLock(file, async () => {
    // 临时文件与目标同目录，所以先确保父目录存在（干净数据目录下第一次写子目录文件会 ENOENT）
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    let handle = null
    try {
      handle = await open(tmp, 'w', options.mode ?? 0o644)
      await handle.writeFile(JSON.stringify(value, options.pretty ? null : undefined, options.pretty ? 1 : undefined), 'utf8')
      await handle.sync()
      await handle.close()
      handle = null
      if (await exists(file)) await copyFile(file, `${file}.bak`).catch(() => {})
      try { await rename(tmp, file) } catch (error) {
        // Windows 偶发：有读者开着时拒绝 rename-over-existing。重试一次，再退化为整文件复制。
        if (!['EPERM', 'EBUSY', 'EEXIST'].includes(error?.code)) throw error
        await new Promise((resolve) => setTimeout(resolve, 40))
        try { await rename(tmp, file) } catch { await copyFile(tmp, file) }
      }
    } finally {
      if (handle !== null) await handle.close().catch(() => {})
      await unlink(tmp).catch(() => {})
    }
  })
}

/** 读 JSON：主文件 → `.bak` → fallback（主文件半截/损坏时用备份顶上）。 */
export async function readJsonWithBackup(file, fallback) {
  for (const candidate of [file, `${file}.bak`]) {
    try { return JSON.parse(await readFile(candidate, 'utf8')) } catch { /* 试下一个 */ }
  }
  return fallback
}

/** 二进制原子写（封面缓存、入库时下载的封面这类可再生文件）：tmp + rename，不留 .bak、不 fsync——
 *  进程被杀顶多多取一次，但绝不把半截文件留在缓存名下（缓存名按 id+mtime 固定，半截文件会被一直端出去）。 */
export async function writeFileAtomic(file, data) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  try {
    await writeFile(tmp, data)
    try { await rename(tmp, file) } catch (error) {
      if (!['EPERM', 'EBUSY', 'EEXIST'].includes(error?.code)) throw error
      await new Promise((resolve) => setTimeout(resolve, 40))
      await rename(tmp, file)
    }
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

export function createStorage(config = {}) {
  const dataDir = config.dataDir || join(homedir(), '.dsh', 'dsh-music')
  const coversDir = join(dataDir, 'cache', 'covers')
  const ready = mkdir(coversDir, { recursive: true })
  return {
    dataDir,
    coversDir,
    ready,
    libraryCacheFile: join(dataDir, 'library-cache.json'),
    /** 主机侧插件设置（§3.11 自动重扫开关等），见 host/settings.js。 */
    settingsFile: join(dataDir, 'settings.json'),
    /** 封面缓存按 id+mtime 命名：文件内容变化后自然失效。 */
    coverFile(id, mtimeMs) {
      return join(coversDir, `${id}-${Math.round(mtimeMs)}.img`)
    },
    readJson: readJsonWithBackup,
    writeJson: writeJsonAtomic,
    writeFile: writeFileAtomic,
    /** 等这个路径上在途的原子写落定（清数据前用：文件删了，排队里的写别再把它写回来）。 */
    settled: (file) => locks.get(file) ?? Promise.resolve(),
    /** 这个文件此刻有没有写在途（数据地图据此认出「自己写到一半的临时文件」，不当成残留）。 */
    writing: (file) => locks.has(file),
  }
}
