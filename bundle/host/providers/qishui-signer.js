/**
 * 0.8.25 汽水音乐 passport 请求签名器：用本机 Chrome（headless）加载官方安全组件 bdms.js，让它给 passport 请求补 a_bogus。
 *
 * 为什么需要它（2026-12-07 真机实测）：passport 对「不带 a_bogus」的请求，出码与扫码前的轮询都放行，但 token 一进入 scanned
 *   （手机扫过之后）就对后续 check_qrconnect 一律回 error_code 7「访问太频繁」，永远到不了 confirmed；官方桌面端（Electron）的
 *   每一个 passport 请求都经浏览器里的 bdms.js 1.0.0.41 签名（a_bogus 44 字符 + 与请求参数一致的 msToken）。
 * 做法（零依赖，Node 22 自带 WebSocket）：
 *   1. 以独立临时 profile 启动 Chrome --headless=new --remote-debugging-port=0，读 DevToolsActivePort 拿端口，WebSocket 连 CDP；
 *   2. 开一个隔离的 BrowserContext，用 Fetch 拦截把 https://api.qishui.com/__dsh_signer__ 这个地址就地应答成我们的一页 HTML
 *      ——页面 origin 就是 api.qishui.com，页面里发往 /passport/* 的 XHR 是同源请求，不需要 CORS；
 *   3. 页面里加载官方 CDN 的 bdms.js，`window.bdms.init({ aid: 386088, paths: ['/passport'] })`，再把我们拼好的 passport 请求交给
 *      页面用 XMLHttpRequest 发出去（bdms 钩住 XHR 自动签名），把响应文本和最终 URL 带回来；
 *   4. 确认登录后用 Storage.getCookies 读出这个 BrowserContext 里 *.qishui.com 的全部 cookie（含 HttpOnly 的 sessionid）。
 * 边界：只发 passport 的两个读接口（get_qrcode / check_qrconnect）；临时 profile 用完即删；设备身份（device_id / install_id /
 *   msToken 等，不是账号凭据）落盘到 ~/.dsh/dsh-music/qishui-device.json，让每次出码别都像一台新电脑。
 * 找不到 Chrome 或当前 Node 没有 WebSocket → available:false，调用方退回不签名的直连（能出码，但扫码后可能被限流）。
 */
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { httpError } from './common.js'

export const API_BASE = 'https://api.qishui.com'
export const QISHUI_AID = '386088'
/** 逐字对齐桌面客户端的 UA：passport 认客户端版本（版本不对 get_qrcode 回 error_code 4031「当前版本过低」） */
export const SIGNER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) SodaMusic/3.2.1 Chrome/136.0.7103.59 Electron/36.4.0-rs.22.release.main.1 TTElectron/36.4.0-rs.22.release.main.1 Safari/537.36'
/** 官方安全组件（桌面端 / 网页端 SDK 同一份）；签名靠它，不能改版本 */
export const BDMS_URL = 'https://lf-headquarters-speed.yhgfb-cn-static.com/obj/rc-client-security/web/stable/1.0.0.41/bdms.js'
/** 签名页地址：只是个占位，真正的页面内容由 CDP Fetch 拦截就地应答 */
export const SIGNER_URL = `${API_BASE}/__dsh_signer__`
export const DEVICE_FILE = 'qishui-device.json'

const LAUNCH_TIMEOUT_MS = 20000
const BDMS_TIMEOUT_MS = 20000
const REQUEST_TIMEOUT_MS = 30000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 候选浏览器可执行文件（Chrome / Chromium / Edge / Brave 都是 Blink，bdms 只认引擎行为） */
function chromeCandidates(platform, env) {
  if (env.CHROME_BIN) return [env.CHROME_BIN]
  const out = []
  if (platform === 'darwin') {
    // 系统级 /Applications 优先，再看用户自己的 ~/Applications
    for (const home of ['/Applications', env.HOME ? path.join(env.HOME, 'Applications') : null, '/Users/Shared/Applications']) {
      if (!home) continue
      out.push(
        path.join(home, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
        path.join(home, 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join(home, 'Microsoft Edge.app', 'Contents', 'MacOS', 'Microsoft Edge'),
        path.join(home, 'Brave Browser.app', 'Contents', 'MacOS', 'Brave Browser'),
      )
    }
  } else if (platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]) {
      if (!root) continue
      out.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
  } else {
    for (const dir of String(env.PATH || '').split(path.delimiter)) {
      if (!dir) continue
      for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) out.push(path.join(dir, name))
    }
  }
  return out
}

