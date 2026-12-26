// 第二版首页。滚动就是放映：四格各展开一次，每条赛道四幕四张题卡，最后四格合成一座山，用爬山讲赛制。
// 画面在一张画布上（film.js），题卡和字是真的网页。改文案去 tracks.js；这里只管什么时候放到哪里。
import {film} from './film.js'
import {tracks, beats} from './tracks.js'

const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)]
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, k) => a + (b - a) * k
const ramp = (a, b, x) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k) }
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e }
const phrases = text => text.match(/[^，：。]*[，：。]|[^，：。]+/g).map(x => el('span', {textContent: x}))   // 一个分句放得下就不拆开，放不下再按平常的规矩折行
const root = document.documentElement, body = document.body, stage = $('.stage'), pin = $('.pin'), canvas = $('canvas'), still = $('.still'), write = $('.write'), ask = $('textarea')

/* ---------- 时间轴。len 是滚多少屏，sec 是自动放映时放几秒 ---------- */
const line = [], BEAT = .76
let total = 0
const add = (kind, len, sec, more) => { const x = {kind, at: total, len, sec, to: total + len, ...more}; line.push(x); total += len; return x }
add('hero', .3, 4)
tracks.forEach((track, i) => {
  const from = add('chapter', i ? .8 : .7, 2.6, {i}).at
  track.open = add('open', .32, 2.8, {i})
  add('deal', .3, 1.3, {i})
  track.q.forEach((q, j) => {
    q.from = j ? total - .38 : from                                            // 从露出一角到完全离开，镜头一直在走
    q.hold = add('hold', .42, 4.6, {i, j})
    if (j < 3) add('turn', .38, 2, {i, j})
    q.to = total + (j === 3 ? .45 : 0)
  })
})
const fold = add('fold', .95, 3.6), climb = add('climb', BEAT * beats.length, 5.2 * beats.length)
add('end', .3, 4)
stage.style.height = `calc(${total + 1} * 100svh)`
export const state = s => { const x = line.findLast(x => s >= x.at) ?? line[0]; return {...x, t: clamp((s - x.at) / x.len)} }
const beatAt = b => climb.at + (b + .32) * BEAT, half = x => x.at + x.len / 2
// 停手时总停在完整的一幕上，不停在半路
export function rest(s) {
  const x = state(s)
  if (x.kind === 'climb') { const k = x.t * beats.length, f = k % 1; return f < .6 ? s : x.at + (Math.floor(k) + (f < .74 ? .6 : 1.001)) * BEAT }
  return ['chapter', 'turn', 'deal', 'fold'].includes(x.kind) ? x.at + Math.round(x.t) * x.len : s
}
export const stops = [.1, ...tracks.flatMap(t => t.q.map(q => half(q.hold))), ...beats.map((_, b) => beatAt(b)), total - .1]
const places = {...Object.fromEntries(tracks.map((t, i) => [`t${i + 1}`, half(t.open)])), how: beatAt(0), write: total - .1}

