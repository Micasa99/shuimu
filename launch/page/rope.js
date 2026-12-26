// 绳子。奖品、排行榜、画廊三处共用：夹在绳上的东西各是一只摆，能点赞的题卡只留微风，手靠近就停住；影子落在墙上跟着摆。
import { clamp, el, moving } from './kit.js'

const NS = 'http://www.w3.org/2000/svg', thread = () => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.append(p); return [s, p] }
export const rough = i => { const x = Math.sin(i * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x) }
const all = new Set(), near = new Set()                                          // near：现在看得见的几个放绳子的盒子
let dragged = false

/** 一根绳。items 是 [{ card, cast, src }]：card 挂的东西，cast 它的影子，src 是到了眼前才取的图。
    lay：name 写成类名，样式靠它；a、b 两头多高，sag 垂多少，单位是 u（不给就是第一张的宽）；off 影子落多远（宽的倍数）。
    排法三选一：loop 首尾相接、隔 gap 个宽一张；at 每张的中线在百分之几；flow 一张挨一张，放不下可以拖。size 给了就由它定每张多大（排行榜，名次和赞数变了会跟着变）。 */
export class Rope {
  constructor(host, items, lay) {
    const [s1, p1] = thread(), [s2, p2] = thread()
    this.host = host; this.lay = lay; this.x = this.v = 0; this.paths = [p1, p2]
    this.under = el('div', { className: 'shade ' + (lay.name ?? ''), ariaHidden: 'true' }, s2); this.box = el('div', { className: 'rope ' + (lay.name ?? '') }, s1); this.n = 0; this.cards = []
    host.append(this.under, this.box); all.add(this); this.arrange(items)
  }
  /** 换一批、换个次序：还在的沿着绳子滑过去，新来的挂上，走了的取下。 */
  arrange(items) {
    const { lay } = this, had = new Map(this.cards.map(c => [c.card, c])), hang = o => { const i = this.n++; this.under.append(o.cast); this.box.append(o.card); return { ...o, img: o.src && o.card.querySelector('img'), a: 0, w: 0, at: 0, seen: false, k: 1 + (rough(i) - .5) * (lay.vary ?? 0), slip: (rough(i + 50) - .5) * (lay.slip ?? 0), lean: (rough(i + 9) - .5) * (lay.lean ?? .05) } }
    this.cards = items.map(o => { const c = had.get(o.card); had.delete(o.card); return c ?? hang(o) }); for (const c of had.values()) { c.card.remove(); c.cast.remove() }
    this.measure()
  }
  end() { all.delete(this); this.under.remove(); this.box.remove() }
  measure() {
    const { lay, cards } = this; this.w = this.host.clientWidth
    cards.forEach((c, i) => {
      if (lay.size) { [c.cw, c.ch] = lay.size(this, i, c); for (const e of [c.card, c.cast]) { e.style.width = c.cw + 'px'; e.style.height = c.ch + 'px' } return }
      c.cw = c.card.offsetWidth; c.ch = c.card.offsetHeight; if (c.cast.tagName === 'I') { c.cast.style.width = c.cw + 'px'; c.cast.style.height = c.ch + 'px' }
    })
    const cw = this.cw = cards[0]?.cw || 160; this.u = lay.u?.(this) ?? cw; this.min = 0
    if (lay.loop) { this.gap = cw * lay.gap; this.span = cards.length * this.gap; this.loop = this.span > this.w + cw * 1.6; this.min = Math.min(0, this.w * .85 - this.span) }
    else if (lay.at) cards.forEach((c, i) => { c.to = lay.at(this)[i] * this.w - c.cw / 2 })
    else { const [left, right, least, most] = lay.flow(this), sum = cards.reduce((n, c) => n + c.cw, 0), gap = clamp((this.w - left - right - sum) / (cards.length - 1 || 1), least, most); let x = left; for (const c of cards) { c.to = x; x += c.cw + gap } this.min = Math.min(0, this.w - x + gap - right) }
    for (const c of cards) c.px ??= c.to + (this.shown ? lay.enter ?? 0 : 0)
    this.shown = true
    let d = ''; for (let x = -30; x <= this.w + 30; x += 24) d += `${d ? 'L' : 'M'}${x} ${this.y(x).toFixed(1)}`; for (const p of this.paths) p.setAttribute('d', d)
    this.under.firstChild.style.transform = `translate(${cw * lay.off[0]}px,${cw * lay.off[1]}px)`
  }
  y(x) { const t = clamp(x / this.w, -.05, 1.05), { a, b, sag } = this.lay; return this.u * (a + (b - a) * t + sag * 2 * t * (1 - t)) }
  place(i) {
    const c = this.cards[i]; if (!this.lay.loop) return c.px + this.x
    const m = this.cw * 1.4; let x = (i + c.slip) * this.gap + this.x + this.cw * this.lay.from; if (this.loop) x = ((x + m) % this.span + this.span) % this.span - m; return x
  }
  push(by, v) { for (const r of [this, ...(this.with ?? [])]) { r.x += by * (r.lay.run ?? 1); r.v = r.v * .6 + v * .4 * (r.lay.run ?? 1); r.used = true } }
  step(dt, t, live) {
    const aim = this.lay.steady && (this.over || this.held || this.focused || this.pressed)
    if (this.glide) { const g = this.glide; g.t = Math.min(1, g.t + dt / g.ms); const e = 1 - (1 - g.t) ** 4, was = this.x; this.x = g.from + g.by * e; this.v = dt ? (this.x - was) / dt : 0; if (g.t === 1) { this.glide = null; this.v = 0 } }
    else if (!this.held) { this.x += this.v * dt; this.v *= Math.exp(-dt * 2.4); if (live && this.loop && !aim && !this.used) this.x -= dt * 4 * (this.lay.run ?? 1);      // 没人碰过的时候慢慢地走；拖过、找过、点过，就停在那里
      if (!this.loop && !this.lay.still) this.x += (clamp(this.x, this.min, 0) - this.x) * Math.min(1, dt * 6) }
    // 按钮在纸条末端，同样的转角会放大成很大的位移。接近时保持当前角度，不能突然回正。
    const jerk = clamp((this.v - (this.last ?? this.v)) * .001, -.45, .45), [ox, oy] = this.lay.off; this.last = this.v
    this.cards.forEach((c, i) => {
      // 名次变了，沿着绳子滑到新的位置，滑的时候自己会晃
      let shove = 0; if (c.px !== undefined && c.px !== c.to) { const was = c.px; c.px = live ? c.px + (c.to - c.px) * (1 - Math.exp(-dt * 5)) : c.to; if (Math.abs(c.to - c.px) < .3) c.px = c.to; const v = dt ? (c.px - was) / dt : 0; shove = clamp((v - (c.pv ?? 0)) * .0012, -.3, .3); c.pv = v }
      const x = c.at = this.place(i), seen = x > -c.cw * 1.3 && x < this.w + c.cw * .1
      if (seen !== c.seen) { c.seen = seen; c.card.style.visibility = c.cast.style.visibility = seen ? 'visible' : 'hidden' }
      if (!seen) return
      if (c.img && !c.img.src && Math.abs(this.v) < 700) c.img.src = c.src                    // 绳子飞过去的时候不取图，停下来才取
      // 风一阵一阵从左往右走过去，不是各晃各的
      if (!live) c.a = c.w = 0
      else if (aim) c.w = 0
      else if (this.lay.steady) {
        // 以卡底位移计，静止时至多左右各 1.5px，拖动也不向摆锤叠加冲量。
        const breeze = 1.5 * Math.sin(t * .65 + i * 1.7) / Math.max(1, c.ch)
        c.a += (breeze - c.a) * (1 - Math.exp(-dt * 3))
      } else {
        c.w += ((-22 * Math.sin(c.a) - 1.35 * c.w + Math.max(0, Math.sin(t * .55 - x * .0032)) ** 3 * .75 + Math.sin(t * 1.9 + i * 2.7) * .09) * dt - jerk - shove) * (this.lay.light ?? 1)
        c.a = clamp(c.a + c.w * dt, -.7, .7)
      }
      const y = this.y(x + c.cw / 2) + (c.up ?? 0), turn = c.a + c.lean
      c.card.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${turn.toFixed(4)}rad) scale(${c.k.toFixed(3)})`
      c.cast.style.transform = `translate3d(${(x + this.cw * ox).toFixed(1)}px,${(y + this.cw * oy).toFixed(1)}px,0) rotate(${(turn * 1.15).toFixed(4)}rad) scale(${c.k.toFixed(3)})`
    })
  }
  /** 滑到第 i 张在正中 */
  to(i, slow = true) {
    let by = this.w / 2 - this.cards[i].cw / 2 - this.place(i)
    if (this.loop) by = ((by + this.span / 2) % this.span + this.span) % this.span - this.span / 2; else by = clamp(this.x + by, this.min, 0) - this.x
    if (slow && moving()) this.glide = { from: this.x, by, t: 0, ms: clamp(Math.abs(by) / 2600, .5, 1.9) }; else { this.x += by; this.v = 0; this.step(0, 0, false) }
    this.used = true
  }
  /** 往一边翻过去几张 */
  turn(n) { this.used = true; const by = -n * (this.gap ?? this.cw * 1.4); if (moving()) this.glide = { from: this.x, by: this.loop ? by : clamp(this.x + by, this.min, 0) - this.x, t: 0, ms: .7 }; else { this.x += by; this.step(0, 0, false) } }

}

/* ---------- 手 ---------- */
let grab = null, sweep = null
const held = host => [...all].find(r => r.host === host && (!r.lay.still || r.lay.steady) && r.lay.name !== 'far')
function hand(host) {
  const stop = r => { r.v = 0; r.glide = null }
  host.addEventListener('pointerdown', e => {
    const rope = held(host); dragged = false
    if (!rope || !e.isPrimary) return
    rope.used = rope.pressed = true; stop(rope)
    grab = { rope, id: e.pointerId, x: e.clientX, last: e.clientX, t: performance.now() }
  })
  host.addEventListener('pointerover', e => {
    const r = held(host)
    if (r && !grab && e.target.closest('.stamp')) stop(r)
  })
  host.addEventListener('focusin', e => {
    const r = held(host)
    if (r && e.target.matches(':focus-visible')) { r.focused = true; r.v = 0 }
  })
  host.addEventListener('focusout', () => { const r = held(host); if (r) r.focused = false })
  host.addEventListener('click', e => { if (dragged) { e.stopPropagation(); e.preventDefault() } }, true)      // 拖完绳子松手，手底下不管是卡还是印，都不算点
  host.addEventListener('pointerenter', e => {
    const r = held(host)
    if (r && e.pointerType !== 'touch') { r.over = true; r.v = 0 }
  })
  host.addEventListener('pointerleave', () => { const r = held(host); if (r) r.over = false })
  // 触控板左右划也能拖；上下划照样滚页面
  host.addEventListener('wheel', e => { const r = held(host); if (!r || r.lay.still || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); r.glide = null; r.push(-e.deltaX, -e.deltaX * 12) }, { passive: false })
}
addEventListener('pointermove', e => {
  const now = performance.now()
  if (grab) {
    if (grab.id !== e.pointerId || grab.rope.lay.still) return
    const by = e.clientX - grab.last, dt = Math.max(8, now - grab.t); if (Math.abs(e.clientX - grab.x) > 6) dragged = true
    if (dragged) { for (const r of [grab.rope, ...(grab.rope.with ?? [])]) r.held = true; grab.rope.push(by, by / dt * 1000) }
    grab.last = e.clientX; grab.t = now
  } else if (e.pointerType === 'mouse' && sweep) {
    // 指针像手一样从卡片下面扫过去
    const vx = (e.clientX - sweep.x) / Math.max(8, now - sweep.t)
    for (const r of all) if (near.has(r.host) && !r.lay.steady && r.lay.name !== 'far') { const b = r.box.getBoundingClientRect(); if (e.clientY > b.top - 40 && e.clientY < b.bottom + 40) for (const c of r.cards) { const top = b.top + r.y(c.at + c.cw / 2); if (c.seen && e.clientX > c.at - 6 && e.clientX < c.at + c.cw + 6 && e.clientY > top + 20 && e.clientY < top + c.ch) c.w -= clamp(vx * .3, -.5, .5) * (r.lay.light ?? 1) } }
  }
  sweep = { x: e.clientX, t: now }
}, { passive: true })
for (const end of ['pointerup', 'pointercancel']) addEventListener(end, e => { if (!grab || grab.id !== e.pointerId) return; grab.rope.pressed = false; for (const r of [grab.rope, ...(grab.rope.with ?? [])]) r.held = false; grab = null; setTimeout(() => { dragged = false }) })

/* ---------- 动 ---------- */
let on = false, last = 0, t = 0, beat = 0, paint = null
function run(now) {
  if (!on) return
  const dt = Math.min(.04, (now - last) / 1000); last = now; t += dt
  if (beat++ % 2) paint?.(t)
  if (!document.querySelector('dialog[open]')) for (const r of all) if (near.has(r.host)) r.step(dt, t, true)      // 正看着一张卡，后面的都停下
  requestAnimationFrame(run)
}
export const still = () => { paint?.(t); for (const r of all) r.step(0, 0, false) }
/** 每隔一帧画一次墙上的光 */
export const wall = f => { paint = f }
/** 走到眼前才动，走开就停；几处的绳子各看各的。main 是整段，hosts 是放绳子的几个盒子 */
export function wake(main, hosts) {
  const eye = new IntersectionObserver(list => { for (const x of list) x.isIntersecting ? near.add(x.target) : near.delete(x.target) }, { rootMargin: '80px' })
  for (const h of hosts) { eye.observe(h); hand(h) }
  new IntersectionObserver(list => { const x = list[list.length - 1]; if (x.isIntersecting && !on) { if (!moving()) return still(); on = true; last = performance.now(); requestAnimationFrame(run) } else if (!x.isIntersecting) on = false }, { rootMargin: '80px' }).observe(main)
}
let wide = innerWidth
addEventListener('resize', () => { if (innerWidth === wide) return; wide = innerWidth; for (const r of all) { for (const c of r.cards) c.px = undefined; r.measure() } still() })
