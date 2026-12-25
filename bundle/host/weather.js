/** 面板天气。只查手选的城市，不做 IP 定位，不写盘。
 * Open-Meteo / GeoNames，天气码见 https://open-meteo.com/en/docs 。 */
export function weatherScene(current) {
  const code = current?.weather_code
  if (code === 0 || code === 1) return current.is_day === 1 ? 'sun' : current.is_day === 0 ? 'moon' : null
  if ([2, 3].includes(code)) return 'cloud'
  if ([45, 48].includes(code)) return 'mist'
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow'
  // 雷雨也只落雨丝，不闪光。
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code)) return 'rain'
  return null
}

const validPoint = (lat, lon) => Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180
const round = (n) => Number(n.toFixed(2))
const text = (v) => typeof v === 'string' ? v.trim().slice(0, 80) : ''

export function createWeather({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const shutdown = new AbortController()
  let last = null
  async function get(url, params) {
    const res = await fetchImpl(url + '?' + new URLSearchParams(params), {
      signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(6000)]), redirect: 'error',
    })
    if (!res.ok) throw new Error('天气服务暂不可用')
    return res.json()
  }

  async function cities(input) {
    const name = text(input?.name)
    if (name.length < 2 || input.name.length > 80) return null
    const data = await get('https://geocoding-api.open-meteo.com/v1/search', {
      name, language: input.language === 'en' ? 'en' : 'zh', count: 5,
    })
    // 无结果时上游省略 results。同名城市由用户选，查询词不随之后的自动刷新发送。
    const results = (data.results ?? []).slice(0, 5)
      .filter((r) => text(r?.name) && validPoint(r.latitude, r.longitude))
      .map((r) => ({
        label: [...new Set([text(r.name), text(r.admin1), text(r.country)].filter(Boolean))].join(' · '),
        lat: round(r.latitude), lon: round(r.longitude),
      }))
    return { results }
  }

  function current(input) {
    if (!validPoint(input?.lat, input?.lon)) return null
    const latitude = round(input.lat)
    const longitude = round(input.lon)
    const key = latitude + ',' + longitude
    // 只留最近一座城市一刻钟。并发挂载共用请求，失败不缓存，也不回退到上一座城市。
    if (last?.key === key && now() < last.until) return last.pending
    const until = now() + 15 * 60_000
    const pending = get('https://api.open-meteo.com/v1/forecast', {
      latitude, longitude, current: 'weather_code,is_day', forecast_days: 1,
    }).then((data) => {
      const scene = weatherScene(data.current)
      if (!scene) throw new Error('天气数据不完整')
      return { scene, until }
    }).catch((err) => {
      if (last?.pending === pending) last = null
      throw err
    })
    last = { key, until, pending }
    return pending
  }

  return { cities, current, dispose() { shutdown.abort(); last = null } }
}