/** 找本机可用的 Chrome：返回可执行文件路径，找不到 → null */
export function findChrome({ platform = process.platform, env = process.env, existsSync = (p) => fs.existsSync(p) } = {}) {
  for (const candidate of chromeCandidates(platform, env)) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // 忽略不可访问的路径
    }
  }
  return null
}

function randomDigits(length) {
  let value = ''
  while (value.length < length) value += String(crypto.randomInt(0, 10))
  return value
}

const MS_TOKEN_RE = /^[A-Za-z0-9_-]{118}==$/

/** 设备身份：不是账号凭据，只是让 passport 每次看到同一台「电脑」；缺失或格式不对就重建并落盘（0600） */
export function normalizeDevice(value, { hostname = os.hostname() } = {}) {
  const v = value && typeof value === 'object' ? value : {}
  // 手机确认框里显示的电脑名：主机名是 bogon / localhost / IP 这类没法认的，就用固定名
  const host = String(hostname || '').trim().replace(/\.local$/i, '')
  const computerName = host && !/^(bogon|localhost)$/i.test(host) && !/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host.slice(0, 64) : 'dsh-music'
  return {
    v: 1,
    deviceId: /^\d{16}$/.test(String(v.deviceId || '')) ? String(v.deviceId) : randomDigits(16),
    installId: /^\d{15}$/.test(String(v.installId || '')) ? String(v.installId) : randomDigits(15),
    verifyPortraitId: /^[\da-f-]{36}\.login$/.test(String(v.verifyPortraitId || '')) ? String(v.verifyPortraitId) : `${crypto.randomUUID()}.login`,
    msToken: MS_TOKEN_RE.test(String(v.msToken || '')) ? String(v.msToken) : `${crypto.randomBytes(88).toString('base64url')}==`,
    computerName,
  }
}

