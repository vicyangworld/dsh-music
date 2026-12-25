/** 页眉与天气预览共用的湖畔小景。只输出固定绘图指令，无脚本、字体或外链。
 * 坐标 480 × 100。主要天气特征集中在中央，窄面板会裁掉两岸。 */
const colors = {
  // 天空、地平线、远山、近山、前景、水
  dawn: ['#938bdf', '#ffd2a1', '#c99cac', '#917f9f', '#594f77', '#e8bbac'],
  sun: ['#65c5fa', '#fff5c4', '#89c9ca', '#55acb5', '#286b7a', '#7dc9d4'],
  cloud: ['#619ddc', '#e6f6ff', '#a6cadd', '#739ebd', '#3f698d', '#9abfd4'],
  overcast: ['#8c9fb3', '#d7e0e3', '#93a3b0', '#677a8a', '#3c5065', '#98aab6'],
  mist: ['#accec8', '#eff5ee', '#96b6b7', '#699193', '#43696c', '#d3e5df'],
  rain: ['#447490', '#a4c9d6', '#6593a9', '#406884', '#1d3b59', '#6397ae'],
  storm: ['#393961', '#a799ce', '#746fa2', '#4c4978', '#282949', '#706c9d'],
  snow: ['#82abcf', '#e7f3ff', '#a7c4df', '#748eb1', '#405e89', '#c7dceb'],
  dusk: ['#aa71b3', '#ffb35c', '#df7563', '#9c5267', '#542e58', '#e97d6c'],
  moon: ['#11214c', '#7274bc', '#4f5994', '#343e78', '#1b2451', '#49579b'],
}