/* ---------- 搭起页面 ---------- */
const slats = tracks.map((t, i) => el('li', {}, el('button', {onclick: () => go(places[`t${i + 1}`]), onpointerenter: e => { if (e.pointerType === 'mouse') over = i }, onpointerleave: () => { over = -1 }}, el('p', {}, el('b', {textContent: t.name}), el('span', {textContent: t.say})))))
$('.slats').append(...slats)
const tight = x => x.split(/(?<=，)/).flatMap(y => y.endsWith('，') ? [y.slice(0, -1), el('i', {className: 'c', textContent: '，'})] : [y])
for (const h of [$('.lead h1'), $('.write h2')]) h.replaceChildren(...h.innerHTML.split('<wbr>').flatMap(x => [...tight(x), el('wbr')]))
const lines = text => text.match(/[^。]+。/g).flatMap(x => x.length > 12 ? x.match(/[^，]+[，。]/g) : [x]).map(x => el('span', {}, ...tight(x)))
const openings = tracks.map(t => el('article', {}, el('h2', {}, ...lines(t.say))))
$('.chapters').append(...openings)
const decks = tracks.map((t, i) => {
  const cards = t.q.map((q, j) => {
    const card = el('li', {className: 'card', onclick: () => { if (!card.classList.contains('now')) go(half(q.hold)) }},
      el('img', {alt: '', decoding: 'async', draggable: false}),
      el('div', {className: 'words'}, el('h3', {}, ...phrases(q.ask)), el('p', {className: 'check'}, el('b', {textContent: t.how}), ...phrases(q.check)),
        el('p', {className: 'src'}, el('span', {textContent: '示例题'}), el('a', {textContent: '资料来源', href: q.source, target: '_blank', rel: 'noopener noreferrer', onfocus: () => { if (!card.classList.contains('now')) go(half(q.hold)) }}))))
    return card
  })
  const deck = el('ul', {className: `deck deck-${i}`, ariaLabel: `${t.name}的示例题`}, ...cards)
  pin.insertBefore(deck, $('.beats'))
  return {deck, cards}
})
const scenes = beats.map(b => { const h = el('h2'); h.innerHTML = b.head.split('<wbr>').map(x => `<span>${x}</span>`).join(''); return el('article', {}, el('time', {textContent: b.when}), h, el('p', {}, ...b.say.match(/[^。]+。/g).map(x => el('span', {}, ...phrases(x))))) })
$('.beats').append(...scenes)
const today = new Date().toLocaleDateString('sv'), left = Math.round((Date.parse('2026-12-31') - Date.parse(today)) / 864e5)
$('.due').append(...left > 0 ? ['征题还剩 ', el('b', {textContent: `${left} 天`}), '，12 月 31 日截止'] : left === 0 ? [el('b', {textContent: '今天截止征题'})] : ['征题已经截止，题目还可以继续提'])
$$('.days li').find(li => today <= li.dataset.until)?.classList.add('now')
// 放映条：六段，长短就是滚动的长短
const reel = $('.reel'), parts = [...tracks.map((t, i) => [t.name, t.open.at, i < 3 ? tracks[i + 1].open.at : climb.at, `t${i + 1}`]), ['赛制', climb.at, climb.at + (beats.length - .5) * BEAT, 'how'], ['写一道', climb.at + (beats.length - .5) * BEAT, total, 'write']]
const ticks = parts.map(([name, a, b, to]) => { const x = el('li', {}, el('button', {textContent: name, ariaLabel: name, onclick: () => go(places[to])}, el('i'))); x.style.setProperty('--len', Math.max(1.3, b - a)); return x })
$('ol', reel).append(...ticks)

/* ---------- 画布 ---------- */
let lost = 0, f = null                                                         // 画布丢了就重来一次，连着丢两次改用静态图
try { lost = +sessionStorage.getItem('shuimu:lost2') } catch {}
if (lost < 2) try { f = film(canvas, './assets/') } catch (e) { console.error(e) }
root.classList.toggle('flat', !f)
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); try { sessionStorage.setItem('shuimu:lost2', lost + 1); location.reload() } catch {} }, {once: true})
const order = [...tracks.flatMap(t => t.q.map(q => q.key)), 'peak'], asked = new Set()
const load = key => { if (!f || !key) return; if (!asked.has(key)) { asked.add(key); f.load(key).then(() => { fresh = true; wake() }, e => { console.error('scene', key, e) }) } return f.load(key) }
let W = 1, H = 1, tall = false, fresh = true, quality = 1, slow = 0
const u = (q, s) => .1 + .9 * clamp((s - q.from) / (q.to - q.from))
const inked = [0, 0, 0, 0], swell = [1, 1, 1, 1]                                 // 首屏四格：各自从刻线变成画面的进度；指到哪格哪格变宽
let over = -1, night = false

