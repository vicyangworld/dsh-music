import test from 'node:test'
import assert from 'node:assert/strict'
import { createWeather, weatherScene, weatherConditions } from '../bundle/host/weather.js'
import { weatherArt } from '../bundle/host/weather-art.js'

const base = { time: 1000, wind_speed_10m: 0, wind_direction_10m: 0, precipitation: 0, snowfall: 0 }

test('天气码分景：阴、雷雨、晨昏各有自己的场景，未知不猜', () => {
  for (const [scene, codes] of Object.entries({
    snow: [71, 73, 75, 77, 85, 86],
    rain: [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82],
    mist: [45, 48], cloud: [2], overcast: [3], storm: [95, 96, 97, 99],
  })) {
    for (const weather_code of codes) assert.equal(weatherScene({ weather_code }), scene)
  }
  assert.equal(weatherScene({ weather_code: 0, is_day: 1 }), 'sun')
  assert.equal(weatherScene({ weather_code: 1, is_day: 0 }), 'moon')
  for (const weather_code of [null, 0, 4, 79, 100, '73']) assert.equal(weatherScene({ weather_code }), null)
})

test('自然感参数：风向只取东西分量，降水强弱分三档，日出落只在近旁换晨昏', () => {
  const clear = weatherConditions({ current: { ...base, weather_code: 0, is_day: 1, time: 1000, wind_speed_10m: 15, wind_direction_10m: 270 }, daily: { sunrise: [0], sunset: [0] } })
  assert.deepEqual(clear, { scene: 'sun', phase: 'day', wind: 0.5, power: 1 })
  const west = weatherConditions({ current: { ...base, weather_code: 61, is_day: 1, time: 1000, wind_speed_10m: 60, wind_direction_10m: 90 }, daily: {} })
  assert.equal(west.wind, -1)
  assert.equal(west.phase, 'day')
  assert.equal(weatherConditions({ current: { ...base, weather_code: 0, is_day: 1, time: 1000 }, daily: { sunrise: [3100], sunset: [9000] } }).scene, 'dawn')
  assert.equal(weatherConditions({ current: { ...base, weather_code: 0, is_day: 1, time: 1000 }, daily: { sunrise: [0], sunset: [2800] } }).scene, 'dusk')
  assert.equal(weatherConditions({ current: { ...base, weather_code: 3, is_day: 1, time: 1000 }, daily: { sunrise: [5000], sunset: [9000] } }).scene, 'overcast')
  assert.equal(weatherConditions({ current: { ...base, weather_code: 95, precipitation: 0 } }).power, 2)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 99, precipitation: 0 } }).power, 3)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 53 } }).power, 2)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 61, precipitation: 0.3 } }).power, 2)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 71, snowfall: 1.2 } }).power, 3)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 71, snowfall: 0.04 } }).power, 1)
  assert.equal(weatherConditions({ current: { ...base, weather_code: 0, is_day: 0 } }).phase, 'night')
  assert.equal(weatherConditions({ current: { weather_code: 0, is_day: 1 } }).wind, 0)
  assert.equal(weatherConditions({ current: null }), null)
})

test('天气请求合并，一刻钟后刷新，不缓存缺失值', async () => {
  let time = 100
  let n = 0
  const service = createWeather({ now: () => time, fetchImpl: async () => {
    n++
    return Response.json({ current: { weather_code: [71, null, 65][n - 1], is_day: 1, snowfall: 0.3 } })
  } })
  const city = { lat: 41.8, lon: 123.4 }
  const a = service.current(city)
  assert.equal(service.current(city), a)
  assert.deepEqual(await a, { scene: 'snow', phase: 'day', wind: 0, power: 2, until: 900100 })
  time = 900099
  assert.equal(service.current(city), a)
  time++
  await assert.rejects(service.current(city))
  const heavy = await service.current(city)
  assert.equal(heavy.scene, 'rain')
  assert.equal(heavy.power, 3)
  assert.equal(heavy.until, 1800100)
  assert.equal(n, 3)
  service.dispose()
})

test('城市无匹配返回空列表，坐标与搜索词越界不出网', async () => {
  let n = 0
  const service = createWeather({ fetchImpl: async () => { n++; return Response.json({}) } })
  for (const name of ['市', null, {}, 's'.repeat(81)]) assert.equal(await service.cities({ name }), null)
  for (const lon of ['35', NaN, -181, null, Infinity]) assert.equal(service.current({ lat: 0, lon }), null)
  assert.equal(n, 0)
  assert.deepEqual(await service.cities({ name: '不存在' }), { results: [] })
  service.dispose()
})

test('天气插画：十个场景各有一份离线 SVG，不接外链、不带脚本', () => {
  const scenes = ['sun', 'moon', 'cloud', 'overcast', 'mist', 'rain', 'storm', 'snow', 'dawn', 'dusk']
  const arts = scenes.map((scene) => weatherArt(scene))
  for (const svg of arts) {
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="100"'))
    assert.ok(svg.endsWith('</svg>'))
    assert.ok(!/<script|href=|url\(http/i.test(svg))
  }
  assert.equal(new Set(arts).size, scenes.length)
  assert.equal(weatherArt('nope'), null)
  assert.equal(weatherArt('snow', 'bogus'), weatherArt('snow', 'day'))
  assert.equal(weatherArt('moon'), weatherArt('moon', 'night'))
  assert.ok(weatherArt('storm').includes('#fff4aa'))
  assert.ok(weatherArt('snow').includes('#fff'))
})