const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('')
const path = (d, fill, opacity = 1) => `<path fill="${fill}" opacity="${opacity}" d="${d}"/>`
const disc = (x, y, r, fill, opacity = 1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"/>`
const gradient = (id, top, bottom) => `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`

// 云朵的光沿、背阴面分开，阴天用更低、更厚的云盖替代卷积云。
function clouds(scene, night) {
  const puff = (x, y, scale) => `<g transform="translate(${x} ${y}) scale(${scale})">
    ${path('M-77 0Q-73 -9 -59 -8Q-55 -20 -40 -16C-38 -28 -28 -32 -17 -29C-7 -60 33 -51 35 -25Q55 -26 57 -11Q71 -12 76 0Z', 'url(#cloud)')}
    ${path('M-65 0Q-55 -11 -41 -7Q-32 -21 -16 -14Q-8 -24 2 -18Q18 -30 29 -14Q36 -18 44 -10Q52 -9 57 0Z', '#7395bc', .17)}
    </g>`
  if (scene === 'cloud') return puff(126, 54, .55) + puff(253, 58, .92) + puff(306, 59, .54) + puff(376, 46, .4)
  if (!['overcast', 'rain', 'storm'].includes(scene)) return ''
  const thunder = scene === 'storm'
  return `<g fill="${night || thunder ? '#1f264b' : scene === 'rain' ? '#214767' : '#4b617a'}">
    <path opacity=".35" d="M0 0H480V34Q415 31 392 40Q349 54 317 43Q287 55 256 43Q222 59 193 46Q168 49 147 42Q110 57 74 39L0 46Z"/>
    <path opacity=".68" d="M0 0H480V20Q439 36 394 25Q370 40 341 34Q306 47 277 32Q248 52 210 35Q192 41 173 33Q141 37 112 27Q83 42 45 29H0Z"/>
    <path opacity=".58" d="M0 0H480V12Q380 29 327 16Q308 30 274 20Q235 31 212 21Q187 29 150 18Q118 22 98 14L0 18Z"/>
  </g>` + (thunder ? path('M251 28L219 59L237 56L220 71L264 45L241 48Z', '#fff4aa') : '')
}

function sky(scene, night) {
  let out = ''
  if (scene === 'moon' || night && scene === 'cloud') {
    out += repeat(43, (i) => disc(55 + i * 83 % 370, 7 + i * 37 % 60, i % 3 ? .65 : 1, '#fffbd6', .86))
    out += path('M171 32l1 4 4 1-4 1-1 4-1-4-4-1 4-1zM275 15l1.3 5 5 1-5 1-1.3 5-1.3-5-5-1 5-1zM310 39l1 3 3 1-3 1-1 3-1-3-3-1 3-1z', '#fffbd6')
    out += disc(226, 37, 43, 'url(#glow)', .35)
    out += path('M230 17A21 21 0 1 0 246 47A20 20 0 0 1 230 17Z', '#fff4c4')
  }
  if (['sun', 'cloud', 'dawn', 'dusk'].includes(scene) && !night) {
    const y = { sun: 38, cloud: 39, dawn: 67, dusk: 68 }[scene]
    const x = scene === 'cloud' ? 213 : 234
    out += disc(x, y, 107, 'url(#glow)')
    if (scene === 'sun') out += repeat(12, (i) => `<path transform="rotate(${i * 30} 234 38)" d="M234 11v-6" stroke="#ffbc39" stroke-width="2.6" stroke-linecap="round"/>`)
    out += disc(x, y, scene === 'dusk' ? 28 : 20, scene === 'sun' ? '#ffb82d' : '#fff6ce')
    if (scene === 'dusk' || scene === 'dawn') {
      out += path('M80 46L167 40L210 46ZM111 54L177 49L262 54ZM234 61L316 53L395 61ZM258 31L289 25L379 31Z', '#fff1cc', .65)
    }
    if (scene !== 'cloud') out += `<path d="M152 30q6 0 9 5 3-5 9-5m-32 12q5 0 7 4 2-4 7-4m21-19q4 0 6 3 2-3 6-3" fill="none" stroke="#44516c" stroke-width="1.6" stroke-linecap="round"/>`
  }
  return out + clouds(scene, night)
}

function lake(scene, palette) {
  const [, rim, far, mid, ink] = palette
  const snow = scene === 'snow'
  const fog = scene === 'mist'
  const veil = (y, opacity) => `<g transform="translate(${(y * 37 % 70) - 35} ${y}) scale(${y % 2 ? 1 : .86} 1)" opacity="${opacity}">${path('M34 8Q112 -4 180 4T286 3Q352 -4 456 7Q336 5 248 12Q141 5 34 8', '#f5fffc')}</g>`
  const peaks = 'M0 61L55 72L93 54L125 64L173 42L195 56L211 54L248 72L277 60L304 64L342 49L360 55L417 47L480 81V100H0Z'
  let out = path(peaks, far)
  if (snow) out += path('M142 56L173 42L195 56L178 51L174 54L168 50L160 55L162 51ZM306 63L342 49L360 55L344 54L338 57L333 55Z', '#f6feff')
  if (fog) out += veil(30, .84) + veil(47, .95)
  out += path('M0 44L77 43L129 64L161 59L222 84L270 75L329 62L350 65L420 40L480 56V100H0Z', mid)
  out += path('M0 77H480V100H0Z', 'url(#lake)')
  if (fog) out += veil(58, .9) + veil(67, .8)
  const light = ['sun', 'moon', 'dusk', 'dawn'].includes(scene)
  out += repeat(9, (i) => {
    const x = (light ? 233 : 210) + (i * 23 % 17) - 8
    return path(`M${x - 18 + i} ${78 + i * 2.5}h${36 - i * 2}l-5 1h-24Z`, light ? '#fff6ce' : rim, .6)
  })
  const bank = 'M0 69Q81 62 133 80L194 89L115 92L168 100H0ZM480 58Q399 55 360 75Q306 76 276 87L318 90L305 92L366 94L328 100H480Z'
  out += path(bank, ink)
  if (snow) out += path('M0 65Q81 58 133 76L194 89L130 82L83 73L0 77ZM480 54Q399 51 360 71Q306 72 276 87L336 80L359 81L420 66L480 68Z', '#fff')
  // 岸边高低错落的杉林，木屋在右岸。近端透明度由客户端遮罩收掉。
  const trees = [[76,73,31],[95,74,46],[111,78,30],[128,80,22],[136,84,29],[148,84,17],[162,86,10],
    [298,83,13],[309,82,22],[351,78,18],[362,76,40],[374,71,24],[387,69,38],[410,62,43]]
  for (const [x,y,h] of trees) {
    out += `<g transform="translate(${x} ${y}) scale(${h / 40})">`
      + path('M-1 0V-6H-11L-5 -17H-9L-4 -27H-6L0 -40L6 -27H4L9 -17H5L11 -6H1V0Z', ink)
      + (snow ? path('M-6 -27L0 -40L6 -27L0 -31ZM-9 -17L-4 -27L-1 -26L-4 -21L2 -23ZM-11 -6L-5 -17L0 -17L-5 -11L6 -10Z', '#f3fbff') : '') + '</g>'
  }
  out += path('M319 81V69L326 61H338V56H341V64L347 70V79Z', ink)
    + path('M320 80V69L326 63L332 70V79Z', '#ba7051')
    + path('M316 70L325 60H342L350 70H332L326 64L320 70Z', snow ? '#fff' : ink)
    + path('M323 70h4v5h-4ZM335 72h3v4h-3ZM341 72h3v4h-3Z', '#ffdb87')
  if (fog) out += veil(78, .83) + veil(88, .74)
  if (['rain', 'storm'].includes(scene)) {
    out += repeat(48, (i) => path(`M${61 + i * 137 % 360} ${36 + i * i * 31 % 49}l-5 12 3-12Z`, '#caefff', .76))
    out += '<g fill="none" stroke="#b3dcef"><ellipse cx="186" cy="96" rx="10" ry="2"/><ellipse cx="267" cy="91" rx="14" ry="2"/></g>'
  }
  if (snow) {
    out += repeat(64, (i) => disc(50 + i * 73 % 380, 10 + i * 29 % 80, i % 3 ? 1 : 1.7, '#fff', .9))
    out += `<g transform="translate(235 36)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round">${repeat(6, (i) => `<path transform="rotate(${i * 60})" d="M0 0V-20M-6 -16L0 -10L6 -16"/>`)}</g>`
  }
  return out
}

export function weatherArt(scene, phase) {
  if (!Object.hasOwn(colors, scene)) return null
  // 缺省参数按场景给：晴夜仍是夜，其余按白天；只认四个已知时段，未知值不进入输出。
  if (!['day', 'night', 'dawn', 'dusk'].includes(phase)) phase = scene === 'moon' ? 'night' : 'day'
  const night = phase === 'night' && !['sun', 'dawn', 'dusk'].includes(scene)
  const palette = [...colors[scene]]
  if (night) [palette[0], palette[1]] = colors.moon
  else if (phase === 'dawn' || phase === 'dusk') palette[1] = colors[phase][1]
  const [top, rim, , , , water] = palette
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="100" viewBox="0 0 480 100">
    <defs>
      ${gradient('sky', top, rim)}
      ${gradient('lake', water, rim)}
      ${gradient('cloud', night ? '#a9b6d6' : '#ffffff', night ? '#6679aa' : '#edf4ff')}
      <radialGradient id="glow"><stop stop-color="#ffffcf"/><stop offset="1" stop-color="#ffc455" stop-opacity="0"/></radialGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0H480V85H0Z"/>
    ${sky(scene, night)}
    ${lake(scene, palette)}
  </svg>`
}