// 这一刻画布上放什么
function reelShot(x, s) {
  const cell = (k, w, q = tracks[k].q[0]) => ({key: q.key, u: u(q, s), w}), at = k => +(k === x.i), sum = swell[0] + swell[1] + swell[2] + swell[3]
  if (x.kind === 'hero' || (x.kind === 'chapter' && !x.i)) {
    const k = x.kind === 'hero' ? 0 : ramp(0, .95, x.t)
    return {panels: tracks.map((_, i) => cell(i, mix(swell[i] / sum, +!i, k))), etch: inked.map(v => 1 - v), gap: 1 - ramp(.8, 1, k)}
  }
  if (x.kind === 'chapter') {
    const go = ramp(.26, .92, x.t), b = .9 * ramp(0, .36, x.t) * (1 - ramp(.56, 1, x.t)), was = x.i - 1
    return {panels: tracks.map((t, i) => cell(i, mix(mix(+(i === was), at(i), go), .25, b), i === was ? t.q[3] : t.q[0])),
      etch: tracks.map((_, i) => i === was ? ramp(0, .32, x.t) : i === x.i ? 1 - ramp(.42, .9, x.t) : 1), side: [b, b, b, b], gap: clamp(b * 6)}
  }
  if (x.kind === 'fold') {
    const a = ramp(0, .42, x.t), t = clamp((x.t - .48) / .52)
    return {panels: tracks.map((c, i) => cell(i, mix(+(i === 3), .25, a), i === 3 ? c.q[3] : c.q[0])), etch: tracks.map((_, i) => i === 3 ? 0 : 1 - ramp(.12, .44, x.t)), gap: a, side: Array(4).fill(.5 * Math.sin(Math.PI * clamp(x.t / .48))),
      next: f.ready('peak') && peakCell(0), kind: 3, t: t * t * (3 - 2 * t), parts: 4}
  }
  if (x.kind === 'climb' || x.kind === 'end') { const k = x.kind === 'end' ? beats.length : x.t * beats.length; return {panels: [peakCell(k)], plain: ramp(6.7, 7.3, k)} }
  const {q} = tracks[x.i], j = x.j ?? 0, one = {panels: [cell(x.i, 1, q[j])]}
  if (x.kind === 'turn' && f.ready(q[j + 1].key)) Object.assign(one, {next: cell(x.i, 1, q[j + 1]), kind: x.i + 1, t: x.t, seed: x.i * 4 + j + 1, parts: tall ? 4 : 9})
  return one
}
const peakCell = k => ({key: 'peak', k, u: 0, w: 1, leaf: night ? [.0784, .0784, .0745] : [1, 1, 1], pen: night ? [.93, .91, .87] : [.122, .114, .102]})
function paint(x, s, time) {
  const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.6e6 / (W * H))) * quality, w = Math.round(W * ratio), h = Math.round(H * ratio), shot = reelShot(x, s)
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const l = f.draw({...shot, gap: (shot.gap ?? 0) * 3 * ratio, time, look: [px, py], unit: ratio})
  return l
}

