// 点赞的榜。前十名各是一张纸条，从左往右挂在绳上，赞越多纸条越长；竖着写，像挂轴：图、题目、落款的院系，盖印的地方就是点赞的地方。
// 两种分开排：大家交来的题，和 125 个院系的拟题示例。大家的题挂出来三道以上，先看大家的。
import { $, $$, api, clamp, closed, el, go, icon } from './kit.js'
import { clauses, keyOf, look, refresh, stamp } from './look.js'
import { Rope } from './rope.js'

const host = $('.strips'), TOP = 10, narrow = matchMedia('(max-width:760px)'), NEXT = { next: true }
const SAY = { real: '大家交来的，按赞数排。赞是给出题的人的。', unit: '先替 125 个院系、单位各拟的一道，按赞数排。' }
let rope = null, kind = '', pools = { real: [], unit: [] }
const made = new Map(), likes = x => x.likes || 0

// 前三名宽一些，还没有赞的不分名次、一样宽。长短：放得下图和字，再加上按赞数长出来的一截，和第一名比
const wide = i => (narrow.matches ? [116, 102, 96, 92] : [156, 138, 124, 112].map(w => w * clamp(innerWidth / 1876, .82, 1.15)))[Math.min(i, 3)]
const size = (r, i, { x }) => { const w = wide(likes(x) ? i : 3), most = Math.max(10, ...r.cards.map(c => likes(c.x))); return [w, w * 3.56 + (narrow.matches ? 56 : 120) * likes(x) / most] }
const lay = { steady: true, size, u: () => 100, a: .26, b: .1, sag: .26, off: [.11, .15], lean: .009, light: .4, enter: 46, flow: r => { const left = Math.max(narrow.matches ? 20 : clamp(innerWidth * .05, 28, 96), (r.w - 1200) / 2); return narrow.matches ? [left, left, 12, 12] : [left, 40, 16, r.cards.length > 8 ? 40 : 96] } }

function strip(x) {
  // 一句一列，超过十七个字的对半折；最多三列，再长就省掉。字号照最长的一列定，正好放得下
  let lines = x.next ? [pools.real.length ? '下一张，' : '第一张，', '写你的。'] : clauses(x.title).flatMap(t => (t.length > 17 ? [t.slice(0, Math.ceil(t.length / 2)), t.slice(Math.ceil(t.length / 2))] : [t])); if (lines.length > 3) lines = [...lines.slice(0, 2), lines[2].slice(0, 15) + '…']
  const longest = Math.max(...lines.map((t, i) => t.length * 1.06 + (i ? 1.1 : 0))), style = `--t:${Math.min(lines.length > 2 ? 12.6 : 15.6, 206 / longest).toFixed(2)}`
  const open = el('button', { type: 'button', className: 'open' }, x.next ? null : el('img', { alt: '', draggable: false, decoding: 'async' }), el('span', { className: 'txt' }, el('b', { className: 'rank' }), el('span', { className: 'lines', style }, ...lines.map(t => el('span', { textContent: t.replaceAll('“', '「').replaceAll('”', '」') }))), x.next ? null : el('small', { textContent: x.from })), x.next ? el('span', { innerHTML: icon('M3 12h18m-7-7 7 7-7 7') }) : null)
  open.onclick = () => { x.next ? go.write() : look(x, { among: rope.cards.map(c => c.x).filter(x => !x.next) }) }
  return { card: el('div', { className: 'strip' + (x.next ? ' blank-slip' : '') }, el('i', { className: 'clip' }), open, x.next ? null : stamp(x)), cast: el('i', { className: 'strip-cast' }), x, src: x.src }
}
function draw() {
  const list = pools[kind].slice().sort((a, b) => likes(b) - likes(a)).slice(0, TOP); if (kind === 'real' && list.length < TOP && !closed()) list.push(NEXT)
  const items = list.map(x => { const key = x.next ? 'next' : keyOf(x); return made.get(key) ?? (made.set(key, strip(x)), made.get(key)) }), none = !list.some(x => likes(x))
  items.forEach(({ card, x }, i) => { const n = likes(x) ? i + 1 : ''; card.dataset.n = n && n < 4 ? n : ''; $('.rank', card).textContent = n; $('.open', card).ariaLabel = x.next ? '写下你的问题' : `${n ? `第 ${n} 名，${likes(x)} 个赞` : '还没有赞'}：${x.title}，${x.from}` })
  rope ? rope.arrange(items) : (rope = new Rope(host, items, lay))
  $('.board-say').textContent = kind === 'real' && !pools.real.length ? '还没有公开的题。写完整一道，就会挂在这里。' : none ? '还没有人点。第一个赞，等你来点。' : SAY[kind]
  for (const b of $$('.board-tabs button')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind))
}
/** 有了新的一批题，或者题的次序要重排 */
export function board(real, unit) { made.clear(); pools = { real, unit }; kind ||= real.length >= 3 ? 'real' : 'unit'; draw() }

for (const b of $$('.board-tabs button')) b.onclick = () => { if (kind !== b.dataset.kind) { kind = b.dataset.kind; rope.x = 0; draw() } }
host.addEventListener('focusin', e => { const i = rope.cards.findIndex(c => c.card.contains(e.target)), c = rope.cards[i]; if (c && e.target.matches(':focus-visible') && (c.at < 0 || c.at + c.cw > rope.w)) rope.to(i) })
narrow.addEventListener('change', () => { if (rope) draw() })
// 数字和印章当场变。手还在榜上时不要挪走正在点的按钮，也不要让别的题顶到手下。
let soon = 0
function reorder(delay) {
  clearTimeout(soon)
  soon = setTimeout(() => {
    if (!rope) return
    if (rope.over || rope.pressed || rope.held || rope.focused) return reorder(250)
    soon = 0; draw()
  }, delay)
}
addEventListener('challenge:like', () => reorder(1400))
// 别人点的赞：这一段看着的时候，每二十秒问一次
let seen = false; new IntersectionObserver(list => { seen = list[list.length - 1].isIntersecting }).observe($('.airing'))
setInterval(async () => {
  if (!seen || document.hidden || !rope) return
  const got = await api('GET', 'wall?likes').catch(() => null); if (!got) return
  for (const x of pools.real) x.likes = got.list[x.no] ?? 0; for (const x of pools.unit) x.likes = got.units[x.n] ?? 0
  refresh(); if (soon === 0) reorder(250)                                // 正看着、正拖着的时候只改数，不换位置
}, 2e4)
