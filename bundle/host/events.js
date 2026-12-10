/** 主机 → 面板的单向推送（Server-Sent Events，GET /dsh-music/api/events）。
 *
 * 为什么走 SSE 不走轮询：曲库 JSON 不小，要「拷进去 5 秒内出现」（清单 §3.11），轮询要么慢要么白拉；
 * SSE 是浏览器自带的长连接，断了它自己重连，主机只推「变了」这个信号，数据面板自己拉。
 *
 * 只借 dsh-music-panel（AGPL）「变了推一次」的思路；集线器代码自己写，零依赖。
 *   const events = createEvents()
 *   registerEventRoutes(ctx.webServer, { events })
 *   events.push('library', { scannedAt, count })   // 没人连着 = 返回 0，不报错
 *
 * 约定：
 *  - 一帧 = `event: <名字>\ndata: <JSON>\n\n`；连上先发一行注释 `: connected`；
 *  - 每 25 秒一行 `: ping`，防代理把空闲连接掐了；
 *  - 最多 8 个连接（一扇窗口一个），超了新连接 503；写失败 / 连接断开 / dispose 都把人清掉。
 */
const DEFAULT_HEARTBEAT_MS = 25000
const DEFAULT_MAX_CLIENTS = 8

export function createEvents({
  heartbeatMs = DEFAULT_HEARTBEAT_MS,
  maxClients = DEFAULT_MAX_CLIENTS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  logger,
} = {}) {
  const clients = new Set()
  const stats = { sent: 0, dropped: 0 }
  let heartbeat = null
  let disposed = false

  function drop(client) {
    if (!clients.delete(client)) return
    stats.dropped += 1
    client.off()
    if (!clients.size && heartbeat !== null) {
      clearTimer(heartbeat)
      heartbeat = null
    }
  }

  /** 返回 false = 这位客人已经写不进了（连接早断），顺手清掉。 */
  function write(client, chunk) {
    try {
      if (client.res.writableEnded || client.res.destroyed) throw new Error('连接已关')
      client.res.write(chunk)
      return true
    } catch {
      drop(client)
      return false
    }
  }

  function beat() {
    heartbeat = null
    for (const client of [...clients]) write(client, ': ping\n\n')
    arm()
  }

  function arm() {
    if (heartbeat !== null || disposed || !clients.size) return
    heartbeat = setTimer(beat, heartbeatMs)
  }

  /** 接一位客人。返回 false = 不收（停用了 / 满了），路由那边回 503。 */
  function open(req, res) {
    if (disposed) return false
    if (clients.size >= maxClients) {
      logger?.warn?.(`dsh-music: 事件连接已满（${maxClients}），新连接被拒`)
      return false
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    const client = { res, off() {} }
    clients.add(client)
    res.write(': connected\n\n')
    res.flushHeaders?.()
    // 连接断开要看 res 的 close：Node 16 起 req 的 close 在请求体读完就发（GET 等于立刻），不代表连接断了。
    const onClose = () => drop(client)
    res.on('close', onClose)
    client.off = () => {
      res.removeListener?.('close', onClose)
    }
    arm()
    return true
  }

  /** 推一帧给所有客人；返回真正写进去的连接数。 */
  function push(event, data) {
    if (disposed || !clients.size) return 0
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    let delivered = 0
    for (const client of [...clients]) if (write(client, frame)) delivered += 1
    if (delivered) stats.sent += 1
    return delivered
  }

  function dispose() {
    disposed = true
    if (heartbeat !== null) clearTimer(heartbeat)
    heartbeat = null
    for (const client of [...clients]) {
      drop(client)
      try {
        client.res.end()
      } catch {
        /* 连接早就没了 */
      }
    }
  }

  return {
    open,
    push,
    stats() {
      return { clients: clients.size, sent: stats.sent, dropped: stats.dropped }
    },
    dispose,
  }
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/** GET /dsh-music/api/events —— 事件流。别的方法 405；推送停用了 503。 */
export function registerEventRoutes(webServer, { events, logger } = {}) {
  if (!webServer || typeof webServer.register !== 'function' || !events) return []
  const off = webServer.register({
    kind: 'exact',
    path: '/dsh-music/api/events',
    handler: async (req, res) => {
      if ((req.method || 'GET').toUpperCase() !== 'GET') {
        sendJson(res, 405, { error: '事件流只用 GET 接' })
        return
      }
      if (!events.open(req, res)) sendJson(res, 503, { error: '事件推送已经停了' })
    },
  })
  return [typeof off === 'function' ? off : () => {}]
}