/* ---------- 题卡的四种走法。o 是离正在看的位置差几张：正数还没到，负数看过了 ---------- */
let size = [], pad = 40
const walks = [
  null,                                                                        // 拼块自己排，见 tiles
  (o, w, h) => {                                                               // 顺流：贴着一股气流漂进来，边漂边转平
    const a = Math.abs(o)
    return tall ? [o * w * 1.16, a * a * 46, 0, `rotate(${(o * 5).toFixed(2)}deg)`] : [o > 0 ? o * (W - pad - w * .42) : o * (w + pad * 2.4), o > 0 ? -h * .10 * o - 70 * Math.sin(Math.PI * clamp(o)) : -H * .16 * a, 0, `rotate(${(o > 0 ? 8 * o : 7 * o).toFixed(2)}deg)`]
  },
  (o, w) => {                                                                  // 转台：绕着一根轴转过来，停下时正面朝前
    const a = clamp(o, -1.6, 1.6) * (tall ? 58 : 66), R = w * (tall ? 1.05 : 1.12), t = a * Math.PI / 180
    return [Math.sin(t) * R, 0, (Math.cos(t) - 1) * R, `rotateY(${a.toFixed(2)}deg)`]
  },
  (o, w, h) => {                                                               // 移焦：还没到的在镜头跟前，看过的退到后面，焦点只在一张上
    const a = Math.abs(o), k = o > 0 ? 1 + .30 * o : 1 - .30 * Math.min(1.6, a)
    return [o > 0 ? o * (tall ? w * 1.30 : W - pad - w * .30) : o * w * (tall ? .8 : .66), o > 0 ? -h * .06 * o : -h * .10 * a, 0, `scale(${k.toFixed(3)})`, Math.min(7, a * 7), 1 - (o > 0 ? .20 : .42) * Math.min(1, a)]
  }
]
function tiles(cards, r, moving) {                                              // 拼块：正在看的展开，其余只露一条插图；停下的一刻缝合上
  const [w, h] = size[0], thin = h * .36, gap = mix(4, 22, moving)
  let x = -r * (thin + gap)
  return cards.map((card, j) => { const k = ramp(0, 1, clamp(1 - Math.abs(j - r))), wide = mix(thin, w, k), at = x; x += wide + gap; return [at, wide, k] })
}
function lay(x) {
  tracks.forEach((_, i) => {
    const {deck, cards} = decks[i]
    const r = x.i === i && x.kind !== 'chapter' ? {open: null, deal: -1.5 * (1 - ramp(0, 1, x.t)), hold: x.j, turn: x.j + ramp(.30, 1, x.t)}[x.kind] : (x.kind === 'chapter' && x.i === i + 1) || (x.kind === 'fold' && i === 3) ? 3 + 1.7 * ramp(0, .44, x.t) : null
    if (deck.at === r) return
    deck.at = r
    deck.style.visibility = r === null ? 'hidden' : 'visible'
    if (r === null) return
    const [w, h] = size[i], enter = x.kind === 'deal' ? 1 - ramp(0, 1, x.t) : 0, out = r > 3 ? (r - 3) / 1.7 : 0, moving = Math.sin(Math.PI * clamp((r % 1 + 1) % 1)), row = i || tall ? null : tiles(cards, r, moving)
    cards.forEach((card, j) => {
      const o = j - r, a = Math.abs(o), now = a < .5
      if (card.classList.contains('now') !== now) card.classList.toggle('now', now)
      if (row) {
        const [at, wide, k] = row[j], shift = (1 - k) * (h - h * .36) / -2
        card.style.cssText = `transform:translate3d(${(at + enter * W * .5 - out * 60).toFixed(1)}px,0,0);clip-path:inset(0 ${(w - wide).toFixed(1)}px 0 0 round 20px);opacity:${(o < 0 ? clamp(1.35 - a) : 1) * (1 - out)};filter:brightness(${mix(.72, 1, k).toFixed(3)})`
        card.firstChild.style.transform = `translateX(${shift.toFixed(1)}px)`
        card.lastChild.style.opacity = ramp(.62, 1, k)
        return
      }
      const [dx, dy, dz, turn, blur = 0, light = 1] = (walks[i] ?? walks[1])(o, w, h), seen = i === 2 ? clamp((1.42 - a) * 4) : clamp((2 - a) * 2)
      card.style.cssText = `transform:translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,${dz.toFixed(1)}px) ${turn};opacity:${(seen * (1 - out) * (tall ? clamp(1.5 - a) : 1)).toFixed(3)};z-index:${i === 3 ? 20 + Math.round(o * 4) : 20 - Math.round(a * 4)};${seen ? '' : 'visibility:hidden;'}${blur > .05 || light < .995 ? `filter:blur(${blur.toFixed(2)}px) brightness(${light.toFixed(3)});` : ''}`
      card.firstChild.style.transform = card.lastChild.style.opacity = ''
    })
  })
}

