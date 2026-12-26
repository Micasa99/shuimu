// 手机上的动作，样子在 phone.css。只有两件事：
// 1 从头到尾是同一张卡：写的时候铺满一屏宽，留名字时折成一条，交完从那一条展开。量前后两次的位置、只动 transform，老手机也带得动。
// 2 交完那一下，整屏从下往上刻成墨色，用的是首屏月亮外面的那种线；卡在这片墨色上刻。刻完墨退回去，露出早上那面墙，和首页最底下晾题卡的是同一面。
import { $, $$, art, clamp, el, moonFor, site, store } from './kit.js'
import { moving } from './stage.js'

const w = $('#w'), phone = matchMedia('(max-width:760px)'), less = matchMedia('(prefers-reduced-motion:reduce)')
const main = $('.w-main', w), holder = $('.w-card', w), sheet = $('.w-body', w), face = $('.q-face', w), title = $('.q h3', w), plate = $('.q-art', w), ask = $('#f-title', w)
const INK = '#161412', CUT = 'cubic-bezier(.22,.8,.24,1)', calm = () => !moving() || less.matches
const noise = n => { const x = Math.sin(n * 91.7) * 43758.5453; return x - Math.floor(x) }

/* ---------- 墨色 ---------- */
const ink = document.createElement('canvas'), g = ink.getContext('2d'); ink.className = 'ink'; ink.setAttribute('aria-hidden', 'true'); w.prepend(ink)
const bar = $('meta[name=theme-color]') || document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'theme-color' }))
let run = 0
/** 刻满一屏用 ms 毫秒；0 就是直接画好。每一帧只补正在走的那十几根线 */
function flood(ms) {
  const me = ++run, W = w.clientWidth, H = w.classList.contains('typing') ? Math.max(screen.height, innerHeight) : Math.max(innerHeight, w.clientHeight), k = Math.min(2, devicePixelRatio || 1)
  ink.width = W * k; ink.height = H * k; ink.style.cssText = `width:${W}px;height:${H}px`; const night = document.documentElement.dataset.theme === 'dark'; g.setTransform(k, 0, 0, k, 0, 0); g.fillStyle = INK
  const pitch = 9, n = Math.ceil(H / pitch) + 1, lanes = 30, done = new Uint8Array(n), line = (i, u) => {
    const y0 = H - (i + .5) * pitch, end = W + 40 - (W + 120) * u, thick = pitch * (.3 + .16 * u), y = x => y0 + Math.sin(x / W * 5 + i * .16) * 1.3
    const cut = more => { g.beginPath(); g.moveTo(end, y(end)); for (let x = end; x <= W + 30; x += 30) g.lineTo(x, y(x) - (thick + more) * clamp((x - end) / 90)); for (let x = W + 30; x >= end; x -= 30) g.lineTo(x, y(x) + (thick + more) * clamp((x - end) / 90)); g.fill() }
    if (night) { g.fillStyle = '#d9d4c9'; cut(.55); g.fillStyle = INK }       // 夜里底色本来就黑，靠两条线之间漏出来的亮缝看见它在走
    cut(0)
  }
  // 刻完再洇开一层，线退到隐约看得见，卡才是主角
  const soak = a => { g.globalAlpha = a; g.fillRect(0, 0, W, H); g.globalAlpha = 1 }
  w.classList.add('inked'); bar.content = INK
  if (!ms) { for (let i = 0; i < n; i++) line(i, 1); return soak(.9) }
  const t0 = performance.now(), step = now => {
    if (me !== run) return
    const t = clamp((now - t0) / ms), at = (1 - (1 - t) ** 1.7) * (n + lanes * 1.6)
    for (let i = 0; i < n; i++) { if (done[i]) continue; const u = clamp((at - i - noise(i) * lanes * .6) / lanes); if (u > 0) line(i, u); if (u === 1) done[i] = 1 }
    if (t < 1) return requestAnimationFrame(step)
    let left = 16; const dry = () => { if (me !== run) return; soak(.134); if (--left) requestAnimationFrame(dry) }; dry()
  }
  requestAnimationFrame(step)
}
function dry() { run++; w.classList.remove('inked', 'day'); bar.content = '' }
function day() { run++; w.classList.remove('inked'); w.classList.add('day'); bar.content = '#efe9df' }
// 墨退回去：从上往下，一线一线擦开
function ebb(ms) {
  if (!w.classList.contains('inked')) return day()
  const me = ++run, W = ink.clientWidth, H = ink.clientHeight, pitch = 9, n = Math.ceil(H / pitch) + 1, lanes = 34, t0 = performance.now(); w.classList.add('day')
  const step = now => {
    if (me !== run) return
    const t = clamp((now - t0) / ms), at = (t * t * (3 - 2 * t)) * (n + lanes * 1.6); g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 1
    for (let i = 0; i < n; i++) { const u = clamp((at - i - noise(i + 7) * lanes * .6) / lanes); if (!u) continue; const y = (i + .5) * pitch, end = (W + 120) * u - 20, h = pitch * (.36 + .2 * u); g.beginPath(); g.moveTo(-10, y - h); g.lineTo(end - 90, y - h); g.lineTo(end, y); g.lineTo(end - 90, y + h); g.lineTo(-10, y + h); g.fill() }
    g.globalCompositeOperation = 'source-over'
    t < 1 ? requestAnimationFrame(step) : day()
  }
  requestAnimationFrame(step)
}

