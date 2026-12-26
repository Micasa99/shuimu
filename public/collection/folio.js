// 对开：左边是题目，右边一张大图版，跟着正在读的那一道走。
import {lens} from './lens.js'
const K = {idea: 1, open: 1, work: .45, done: 0}
export function folio(main, calm) {
  const side = main.querySelector('.folio'), canvas = side.querySelector('canvas'), flat = side.querySelector('img'), say = side.querySelector('.folio-say'), glass = calm ? null : lens(canvas, {held: side})
  let rows = [], on = null, pointed = false
  const art = x => x.querySelector('.q-plate img').dataset.art, depth = x => x.querySelector('.q-plate img').dataset.depth
  async function turn(x) {
    if (!x || x === on) return
    on?.classList.remove('on'); on = x; x.classList.add('on')
    say.replaceChildren(...['.q-line', '.q-next', '.q-facts', '.q-do'].flatMap(q => x.querySelector(q)?.cloneNode(true) ?? [])); say.classList.remove('in'); void say.offsetWidth; say.classList.add('in')
    flat.dataset.stage = x.dataset.stage; flat.src = art(x)
    // 没有景深图的题目就用图片
    const clear = !!glass && !!depth(x) && await glass.show({art: art(x), depth: depth(x), k: K[x.dataset.stage]})
    if (on !== x) return
    canvas.classList.toggle('on', clear)
    const n = rows.indexOf(x)
    if (clear) setTimeout(() => { if (on === x) for (const y of [rows[n+1], rows[n-1]]) if (y && depth(y)) glass.ahead(art(y), depth(y)) }, 260)
  }
  // 没有指着哪一道时，读到哪儿就是哪儿
  const reading = () => {
    const line = innerHeight*.4
    let best = rows[0]
    for (const x of rows) { if (x.getBoundingClientRect().top <= line) best = x; else break }
    if (!pointed) turn(best)
    const r = on?.getBoundingClientRect(); if (r) glass?.lean(Math.max(-1, Math.min(1, (r.top-line)/90))*.5)
  }
  const fill = () => { rows = [...main.querySelectorAll('.q')]; on = null; side.hidden = !rows.length; pointed = false; reading() }
  main.addEventListener('pointerover', e => { if (e.pointerType === 'touch') return; const x = e.target.closest('.q'); if (x) { pointed = true; turn(x) } })
  main.addEventListener('focusin', e => { const x = e.target.closest('.q'); if (x) { pointed = true; turn(x) } })
  addEventListener('scroll', () => { pointed = false; requestAnimationFrame(reading) }, {passive: true})
  for (const pic of [canvas, flat]) pic.addEventListener('click', () => { const a = on?.querySelector('h2 a'); if (a) { pic.style.viewTransitionName = 'plate'; location.href = a.href } })
  addEventListener('pageshow', () => { canvas.style.viewTransitionName = flat.style.viewTransitionName = '' })
  main.addEventListener('swapped', fill)
  fill()
}