/* ---------- 字。一行一行地上来，再一行一行地走 ---------- */
function say(node, inn, out) {
  const on = inn > 0 && out < 1, key = on ? `${inn.toFixed(3)},${out.toFixed(3)}` : ''
  if (node.key === key) return
  node.key = key
  node.style.visibility = on ? 'visible' : 'hidden'
  if (!on) return
  const kids = node.kids ??= [...$$('time', node), ...$$('h2 span', node), ...$$('p', node)], n = kids.length
  kids.forEach((x, i) => { const a = ramp(i / n * .5, i / n * .5 + .5, inn), b = ramp(i / n * .4, i / n * .4 + .6, out); x.style.cssText = `opacity:${(a * (1 - b)).toFixed(3)};transform:translateY(${((1 - a) * 34 - b * 26).toFixed(1)}px)` })
}
function dress(x, s, shot) {
  const lead = x.kind === 'hero' ? 0 : x.kind === 'chapter' && !x.i ? x.t : 1, k = x.kind === 'climb' ? x.t * beats.length : x.kind === 'end' ? beats.length : -1, day = ramp(6.62, 6.92, k), paper = night ? day * (1 - ramp(7.5, 7.8, k)) : day
  $('.lead').style.cssText = lead < .5 ? `opacity:${1 - ramp(0, .4, lead)};transform:translateY(${(-lead * 90).toFixed(1)}px)` : 'visibility:hidden'
  openings.forEach((n, i) => say(n, x.i === i ? x.kind === 'chapter' ? ramp(.58, 1, x.t) : +['open', 'deal'].includes(x.kind) : 0, x.i === i && x.kind === 'deal' ? ramp(0, .62, x.t) : 0))
  scenes.forEach((n, b) => say(n, b ? ramp(b - .2, b + .02, k) : x.kind === 'fold' ? ramp(.8, 1, x.t) : k >= 0 ? 1 : 0, b < beats.length - 1 ? ramp(b + .62, b + .8, k) : ramp(b + .42, b + .62, k)))
  // 四格的标题跟着格子走，走到讲赛制的时候收掉
  let at = 0
  const gone = x.kind === 'fold' ? ramp(.4, .62, x.t) : k >= 0 ? 1 : 0
  const told = x.kind === 'open' ? 1 : x.kind === 'chapter' ? ramp(.6, .9, x.t) : x.kind === 'deal' ? 1 - ramp(.4, .9, x.t) : 0
  slats.forEach((li, i) => { const w = shot.panels.length === 4 ? shot.panels[i].w : +(i === x.i); li.style.cssText = `transform:translateX(${(at * W).toFixed(1)}px);width:${(w * W).toFixed(1)}px;opacity:${(ramp(.13, .24, w) * (1 - gone)).toFixed(3)};${w < .13 || gone === 1 ? 'visibility:hidden;' : ''}${f ? '' : `--pic:url(./assets/l2-${tracks[i].q[0].key}.jpg)`}`; at += w; li.firstChild.firstChild.lastChild.style.opacity = i === x.i ? 1 - told : 1 })
  write.style.cssText = k > 7.6 ? `visibility:visible;opacity:${ramp(7.66, 7.92, k).toFixed(3)};transform:translateY(${((1 - ramp(7.66, 7.98, k)) * 30).toFixed(1)}px);pointer-events:${k > 7.85 ? 'auto' : 'none'}` : ''
  const card = ['hold', 'turn'].includes(x.kind)
  $('.scrim').style.cssText = `--over:${(1 - day).toFixed(3)};--side:${(k >= 0 || x.kind === 'fold' ? (1 - day) * (k >= 0 ? 1 : ramp(.8, 1, x.t)) : 0).toFixed(3)};--under:${(x.kind === 'hero' ? 1 : x.kind === 'chapter' ? mix(1, .8, x.t) : card ? .34 : x.kind === 'open' || x.kind === 'deal' ? .8 : .30 * (1 - day)).toFixed(3)}`
  if (tall && k >= 0) $('.scrim').style.setProperty('--under', (1.1 * (1 - day)).toFixed(3))
  body.classList.toggle('hall', x.kind === 'hero' || (x.kind === 'chapter' && !x.i && x.t < .2))
  body.classList.toggle('on-dark', paper < .5)                                  // 天亮以后字换成深色；夜间模式收尾是黑底，再换回来
  body.classList.toggle('paper', paper > .5)
  reel.classList.toggle('shown', s > line[1].at + .4)
  reel.style.setProperty('--shade', (1 - day).toFixed(3))
  ticks.forEach((n, i) => { const [, a, b] = parts[i], p = clamp((s - a) / (b - a)); if (n.p !== p) { n.style.setProperty('--p', (n.p = p).toFixed(4)); const on = s >= a && (s < b || i === ticks.length - 1); on ? n.firstChild.setAttribute('aria-current', 'true') : n.firstChild.removeAttribute('aria-current') } })
}