/* ---------- 同一张卡：折起来、铺开、展开 ---------- */
// 动之前先记下各样东西在哪里。点按键、按回车、点首页那张小卡和清单里的一条，都会换一屏
let first = null, scrolled = 0
const box = e => { const r = e?.getBoundingClientRect(); return r?.width ? r : null }
const snap = e => { const strip = e?.target.closest?.('.row,.peek'); if (w.dataset.view === 'card') scrolled = main.scrollTop; first = { step: w.dataset.step, face: box(strip || face), plate: box(plate), text: box(w.dataset.step === 'ask' ? ask : title), size: parseFloat(getComputedStyle(w.dataset.step === 'ask' ? ask : title).fontSize), body: box(sheet) } }
document.addEventListener('click', snap, true); document.addEventListener('keydown', e => { if (e.key === 'Enter') snap(e) }, true)
const move = (el, frames, ms, more) => el.animate(frames, { duration: ms, easing: CUT, fill: 'backwards', ...more })
const from = (a, b, k = 1) => `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${k})`
// 写 ⇄ 折起来：纸、图版、那句话各自从原来的地方过去
function fold() {
  plate.style.transition = 'none'; requestAnimationFrame(() => { plate.style.transition = '' })   // 图版的高矮这里自己动，不要再过渡一遍
  const to = w.dataset.step === 'ask' ? ask : title, a = first, b = { face: box(face), text: box(to), plate: box(plate) }
  if (!a?.face || !b.face) return
  move(face, [{ transform: `translate(${a.face.left - b.face.left}px,${a.face.top - b.face.top}px) scale(${a.face.width / b.face.width},${a.face.height / b.face.height})`, transformOrigin: '0 0', boxShadow: '0 0 0 #0000' }, { boxShadow: '0 0 0 #0000', offset: .7 }, { transform: 'none', transformOrigin: '0 0' }], 420, { pseudoElement: '::before' })
  if (a.text && b.text) move(to, [{ transform: from(a.text, b.text, a.size / parseFloat(getComputedStyle(to).fontSize)), transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], 420)
  if (a.plate?.height > 8 && b.plate?.height > 8) move(plate, [{ transform: from(a.plate, b.plate, a.plate.width / b.plate.width), transformOrigin: '0 0', opacity: .4 }, { transform: 'none', transformOrigin: '0 0', opacity: 1 }], 420)
  else if (b.plate) move(plate, [{ opacity: 0 }, { opacity: 1 }], 420)
  for (const e of [$('.q-cap', w), $('.q-way', w)]) move(e, [{ opacity: 0 }, { opacity: 1 }], 240, { delay: 260 })                 // 纸到位了再露出来
  if (to === title) move(face, [{ opacity: 0 }, { opacity: 1 }], 200, { delay: 300, pseudoElement: '::after' })
}
// 从那一条（或者首页的小卡、清单里的一条）展开成整张：先露出写着题目的那一段，图版往上铺开
function unfold(live, ms) {
  const a = first?.face, b = box(live)
  if (!a || !b) return move(live, [{ transform: 'translateY(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], ms)
  const mid = b.top + b.height * .735, half = Math.min(.12, a.height / b.height / 2), band = `inset(${(73.5 - half * 100).toFixed(1)}% 0 ${(26.5 - half * 100).toFixed(1)}% 0 round 4px)`, dx = a.left + a.width / 2 - b.left - b.width / 2, dy = a.top + a.height / 2 - mid
  move(live, [{ transform: `translate(${dx}px,${dy}px)`, clipPath: band }, { transform: `translate(${dx * .3}px,${dy * .42 - 8}px) scale(1.03)`, clipPath: band, offset: .34 }, { transform: 'none', clipPath: 'inset(0 0 0 0 round 2px)' }], ms)
}

/* ---------- 换一屏时 ---------- */
let was = { view: '', step: '' }, shownLive = null, going = 0
function size() { const n = ask.value.length; ask.style.fontSize = phone.matches ? (n > 54 ? 18 : n > 32 ? 20.5 : 24) + 'px' : '' }
const refit = () => { size(); ask.style.height = 'auto'; ask.style.height = ask.scrollHeight + 2 + 'px' }
w.addEventListener('input', e => { if (e.target === ask) size() }, true)
// 台子的高度不跟键盘走，不然在下面打字时整页会跳
const tall = () => { if (!w.classList.contains('typing')) w.style.setProperty('--stage', (window.visualViewport?.height || innerHeight) + 'px') }
window.visualViewport?.addEventListener('resize', () => { tall(); if (w.classList.contains('inked') && !w.classList.contains('typing') && ink.clientHeight < innerHeight) flood(0) })
function stage() {
  // 标题和提示搬到卡的上下，留在墨色里；下面白纸上只有要补的东西
  const head = $('.w-page>.p-head', w), live = $('.live', w)
  if (head) { $('.w-card>.p-head', w)?.remove(); holder.prepend(head) }
  // 补完一段回来：还是那张卡，还停在刚才的地方。改了问题或名字，回到台上看新的一张
  const sent = w.dataset.fresh === '1' && live !== shownLive                   // 刚写完整，要当场刻
  if (!sent && (live === shownLive || was.editing)) {
    if (was.view !== 'card') { w.dataset.card === 'cut' ? flood(0) : day(); if (was.told) main.scrollTop = scrolled; else if (live && !calm()) unfold(live, 760) }
    shownLive = live; return
  }
  shownLive = live; tall()
  clearTimeout(going); w.classList.remove('going', 'above', 'plain')
  if (calm() || !live || !sent) { day(); if (calm() || !live) return }          // 墨色只留给刚写完整的那一次
  if (sent && first?.body) sheet.style.top = first.body.top + 'px'             // 填好的那一页留在原地，等墨线盖过去
  w.classList.add(sent ? 'going' : was.view ? 'plain' : 'above'); going = setTimeout(() => w.classList.remove('going', 'above', 'plain'), sent ? 900 : 560)
  if (sent) flood(820); unfold(live, sent ? 1050 : 760)
  const late = sent ? 1900 : 560                                               // 白纸等卡落定、看得出在刻了再来
  move($('.w-card h2', w), [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 700, { delay: sent ? 640 : 300 })
  move($('.w-page', w), [{ transform: 'translateY(100vh)' }, { transform: 'none' }], 640, { delay: late })
}
function change() {
  const now = { view: w.dataset.view, step: w.dataset.step, told: w.hasAttribute('data-told'), editing: w.classList.contains('editing') }
  if (!w.open) { was = { view: '', step: '' }; shownLive = null; first = null; return dry() }
  if (phone.matches && (now.view !== was.view || now.step !== was.step || now.view === 'card')) {
    if (now.view === 'card') stage()
    else { dry(); if (now.view !== 'write' || !w.classList.contains('editing')) shownLive = null; if (now.step === 'ask') refit(); if (was.view === 'write' && now.view === 'write' && (was.step === 'ask') !== (now.step === 'ask') && !calm()) fold() }
    // 清单里每一条也是折起来的卡，带上自己的小图
    if (now.view === 'list') { const all = store.get('mine') || []; $$('.row', w).forEach((r, i) => $('img', r) || r.prepend(el('img', { alt: '', src: all[i]?.art ? site.base + all[i].art : moonFor(all[i]?.no ?? 13) }))) }
    if (now.step === 'who' && !now.editing) { new Image().src = new URL('./a/moon-tone.webp', import.meta.url).href; title.setAttribute('role', 'button'); title.tabIndex = 0 } else { title.removeAttribute('role'); title.removeAttribute('tabindex') }
    over(); requestAnimationFrame(over)
  }
  was = now
}
new MutationObserver(change).observe(w, { attributes: true, attributeFilter: ['data-view', 'data-step', 'open'] })
new MutationObserver(() => { if (phone.matches && w.dataset.view === 'card' && w.dataset.card === 'done') calm() ? day() : ebb(1150) }).observe(w, { attributes: true, attributeFilter: ['data-card'] })
new MutationObserver(() => { if (phone.matches && w.open && w.dataset.view === 'card') stage() }).observe($('.w-page', w), { childList: true })
// 整条都点得到；读屏的人听到的是上面那句话，它自己就是按钮
face.addEventListener('click', e => { if (phone.matches && w.dataset.step === 'who' && !w.classList.contains('editing') && e.target !== title) title.click() })
title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); title.click() } })
phone.addEventListener('change', () => { if (phone.matches) { was = { view: '', step: '' }; shownLive = $('.live', w); return change() } size(); dry(); const h = $('.w-card>.p-head', w); if (h) $('.w-page', w).prepend(h) })

/* ---------- 下面那张白纸：就是滚动，手指一推就上来 ---------- */
const edge = () => holder.offsetHeight - 52
function over() { w.classList.toggle('over', main.scrollTop > (w.dataset.view === 'card' ? edge() : 6)) }
main.addEventListener('scroll', over, { passive: true })
w.addEventListener('click', e => { const top = Math.min(edge(), $('.p-parts', w)?.offsetHeight + 40); if (phone.matches && w.dataset.view === 'card' && e.target.closest('.p-parts h4') && main.scrollTop < top - 20) main.scrollTo({ top, behavior: calm() ? 'auto' : 'smooth' }) })
/* ---------- 键盘上面那一排：正在写的那一栏的起手句 ---------- */
// 原来那一排不挪走，只藏起来、位子留着：手指正要点别的，底下一动就点空了
let held = null
const letGo = () => { held?.row.remove(); held?.from.classList.remove('lent'); held = null }, match = () => held?.pairs.forEach(([a, b]) => { b.hidden = a.hidden })
w.addEventListener('focusin', e => {
  const from = phone.matches && e.target.matches('.told textarea') && $('.starts', e.target.parentNode)
  if (from === held?.from) return
  if (!from) return void setTimeout(() => { if (held && document.activeElement !== held.box) letGo() }, 160)
  letGo(); const pairs = [...from.children].map(a => [a, el('button', { type: 'button', className: a.className, textContent: a.textContent, onmousedown: e => e.preventDefault(), onclick: () => { a.click(); match() } })])
  held = { from, pairs, box: e.target, row: el('p', { className: 'starts' }, ...pairs.map(x => x[1])) }; from.classList.add('lent'); match(); $('.w-acts', w).prepend(held.row)
})
w.addEventListener('focusout', e => { if (e.target === held?.box) setTimeout(() => { if (document.activeElement !== held?.box) letGo() }, 160) })
w.addEventListener('input', () => match())
tall()
if (w.open) change()                                                           // 面板先开了、这份脚本后到
