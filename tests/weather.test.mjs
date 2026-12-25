import test from 'node:test'
import assert from 'node:assert/strict'
import { createWeather, weatherScene } from '../bundle/host/weather.js'

test('天气码分景，晴夜没有日光，雷暴不闪，未知不猜', () => {
  for (const [scene, codes] of Object.entries({
    snow: [71, 73, 75, 77, 85, 86], rain: [51, 55, 61, 63, 67, 82, 95, 99], mist: [45, 48], cloud: [2, 3],
  })) {
    for (const weather_code of codes) assert.equal(weatherScene({ weather_code }), scene)
  }
  assert.equal(weatherScene({ weather_code: 0, is_day: 1 }), 'sun')
  assert.equal(weatherScene({ weather_code: 1, is_day: 0 }), 'moon')
  for (const weather_code of [null, 0, 4, 79, 100, '73']) assert.equal(weatherScene({ weather_code }), null)
})

test('天气请求合并，一刻钟后刷新，不缓存缺失值', async () => {
  let time = 100
  let n = 0
  const service = createWeather({ now: () => time, fetchImpl: async () => {
    n++
    return Response.json({ current: { weather_code: [71, null, 65][n - 1] } })
  } })
  const city = { lat: 41.8, lon: 123.4 }
  const a = service.current(city)
  assert.equal(service.current(city), a)
  assert.deepEqual(await a, { scene: 'snow', until: 900100 })
  time = 900099
  assert.equal(service.current(city), a)
  time++
  await assert.rejects(service.current(city))
  assert.equal((await service.current(city)).scene, 'rain')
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