/* ---------- 走到哪里 ---------- */
let s = 0, bias = 0, was = 0, moved = -1e4, px = 0, py = 0, tx = 0, ty = 0, asleep = false, last = 0, tick = 0, blink = 0, playing = false, head = 0, calm = matchMedia('(prefers-reduced-motion:reduce)').matches
try { const kept = localStorage.getItem('shuimu:motion'); if (kept) calm = kept === 'off' } catch {}
const position = () => clamp((scrollY - stage.offsetTop) / H, 0, total), hovers = matchMedia('(hover:hover)').matches
export function go(to, then) {
  play(false)
  const top = stage.offsetTop + to * H
  if (!calm && Math.abs(to - s) < 1.7 && scrollY < stage.offsetTop + total * H) { scrollTo({top, behavior: 'smooth'}); if (then) setTimeout(then, 800); return }
  pin.classList.add('swap')                                                    // 隔得远就不一路滚过去，合一下眼直接到
  clearTimeout(blink)
  const x = state(to), mine = blink = setTimeout(async () => {
    scrollTo({top, behavior: 'instant'}); bias = 0; was = s = to; fresh = true; wake()
    await Promise.race([Promise.resolve(load(x.i === undefined ? x.kind === 'hero' ? '' : 'peak' : tracks[x.i].q[x.j ?? 0].key)).catch(() => {}), new Promise(r => setTimeout(r, 4000))])   // 画面备好了再睁眼，最多等四秒
    if (mine !== blink) return
    fresh = true; pin.classList.remove('swap'); wake()
    if (then) setTimeout(then, 80)
  }, calm ? 0 : 220)
}
const step = d => { const to = d > 0 ? stops.find(x => x > s + .12) : stops.findLast(x => x < s - .12); if (to !== undefined) go(to) }
document.addEventListener('click', e => {
  const to = e.target.closest?.('[data-go]')
  if (!to) return
  e.preventDefault()
  go(places[to.dataset.go], to.dataset.go === 'write' ? () => { if (hovers) ask.focus({preventScroll: true}) } : null)
})
addEventListener('keydown', e => {
  if (e.key !== 'Tab') play(false)
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || e.target.closest?.('input,textarea') || scrollY > stage.offsetTop + total * H) return
  e.preventDefault()
  step(e.key === 'ArrowRight' ? 1 : -1)
})
function play(on) {
  if (playing === on) return
  playing = on
  $('.play').setAttribute('aria-pressed', String(on))
  $('.play').title = on ? '暂停放映' : '自动放映'
  if (on) { head = position() > total - .5 ? 0 : position(); bias = 0; wake() }
}
$('.play').onclick = () => play(!playing)
for (const e of ['wheel', 'touchstart']) addEventListener(e, x => { if (!x.target.closest?.('.play')) play(false) }, {passive: true})
let grab = null
pin.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { tx = e.clientX / W * 2 - 1; ty = e.clientY / H * 2 - 1 } })
pin.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') grab = [e.clientX, e.clientY] })
addEventListener('pointerup', e => { if (grab) { const x = e.clientX - grab[0], y = e.clientY - grab[1]; grab = null; if (Math.abs(x) > 44 && Math.abs(x) > 1.6 * Math.abs(y)) step(x < 0 ? 1 : -1) } })
addEventListener('pointercancel', () => { grab = null })

