// 拍法 D：月相长卷。一条通栏的夜空从左往右刻过去，四轮月亮各在自己那一段的上方。手机上竖着走。
import { art, clamp, el } from './kit.js'
import { moving } from './stage.js'
import { scroll, toneOf } from './plate.js'

const PHASE = [.2, .5, .82, 1]
export default function (host, { acts, prizes, fine }) {
  const c = el('canvas', { ariaHidden: 'true' }), list = el('ol', { className: 'd-acts' }, ...acts.map(a => el('li', {}, el('h3', { textContent: a.name }), el('time', { textContent: a.when }), el('p', { textContent: a.say }), el('p', { className: 'you', textContent: a.you }))))
  const purse = el('div', { className: 'd-prize' }, el('p', { textContent: '奖金拟设' }), el('dl', {}, ...prizes.map(([name, n]) => el('div', {}, el('dt', { textContent: name }), el('dd', {}, String(n), el('small', { textContent: ' 元' }))))), el('p', { className: 'fine', textContent: fine }))
  host.replaceChildren(el('div', { className: 'd-run' }, el('div', { className: 'd-strip' }, c), list), purse)
  const moon = new Image(); moon.src = art + 'moon-tone.webp'
  let to = null, p = 0
  const hang = async () => {
    await moon.decode()
    const box = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1), w = c.width = Math.round(box.width * k), h = c.height = Math.round(box.height * k), g = c.getContext('2d')
    const down = h > w * 2, r = down ? w * .36 : h * .36, spots = [...list.children].map(li => { const b = li.getBoundingClientRect(); return down ? { x: w * .46, y: (b.top - box.top) * k + r * 1.15 } : { x: clamp((b.left - box.left) * k + r, r * 1.1, w - r * 1.1), y: h / 2 } })
    to = scroll(g, w, h, toneOf(moon, true), spots.map((s, i) => ({ ...s, r, rows: down ? 26 : 40, lit: PHASE[i], waxing: true })), Math.max(20, Math.round(h / k / (down ? 7 : 9))), down); to(p)
  }
  hang(); let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; p = 1; hang() } })
  new IntersectionObserver((list, me) => { if (!list.some(x => x.isIntersecting)) return; me.disconnect(); if (!moving()) { p = 1; return to?.(1) } const t0 = performance.now(), run = now => { p = clamp((now - t0) / 4200); to?.(p); if (p < 1) requestAnimationFrame(run) }; requestAnimationFrame(run) }, { threshold: .2 }).observe(c)
}
