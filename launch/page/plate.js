// 刻图。把明暗刻成一根根线：线的粗细就是明暗，停在哪里都是一张没刻完的版。
// 月亮的线顺着球面的纬线弯，外面是夜空的横线，月相照日子算；别的图就是微微起伏的横线，暗处最后压一层斜线。
// 用在三处：题卡、赛程那条月相长卷、最底下晾着题卡的那一夜。
import { clamp } from './kit.js'

export const INK = '#1f1d1a', PAPER = '#ece7dc'
const BURIN = '#6d5a8c', STEP = 5, TILT = .3, MONTH = 29.530588853
const noise = n => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x) }
const soft = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t) }

// 那一天的月亮亮几成、是渐满还是渐亏。从 2027 年 1 月 7 日的新月往两头数，误差不到半天
export function moonOf(ms) { const age = (((ms - Date.UTC(2027, 0, 7, 20, 24)) / 864e5) % MONTH + MONTH) % MONTH; return { lit: (1 - Math.cos(age / MONTH * 2 * Math.PI)) / 2, waxing: age < MONTH / 2 } }
// 第几题就是第几夜：从蛾眉月到残月二十四夜，轮着来。一起挂出来的题，月亮个个不同
export const dayOf = no => Date.UTC(2027, 0, 7, 20, 24) + (2.8 + (no - 1) % 24 * 1.04) * 864e5

// 每条线是一串点 [x, y, 半粗]，半粗为 0 的地方刀抬起来
const smooth = line => line.map((p, i) => [p[0], p[1], p[2] && (p[2] * 2 + (line[i - 1]?.[2] ?? p[2]) + (line[i + 1]?.[2] ?? p[2])) / 4])
const thick = (k, pitch, seed) => { const h = pitch * .43 * Math.pow(k, 1.15) * (.92 + noise(seed) * .16); return h < pitch * .022 ? 0 : h }

// 月面。lit 亮几成，waxing 亮在右边；light 是夜里的白线（亮处粗），平时是纸上的黑线（暗处粗）
function disc(tone, { x, y, r, lit = 1, waxing = true, rows = 58, light = false }) {
  const step = clamp(r * .012, 1.2, STEP), pitch = 2 * r * .96 / rows, ct = Math.cos(TILT), st = Math.sin(TILT), a = Math.acos(clamp(2 * lit - 1, -1, 1)), sun = [(waxing ? 1 : -1) * Math.sin(a), Math.cos(a)], out = []
  const look = (s, u) => { const i = clamp((s + 1) / 2 * tone.w | 0, 0, tone.w - 1), j = clamp((1 - u) / 2 * tone.w | 0, 0, tone.w - 1); return soft(.2, .92, tone.t[j * tone.w + i] / 255) }
  for (let i = 0; i < rows; i++) {
    const m = -1 + (i + .5) * 2 / rows, half = Math.sqrt(1 - m * m), line = []
    for (let s = half; s >= -half; s -= step / r) {
      const z = Math.sqrt(Math.max(0, 1 - m * m - s * s)), u = m * ct - z * st, front = m * st + z * ct
      if (front < 0) continue                                                                 // 转到背面去了
      const day = lit > .985 ? 1 : soft(-.03, .14, s * sun[0] + front * sun[1]), k = look(s, u), apart = clamp(ct + m * st / Math.max(.2, z), .3, 1.35)
      line.push([x + s * r, y - u * r, thick(light ? day * (1 - .8 * k) * .8 + .03 : k * day + .84 * (1 - day), pitch * apart, i * 97 + s * 500 + x)])
    }
    if (line.length > 3) out.push(smooth(line))
  }
  return out
}
// 夜空：从右到左的粗横线
const sky = (w, h, n, half) => Array.from({ length: n }, (_, i) => { const pitch = h / n, y0 = h - (i + .5) * pitch, line = []; for (let x = w + STEP; x >= -STEP; x -= STEP) line.push([x, y0 + Math.sin(x / 113 + y0 * .012) * pitch * .1 + Math.sin(x / 44 + i) * pitch * .03, pitch * (half + noise(i * 53 + (x | 0)) * .035)]); return smooth(line) })
// 别的图
function photo(tone, S, n) {
  const pitch = S / n, at = (x, y) => tone.t[clamp(y / S * tone.w | 0, 0, tone.w - 1) * tone.w + clamp(x / S * tone.w | 0, 0, tone.w - 1)] / 255, out = [], hatch = []
  for (let i = 0; i < n; i++) { const y0 = S - (i + .5) * pitch, line = []; for (let x = S + STEP; x >= -STEP; x -= STEP) line.push([x, y0 + Math.sin(x / S * 9 + y0 * .012) * pitch * .1 + Math.sin(x / S * 23 + i) * pitch * .03, thick(at(x, y0), pitch, i * 97 + (x | 0))]); out.push(smooth(line)) }
  for (let k = S * 1.75; k > 0; k -= pitch * 1.5) { const line = []; for (let y = S; y >= 0; y -= STEP) { const x = k - (S - y) * .62, q = pitch * .13 * soft(.56, .95, x > 0 && x < S ? at(x, y) : 0); line.push([x, y, q > .3 ? q : 0]) } if (line.some(p => p[2])) hatch.push(line) }
  return { out, hatch }
}