/** 读设备身份文件；没有或不完整就重建并写回（临时文件 0600 + rename） */
export function loadDevice(stateFile, { hostname = os.hostname() } = {}) {
  let saved = null
  for (const candidate of [stateFile, stateFile + '.bak']) {
    try { saved = JSON.parse(fs.readFileSync(candidate, 'utf8')); break } catch { /* 试下一个 */ }
  }
  const device = normalizeDevice(saved, { hostname })
  if (saved == null || JSON.stringify(saved) !== JSON.stringify(device)) {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true })
      if (fs.existsSync(stateFile)) { try { fs.copyFileSync(stateFile, stateFile + '.bak') } catch { /* best-effort */ } }
      const tmp = `${stateFile}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, JSON.stringify(device, null, 2), { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tmp, stateFile)
      fs.chmodSync(stateFile, 0o600)
    } catch {
      // 写不进去就用内存里的这份（下次再试）
    }
  }
  return device
}

/** passport JS SDK 公共参数（与桌面端 SDK 发的一致；device_id / install_id / msToken 等运行时补） */
export const PASSPORT_SDK = Object.freeze({
  passport_jssdk_version: '2.4.13', passport_jssdk_type: 'normal', is_from_ttaccountsdk: '1', aid: QISHUI_AID,
  language: 'zh', account_sdk_source: 'web', p_js_v: '2.4.13', p_js_t: 'pro', p_zt: '3.3.5', p_ver: '1.0.29',
  request_host: 'app%3A%2F%2Fresources', p_bd: '1.0.0.41', is_new_login: '1', is_from_iesaccountsaas: '1',
  device_platform: 'PC', version_code: '3.5.2',
})

/** 每次 passport 请求都带的公共参数（含设备身份、msToken、account_sdk_source_info） */
export function signedParams(device, sourceInfo, extra = {}) {
  return {
    ...PASSPORT_SDK,
    biz_trace_id: crypto.randomBytes(2).toString('hex'),
    device_id: device.deviceId, install_id: device.installId, did: device.deviceId, iid: device.installId,
    account_sdk_source_info: String(sourceInfo),
    msToken: device.msToken,
    ...extra,
  }
}

/** passport 请求头（签名由页面里的 bdms 补，这里只有 SDK 自己会带的几个）；POST 另带 x-ss-stub = 请求体 MD5 大写 */
export function signedHeaders(device, traceId, formBody = null) {
  const trace = crypto.randomBytes(16).toString('hex')
  const headers = {
    Accept: 'application/json, text/javascript', 'User-Agent': SIGNER_UA,
    'x-tt-passport-verify-portrait': device.verifyPortraitId, 'x-tt-passport-trace-id': String(traceId || ''),
    'x-tt-trace-id': `00-${trace}-${trace.slice(0, 16)}-01`,
  }
  if (formBody != null) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded'
    headers['x-ss-stub'] = crypto.createHash('md5').update(String(formBody)).digest('hex').toUpperCase()
  }
  return headers
}

/** 签名页：页面 origin = api.qishui.com；__dshInfo 给 passport 的 account_sdk_source_info（桌面端同款的 xor5 编码浏览器信息） */
function pageHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>dsh-music signer</title></head><body>
<script>
  window.__dshInfo = function () {
    const nav = performance.getEntries()[0] || {};
    const info = {
      hardwareConcurrency: navigator.hardwareConcurrency, webdriver: Boolean(navigator.webdriver || /headless/i.test(navigator.userAgent)),
      chromedriver: false, shelldriver: false, plugins: navigator.plugins ? navigator.plugins.length : 0, permissions: [],
      innerHeight: window.innerHeight, innerWidth: window.innerWidth, outerHeight: window.outerHeight, outerWidth: window.outerWidth,
      webgl: {}, notificationPermission: 'default',
      performance: { timeOrigin: performance.timeOrigin, usedJSHeapSize: 'unsupport',
        navigationTiming: { decodedBodySize: nav.decodedBodySize, entryType: nav.entryType, initiatorType: nav.initiatorType, name: nav.name, renderBlockingStatus: nav.renderBlockingStatus, serverTiming: '', guleStart: 'none', guleDuration: 'none' } },
      request_host: 'resources', request_pathname: '/main.asar/main.html',
      browser: { t: String(Date.now()).split('').reverse().join(''), bit_protocol: 'false', bit_helper: false },
    };
    function xor5Hex(v) { const b = new TextEncoder().encode(String(v)); let r = ''; for (const x of b) r += (x ^ 5).toString(16); return r; }
    return { raw: info, encrypted: xor5Hex(JSON.stringify(info)) };
  };
  window.__dshRequest = function (request) {
    return new Promise(function (resolve, reject) {
      const xhr = new XMLHttpRequest();
      xhr.open(request.method || 'GET', request.url, true);
      xhr.withCredentials = true;
      for (const [k, v] of Object.entries(request.headers || {})) xhr.setRequestHeader(k, String(v));
      xhr.timeout = request.timeout || 30000;
      xhr.onload = function () { resolve({ status: xhr.status, body: xhr.responseText, responseURL: xhr.responseURL }); };
      xhr.onerror = function () { reject(new Error('XMLHttpRequest network error')); };
      xhr.ontimeout = function () { reject(new Error('XMLHttpRequest timeout')); };
      xhr.send(request.body == null ? null : request.body);
    });
  };
</script>
<script src="${BDMS_URL}"></script>
<script>if (window.bdms) { window.bdms.init({ aid: ${QISHUI_AID}, paths: ['/passport'] }); } window.__dshBootstrapped = true;</script>
</body></html>`
}

