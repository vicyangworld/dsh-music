/** 歌词渠道共用的小 HTTP 封装：超时、UA、Referer、JSON 解析失败重试一次。
 * 全部失败返回 null，绝不把渠道错误抛给歌词路由。 */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Safari/537.36'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function once(url, { headers = {}, timeoutMs = 6000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', ...headers },
      signal: ctrl.signal,
    })
    if (!res.ok) return null
    const text = await res.text()
    if (!text.trim()) return null
    return text
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** GET 并解析 JSON；空响应 / 非法 JSON 再试一次（平台限流时偶发空 body）。 */
export async function getJson(url, opts = {}) {
  const retries = Number.isInteger(opts.retries) ? opts.retries : 1
  for (let attempt = 0; attempt <= retries; attempt++) {
    const text = await once(url, opts)
    if (text) {
      try {
        return JSON.parse(text)
      } catch {
        // 继续重试
      }
    }
    if (attempt < retries) await sleep(180)
  }
  return null
}

/** GET 文本（QQ 歌词接口在部分参数下返回 JSON 字符串，也由这里取回）。 */
export async function getText(url, opts = {}) {
  return once(url, opts)
}

/** 简单串行节流：同一渠道的请求间隔至少 intervalMs，避免搜索接口限流。 */
export function createThrottle(intervalMs) {
  let chain = Promise.resolve()
  let last = 0
  return function schedule(fn) {
    const run = async () => {
      const wait = Math.max(0, last + intervalMs - Date.now())
      if (wait > 0) await sleep(wait)
      last = Date.now()
      return fn()
    }
    const next = chain.then(run, run)
    chain = next.catch(() => {})
    return next
  }
}