/* ---------- 每一帧 ---------- */
function measure() {
  W = pin.clientWidth; H = pin.clientHeight; tall = W / H < .9
  size = decks.map(d => [d.cards[0].offsetWidth, d.cards[0].offsetHeight])
  pad = parseFloat(getComputedStyle(decks[1].cards[0]).left) || 0
  for (const d of decks) d.deck.at = undefined
  fresh = true
}
function feed(x) {                                                             // 首屏四幕先来，然后总比正在看的多备两幕；停着没事的时候把后面的也备好
  const n = x.kind === 'hero' ? 0 : x.i === undefined || x.kind === 'fold' ? 16 : x.i * 4 + (x.j ?? 0)
  for (const t of tracks) load(t.q[0].key)
  if (!tracks.every(t => f.ready(t.q[0].key))) return
  for (const key of order.slice(n, n + 3)) load(key)
  if (performance.now() - moved > 900 && [...asked].every(f.ready)) load(order.find(k => !asked.has(k)))
}
function frame(stamp) {
  const dt = Math.min(.1, (stamp - last) / 1000)
  last = stamp
  const past = scrollY - stage.offsetTop - total * H, on = past < H - 80         // past：舞台滚出去多少；只剩页头后面那一条就不画了
  body.classList.toggle('on-page', past > 12)                                   // 一离开舞台页头就要有底，写题框和放映条从它后面过
  if (!on || document.hidden) { if (!on) { body.classList.toggle('on-dark', night); body.classList.remove('paper', 'hall') } play(false); asleep = true; return }
  requestAnimationFrame(frame)
  if (playing) {
    const x = state(head)
    head += dt * x.len / x.sec
    if (head > total - .15) play(false)
    moved = stamp
    scrollTo({top: stage.offsetTop + head * H, behavior: 'instant'})
  }
  const pos = playing ? head : position(), idle = stamp - moved > 240
  bias -= Math.sign(bias) * Math.min(Math.abs(bias), Math.abs(pos - was) * .5)    // 停下时补上的那一点，接着滚的时候慢慢还回去，画面不倒退
  was = pos
  if (calm) bias = rest(pos) - pos
  else if (idle) bias = mix(bias, rest(pos + bias) - pos, 1 - Math.exp(-dt * 3.4))
  const want = clamp(pos + bias, 0, total), before = s
  s = calm || Math.abs(want - s) < .0004 ? want : mix(s, want, 1 - Math.exp(-dt * 7.5))
  const x = state(s), easy = 1 - Math.exp(-dt * 4)
  px = mix(px, calm ? 0 : hovers ? tx : Math.sin(stamp / 4300) * .6, easy); py = mix(py, calm ? 0 : hovers ? ty : Math.cos(stamp / 5200) * .4, easy)
  swell.forEach((v, i) => { swell[i] = mix(v, x.kind === 'hero' && over === i && !tall ? 1.5 : 1, calm ? 1 : 1 - Math.exp(-dt * 6)) })
  let inking = false
  if (f) { feed(x); inked.forEach((v, i) => { if (v < 1 && f.ready(tracks[i].q[0].key) && (!i || inked[i - 1] > .28)) { inked[i] = calm || x.kind !== 'hero' ? 1 : Math.min(1, v + dt / 1.7); inking = true } }) }
  const shot = f ? reelShot(x, s) : flat(x)
  dress(x, s, shot)
  lay(x)
  if (x.kind === 'chapter' || x.i !== undefined) for (const i of [x.i, x.i + 1]) for (const [j, c] of (decks[i]?.cards ?? []).entries()) if (!c.firstChild.src) c.firstChild.src = `./assets/l2-c-${tracks[i].q[j].key}.jpg`
  if (!f) return
  const busy = !idle || inking || fresh || Math.abs(s - before) > 1e-5 || Math.abs(tx - px) + Math.abs(ty - py) > .02
  if (!busy && (calm || tick++ % 2)) return                                     // 没人动的时候少画一半；关掉动态效果时一张就够
  fresh = false
  paint(x, s, calm ? 8 : stamp / 1000)
  if (busy && dt > .032) { if (++slow > 20 && quality > .5) { quality = Math.max(.5, quality * .82); slow = 0 } } else slow = Math.max(0, slow - 1)   // 跟不上就降一点清晰度
}
function flat(x) {                                                             // 画不了的浏览器：每一幕一张静态图
  const four = x.kind === 'hero', key = x.i !== undefined ? tracks[x.i].q[(x.j ?? 0) + +(x.kind === 'turn' && x.t > .5)].key : `peak-${Math.round(x.kind === 'end' ? 8 : x.kind === 'climb' ? x.t * 8 : 0)}`
  const pic = four ? 'none' : `url(./assets/l2-${key}.jpg)`
  if (still.pic !== pic) still.style.backgroundImage = still.pic = pic
  return {panels: four ? tracks.map(() => ({w: .25})) : [{w: 1}]}
}
function wake() { if (asleep) { asleep = false; last = performance.now(); requestAnimationFrame(frame) } }
addEventListener('scroll', () => { if (!playing) moved = performance.now(); wake() }, {passive: true})
document.addEventListener('visibilitychange', wake)
addEventListener('resize', () => { measure(); wake() })
const readTheme = () => { night = root.dataset.theme === 'dark'; fresh = true; wake() }
new MutationObserver(readTheme).observe(root, {attributeFilter: ['data-theme']})
const motion = $('#motion')
const setMotion = on => { calm = !on; root.classList.toggle('calm', calm); motion.setAttribute('aria-pressed', String(on)); motion.title = on ? '关闭动态效果' : '打开动态效果'; fresh = true; if (calm) play(false); wake() }
motion.onclick = () => { setMotion(calm); try { localStorage.setItem('shuimu:motion', calm ? 'off' : 'on') } catch {} }

/* ---------- 写一句 ---------- */
ask.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); write.requestSubmit() } }
write.onsubmit = e => { if (!ask.value.trim()) { e.preventDefault(); ask.focus({preventScroll: true}); notice('先写一句问题，再接着写。') } }
let saying
function notice(text) { const n = $('#notice'); n.textContent = text; n.hidden = false; clearTimeout(saying); saying = setTimeout(() => { n.hidden = true }, 3200) }

/* ---------- 开始 ---------- */
readTheme()
setMotion(!calm)
measure()
document.fonts.ready.then(measure)
if (places[location.hash.slice(1)] !== undefined) go(places[location.hash.slice(1)])
requestAnimationFrame(t => { last = t; was = s = position(); frame(t) })