/** 极简 CDP 客户端：按 id 配对响应，事件广播给监听者；连接断开时所有未决调用立即失败 */
class Cdp {
  constructor(ws) {
    this.ws = ws
    this.seq = 0
    this.pending = new Map()
    this.listeners = new Set()
    this.closed = false
    ws.addEventListener('message', (ev) => {
      let msg
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))
      } catch {
        return
      }
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        clearTimeout(timer)
        if (msg.error) reject(new Error(`${msg.error.message || 'CDP error'} (${msg.error.code || ''})`))
        else resolve(msg.result)
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg)
      }
    })
    ws.addEventListener('close', () => this.failAll(new Error('CDP 连接已关闭')))
    ws.addEventListener('error', () => this.failAll(new Error('CDP 连接出错')))
  }

  static connect(url, timeoutMs = 10000) {
    const WS = globalThis.WebSocket
    if (typeof WS !== 'function') return Promise.reject(new Error('当前 Node 没有内置 WebSocket（需要 Node 22+）'))
    return new Promise((resolve, reject) => {
      const ws = new WS(url)
      const timer = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), timeoutMs)
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(new Cdp(ws)) }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket 连接失败')) }, { once: true })
    })
  }

  failAll(err) {
    this.closed = true
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer)
      reject(err)
    }
    this.pending.clear()
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 40000) {
    if (this.closed) return Promise.reject(new Error('CDP 连接已关闭'))
    const id = ++this.seq
    const payload = { id, method, params }
    if (sessionId) payload.sessionId = sessionId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`CDP ${method} 超时`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.ws.send(JSON.stringify(payload))
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err)
      }
    })
  }

  on(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  close() {
    this.failAll(new Error('CDP 连接已关闭'))
    try {
      this.ws.close()
    } catch {
      // 已关闭
    }
  }
}

async function evaluate(cdp, sessionId, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
  if (r.exceptionDetails) {
    const d = r.exceptionDetails
    throw new Error(`签名页脚本异常：${(d.exception && (d.exception.description || d.exception.value)) || d.text}`)
  }
  return r.result ? r.result.value : undefined
}

/**
 * 启动一次 headless Chrome 并打开签名页 → { cdp, sessionId, browserContextId, close() }
 * @param {{ chromePath: string, spawn?: Function, fetchImpl?: Function, timeoutMs?: number, logger?: { warn?: Function } }} opts
 */