// 把一条线从第 a 点刻到第 b 点；没到头时，刀尖那一小截收细
function cut(g, line, a, b) {
  const end = b >= line.length - 1, wide = i => line[i][2] * (end ? 1 : clamp((b - i) / 9))
  for (let i = a; i <= b; i++) {
    if (!line[i][2]) continue
    let j = i; while (j < b && line[j + 1][2]) j++
    g.beginPath(); for (let k = i; k <= j; k++) g.lineTo(line[k][0], line[k][1] - wide(k))
    for (let k = j; k >= i; k--) g.lineTo(line[k][0], line[k][1] + wide(k))
    g.fill(); i = j
  }
}
// 明暗图。月亮的是现成的；彩色图取亮度，按它自己的明暗拉开，灰蒙蒙的图也刻得出来
export function toneOf(pic, moon) {
  const w = 288, c = Object.assign(document.createElement('canvas'), { width: w, height: w }), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(pic, 0, 0, w, w)
  const d = g.getImageData(0, 0, w, w).data, t = new Uint8ClampedArray(w * w)
  if (moon) { for (let i = 0; i < t.length; i++) t[i] = d[i * 4]; return { t, w } }
  const l = Float32Array.from(t, (_, i) => d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11), s = [...l].sort((a, b) => a - b), lo = s[s.length * .03 | 0], hi = s[s.length * .92 | 0]
  for (let i = 0; i < t.length; i++) t[i] = 255 * Math.pow(clamp(1 - (l[i] - lo) / Math.max(20, hi - lo)), 1.2)
  return { t, w }
}

/* 一版要刻的线：[{ line, part, t0, dt }]，t0、dt 是在整个过程里从几成开始、刻多久。
   返回 to(p)：只补上次以后的那几刀，所以每一帧都很省；它再返回每把刀停在哪里。 */
function work(g, { w, h, cuts, discs = [], ink = INK, wipe }) {
  const done = cuts.map(() => 0), rings = discs.map(() => 0)
  return p => {
    const tips = []
    for (const part of [...new Set(cuts.map(c => c.part))]) {
      g.save(); g.fillStyle = ink; g.beginPath()
      if (typeof part === 'number') { const d = discs[part]; g.arc(d.x, d.y, d.r * .996, 0, 7) } else { g.rect(0, 0, w, h); if (part === 'sky') for (const d of discs) { g.moveTo(d.x + d.r * 1.012, d.y); g.arc(d.x, d.y, d.r * 1.012, 0, 7) } }
      g.clip('evenodd')                                                                       // 线头不出版边，夜空不压进月面
      cuts.forEach((c, i) => {
        if (c.part !== part) return
        const b = Math.round((p >= 1 ? 1 : clamp((p - c.t0) / c.dt)) * (c.line.length - 1)), a = done[i]
        if (b <= a) return
        if (!a) wipe?.(c)
        cut(g, c.line, Math.max(0, a - 10), b); done[i] = b
        if (b < c.line.length - 1 && c.line[b][2]) tips.push(c.line[b])
      })
      g.restore()
    }
    discs.forEach((d, i) => { const q = p >= 1 ? 1 : clamp((p - (d.t0 ?? 0)) / (d.dt ?? .78)); if (d.ring !== false && q > rings[i]) { g.strokeStyle = ink; g.lineWidth = Math.max(1, d.r * .0075); g.beginPath(); g.arc(d.x, d.y, d.r, Math.PI * (.3 - 2 * rings[i]), Math.PI * (.3 - 2 * q), true); g.stroke(); rings[i] = q } })
    return tips
  }
}
const byRow = (lines, lanes, total, from = 0) => lines.map((c, i) => ({ ...c, t0: (from + i + noise(i + from + 9) * lanes * .5) / total, dt: lanes / total }))