export async function openSignerPage(opts) {
  const chromePath = opts.chromePath
  const spawnImpl = opts.spawn || spawn
  const fetchImpl = opts.fetchImpl || globalThis.fetch
  const timeoutMs = opts.timeoutMs || LAUNCH_TIMEOUT_MS
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-qishui-chrome-'))
  const args = [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update',
    '--disable-blink-features=AutomationControlled', '--window-size=1280,860', '--lang=zh-CN', 'about:blank',
  ]
  let proc
  try {
    proc = spawnImpl(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  } catch (err) {
    fs.rmSync(profileDir, { recursive: true, force: true })
    throw httpError(`Chrome 启动失败：${err && err.message ? err.message : err}`, 503)
  }
  let stderr = ''
  proc.stderr?.on('data', (d) => {
    stderr += String(d)
    if (stderr.length > 20000) stderr = stderr.slice(-10000)
  })
  let exited = null
  proc.on('exit', (code, signal) => { exited = `exit ${code}${signal ? ` / ${signal}` : ''}` })
  const close = () => {
    try {
      proc.kill('SIGKILL')
    } catch {
      // 已退出
    }
    try {
      fs.rmSync(profileDir, { recursive: true, force: true })
    } catch {
      // 临时目录清理失败不影响功能
    }
  }
  // 等 DevToolsActivePort：Chrome 把实际监听端口写在这个文件第一行
  const portFile = path.join(profileDir, 'DevToolsActivePort')
  let port = 0
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (exited) {
      close()
      throw httpError(`Chrome 启动后立即退出（${exited}）：${stderr.slice(-300).trim()}`, 503)
    }
    try {
      port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0])
    } catch {
      port = 0
    }
    if (port) break
    await sleep(100)
  }
  if (!port) {
    close()
    throw httpError('Chrome 启动超时（没有拿到 DevTools 端口）', 503)
  }
  let cdp
  try {
    const info = await (await fetchImpl(`http://127.0.0.1:${port}/json/version`)).json()
    cdp = await Cdp.connect(info.webSocketDebuggerUrl)
  } catch (err) {
    close()
    throw httpError(`连不上 Chrome DevTools：${err && err.message ? err.message : err}`, 503)
  }
  try {
    const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId, width: 1280, height: 860 })
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true })
    // 签名页地址就地应答；其余请求（bdms.js 等）放行
    cdp.on((msg) => {
      if (msg.sessionId !== sessionId || msg.method !== 'Fetch.requestPaused') return
      const { requestId, request } = msg.params
      const reply = request.url.startsWith(SIGNER_URL)
        ? cdp.send('Fetch.fulfillRequest', {
            requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }, { name: 'Cache-Control', value: 'no-store' }],
            body: Buffer.from(pageHtml()).toString('base64'),
          }, sessionId)
        : cdp.send('Fetch.continueRequest', { requestId }, sessionId)
      reply.catch(() => {})
    })
    await cdp.send('Page.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Network.enable', {}, sessionId)
    await cdp.send('Emulation.setUserAgentOverride', { userAgent: SIGNER_UA, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32' }, sessionId)
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: `${SIGNER_URL}*`, requestStage: 'Request' }] }, sessionId)
    await cdp.send('Page.navigate', { url: SIGNER_URL }, sessionId)
    for (let i = 0; i < 50; i++) {
      if (await evaluate(cdp, sessionId, 'document.readyState === "complete" || document.readyState === "interactive"')) break
      await sleep(100)
    }
    const state = await evaluate(cdp, sessionId, '({ href: location.href, bootstrapped: window.__dshBootstrapped === true })')
    if (!state || !state.bootstrapped || !String(state.href || '').startsWith(API_BASE)) {
      throw new Error(`签名页没有加载成功（${JSON.stringify(state)}）`)
    }
    return { cdp, sessionId, browserContextId, targetId, close }
  } catch (err) {
    cdp.close()
    close()
    throw err
  }
}

/**
 * 签名器：available 为 false 时调用方退回直连。
 * @param {{ chromePath?: string|null, stateFile?: string, device?: object, logger?: { warn?: Function, info?: Function }, hostname?: string,
 *   fetchImpl?: Function, spawn?: Function }} opts
 */
export function createQishuiSigner(opts = {}) {
  const logger = opts.logger || null
  const chromePath = typeof opts.chromePath === 'string' && opts.chromePath ? opts.chromePath : (opts.chromePath === null ? null : findChrome())
  let reason = ''
  if (typeof globalThis.WebSocket !== 'function') reason = '当前 Node 没有内置 WebSocket（签名需要 Node 22+）'
  else if (!chromePath) reason = '本机没有找到 Chrome / Chromium / Edge'
  const device = opts.device || (opts.stateFile ? loadDevice(opts.stateFile, { hostname: opts.hostname }) : normalizeDevice(null, { hostname: opts.hostname }))
  let disposed = false

  /**
   * 开一次签名会话（= 一次扫码登录）：独立 Chrome 进程 + 隔离 BrowserContext；用完 close()。
   * @param {{ timeoutMs?: number }} sessionOpts
   */
  async function open(sessionOpts = {}) {
    if (!chromePath) throw httpError(`签名器不可用：${reason || '没有 Chrome'}`, 503)
    if (disposed) throw httpError('签名器已关闭', 503)
    const timeoutMs = sessionOpts.timeoutMs || BDMS_TIMEOUT_MS
    const page = await openSignerPage({ chromePath, logger, fetchImpl: opts.fetchImpl, spawn: opts.spawn })
    let sourceInfo = ''
    let closed = false
    const close = () => {
      if (closed) return
      closed = true
      page.cdp.close()
      page.close()
    }
    try {
      // msToken 也写进签名页的 localStorage（官方 SDK 从这里取）
      await evaluate(page.cdp, page.sessionId, `localStorage.setItem('xmst', ${JSON.stringify(device.msToken)}); localStorage.setItem('xmsty', ${JSON.stringify(device.msToken)}); true`)
      const deadline = Date.now() + timeoutMs
      while (true) {
        const ready = await evaluate(page.cdp, page.sessionId, 'typeof window.bdms === "object" && window.bdms !== null && typeof window.bdms.init === "function"')
        if (ready) break
        if (Date.now() > deadline) throw httpError('官方安全组件（bdms.js）加载超时', 503)
        await sleep(200)
      }
      // init 只在页面脚本里调过一次；这里兜底再调一次以防脚本先于 bdms 执行
      await evaluate(page.cdp, page.sessionId, `window.bdms.init({ aid: ${QISHUI_AID}, paths: ['/passport'] }); true`)
      await sleep(800)
      const info = await evaluate(page.cdp, page.sessionId, 'window.__dshInfo()')
      sourceInfo = String((info && info.encrypted) || '')
      if (!sourceInfo) throw httpError('签名页没有产出 account_sdk_source_info', 503)
    } catch (err) {
      close()
      throw err
    }

    return {
      device,
      /**
       * 发一个 passport 请求（页面里经 bdms 签名）→ { status, json, url }；a_bogus 缺失按签名失败处理。
       * @param {{ method: 'GET'|'POST', path: string, params: object, body?: object }} spec
       */
      async request(spec) {
        if (closed) throw httpError('签名会话已关闭', 503)
        const method = String(spec.method || 'GET').toUpperCase()
        const params = signedParams(device, sourceInfo, spec.params || {})
        const url = new URL(spec.path, API_BASE)
        for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v))
        let body = null
        if (spec.body != null) {
          body = new URLSearchParams()
          for (const [k, v] of Object.entries(spec.body)) if (v != null) body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
          body = body.toString()
        }
        const headers = signedHeaders(device, params.biz_trace_id, body)
        const expression = `window.__dshRequest(${JSON.stringify({ method, url: url.toString(), headers, body, timeout: REQUEST_TIMEOUT_MS })})`
        let res
        try {
          res = await page.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, page.sessionId, REQUEST_TIMEOUT_MS + 10000)
        } catch (err) {
          close()
          throw httpError(`签名请求失败：${err && err.message ? err.message : err}`, 503)
        }
        if (res.exceptionDetails) {
          const d = res.exceptionDetails
          close()
          throw httpError(`签名页请求异常：${(d.exception && (d.exception.description || d.exception.value)) || d.text}`, 503)
        }
        const value = res.result && res.result.value
        if (!value || typeof value.status !== 'number') {
          close()
          throw httpError('签名页没有返回响应', 503)
        }
        const finalUrl = new URL(value.responseURL || url.toString())
        const aBogus = finalUrl.searchParams.get('a_bogus') || ''
        const msTokenOk = finalUrl.searchParams.get('msToken') === device.msToken
        if (aBogus.length !== 44 || !msTokenOk) {
          logger?.warn?.(`dsh-music: 汽水签名缺失（a_bogus ${aBogus.length} 字符，msToken ${msTokenOk ? '一致' : '不一致'}）`)
          if (value.status >= 400) close()
          throw httpError('汽水安全参数注入失败：a_bogus 或 msToken 缺失', 503)
        }
        let json = null
        try {
          json = JSON.parse(value.body || 'null')
        } catch {
          json = null
        }
        return { status: value.status, json, url: finalUrl.toString() }
      },
      /** 当前 BrowserContext 里 *.qishui.com 的全部 cookie（含 HttpOnly）→ "a=b; c=d" */
      async cookies() {
        if (closed) return ''
        const out = await page.cdp.send('Storage.getCookies', { browserContextId: page.browserContextId }, undefined, 15000)
        return (out.cookies || [])
          .filter((c) => /(^|\.)qishui\.com$/.test(String(c.domain || '')))
          .map((c) => `${c.name}=${c.value}`)
          .join('; ')
      },
      close,
      get closed() {
        return closed
      },
    }
  }

  function dispose() {
    disposed = true
  }

  return {
    available: !reason,
    reason,
    chromePath: chromePath || null,
    device,
    open,
    dispose,
  }
}