// 题卡上的一块方版。moon 时 day 是哪一天的月亮；over 是在旧版上重刻，每条线动刀前先把自己那一条磨平
export function plate(g, S, pic, { moon = false, day, lanes = 14, over = false, ground = '#fbf8f1' } = {}) {
  const tone = toneOf(pic, moon)
  if (moon) {
    const d = { x: S / 2, y: S / 2, r: S * .4, ...(day ? moonOf(day) : {}) }, mid = l => l[l.length >> 1][1]
    const lines = [...sky(S, S, 66, .35).map(line => ({ line, part: 'sky' })), ...disc(tone, d).map(line => ({ line, part: 0 }))].sort((a, b) => mid(b.line) - mid(a.line))
    return work(g, { w: S, h: S, discs: [d], cuts: byRow(lines, lanes, lines.length + lanes * 1.6) })
  }
  const { out, hatch } = photo(tone, S, 92), total = out.length + hatch.length * .25 + lanes * 1.6
  const cuts = [...byRow(out.map(line => ({ line, part: '', main: true })), lanes, total), ...hatch.map((line, i) => ({ line, part: '', t0: (out.length + i * .25) / total, dt: lanes / total }))]
  return work(g, { w: S, h: S, cuts, wipe: over && (c => { if (c.main) { g.fillStyle = ground; g.fillRect(0, c.line[0][1] - S / 184 - 2, S, S / 92 + 4); g.fillStyle = INK } }) })
}
// 一条长卷：夜空刻过去，经过几轮月亮。横着的从左往右；down 时竖着的从上往下。discs 按走的先后排
export function scroll(g, w, h, tone, discs, rows, down) {
  const flip = l => [...l].reverse(), cuts = sky(w, h, rows, .33).map((l, i, all) => ({ line: flip(l), part: 'sky', ...(down ? { t0: (1 - i / all.length) * .86 + noise(i + 3) * .03, dt: .1 } : { t0: noise(i + 3) * .1, dt: .86 }) }))
  const at = discs.map(d => ({ ...d, t0: clamp(down ? (d.y - d.r) / h : (d.x - d.r) / w) * .82, dt: .3 }))
  at.forEach((d, k) => disc(tone, d).forEach((l, i, all) => cuts.push({ line: flip(l), part: k, t0: d.t0 + (i / all.length) * .06 + noise(i + k * 70) * .05, dt: .16 })))
  return work(g, { w, h, cuts, discs: at })
}
// 夜里的一轮月亮：黑底上的白线，没有夜空
export function night(g, w, h, tone, d) {
  const lines = disc(tone, { ...d, light: true }).reverse()
  return work(g, { w, h, ink: PAPER, discs: [{ ...d, ring: d.ring ?? false }], cuts: byRow(lines.map(line => ({ line, part: 0 })), 20, lines.length + 32) })
}
// 刀尖：紫色的一小段，刻过去就没了
export function tips(g, S, list) {
  g.clearRect(0, 0, S, S); g.strokeStyle = g.fillStyle = BURIN; g.lineCap = 'round'; g.lineWidth = S * .0034
  for (const [x, y] of list) { g.globalAlpha = .5; g.beginPath(); g.moveTo(x, y); g.lineTo(x + S * .04, y); g.stroke(); g.globalAlpha = 1; g.beginPath(); g.arc(x, y, S * .0055, 0, 7); g.fill() }
}
