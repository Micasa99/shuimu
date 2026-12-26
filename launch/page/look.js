// 题卡、点赞、拿到眼前看。画廊、排行榜和扫码进来的那张用的是同一套。
// 赞是卡角上的一方小印：空着写“赞”，点一下盖上，再点一下收回。一台设备对一道题一个，登录了按人算（服务端说了算）。大家的题和拟题示例都能赞，送纪念品只看大家的题。
import { $, $$, api, art, closed, copy, el, go, icon, lastDay, moonFor, moving, phrases, say, site, store, token, track } from './kit.js'
import { gifts } from './gifts.js'

const HEART = 'M12 20.3C5.6 15.6 3 12.4 3 8.9A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.9c0 3.5-2.6 6.7-9 11.4z'
/** 真题用题号，拟题示例用单位编号 */
export const keyOf = x => x.n ?? x.no
/** 在问题广场里的那一页 */
export const hrefOf = x => `${site.base}questions/${x.n ? 'e' + x.n : x.no}`
export const own = x => !!x.no && (store.get('mine') || []).some(m => m.no === x.no)

/* ---------- 赞 ---------- */
// 记在内存里，也存一份在本机：无痕模式存不下，这一次打开还是对的
const liked = new Set(store.get('liked') || []), id = store.get('id') || token(), busy = new Set()
function set(x, on, likes, hit = false) {
  const key = keyOf(x); on ? liked.add(key) : liked.delete(key); store.set('liked', [...liked]); x.likes = likes
  dispatchEvent(new CustomEvent('challenge:like', { detail: { key, likes, on, hit } }))
}
/** 点一下：页面先变，再告诉服务器；没成就变回来，说为什么 */
async function press(x) {
  const key = keyOf(x), on = !liked.has(key), was = x.likes || 0
  if (busy.has(key)) return
  busy.add(key); store.set('id', id); set(x, on, Math.max(0, was + (on ? 1 : -1)), on)
  try { set(x, on, (await api('POST', 'like', { c: x.n ?? x.code, id, on })).likes); track('like', on ? 1 : 0, x.n ? 'unit' : 'card') } catch (e) { set(x, !on, was); say(e.message) }
  busy.delete(key)
}
const many = n => (n > 9999 ? (n / 1e4).toFixed(1) + ' 万' : String(n || ''))
function draw(b, hit) {
  const { x } = b, on = liked.has(keyOf(x)); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', b.disabled ? `你的题，${x.likes || 0} 个赞` : `${on ? '收回赞' : '点赞'}，现在 ${x.likes || 0} 个`)
  if (b.matches('.heart')) b.innerHTML = icon(HEART) + (on ? '赞过了' : '点个赞')
  else $('b', b).textContent = many(x.likes)
  if (hit) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit') }
}
addEventListener('challenge:like', ({ detail: d }) => { for (const b of $$('.stamp,.heart')) if (keyOf(b.x) === d.key) { b.x.likes = d.likes; draw(b, d.hit) } })
/** 赞数在别处变了（别人点的），把卡上的数都重写一遍 */
export const refresh = () => { for (const b of $$('.stamp,.heart')) draw(b) }
function button(x, className, ...kids) { const b = el('button', { type: 'button', className, disabled: own(x) }, ...kids); b.x = x; b.onclick = e => { e.stopPropagation(); press(x) }; draw(b); return b }
/** 写着“点个赞”的按键 */
export const heart = (x, className = 'primary') => button(x, className + ' heart')
/** 卡角上那一方印，旁边是赞数。自己的题只看得到数。seen：旁边另有点赞的大按键，这里只显示盖没盖上 */
export const stamp = (x, seen = false) => { const k = Number(keyOf(x)) || 0, b = make(x, k); if (seen) { b.classList.add('seen'); b.tabIndex = -1; b.ariaHidden = 'true' } return b }
const make = (x, k) => button(x, `stamp s${k % 3}`, el('b'), el('i', { ariaHidden: 'true', style: `--turn:${(k * 37 % 13) - 7}deg` }))

/* ---------- 卡面 ---------- */
/** 照逗号断句 */
export const clauses = title => title.match(/[^，、：；]*[，、：；]|[^，、：；]+/g) || [title]
// 题目多大：一句一行，放不下再折；行数多了字就小一号，不压着下面的赞。数是卡宽的百分之几
const sizeOf = title => { for (const [size, most] of [[8.2, 2], [7.4, 2], [6.8, 3], [6, 3], [5.3, 4]]) if (clauses(title).reduce((n, t) => n + Math.ceil(t.length / Math.floor(87 / size)), 0) <= most) return size; return 5 }
/** now：马上取图；不然等它到了眼前再取 */
export const face = ({ no, title, from, src }, now) => el('span', { className: 'q' }, el('span', { className: 'q-face' }, el('span', { className: 'q-art' }, el('img', { alt: '', draggable: false, decoding: 'async', ...(now ? { src } : {}) })),
  el('span', { className: 'q-cap' }, el('small', { textContent: no ? `第 ${no} 题` : '拟题示例' }), el('span', { textContent: from })), title ? el('b', { style: `--t:${sizeOf(title)}` }, ...phrases(title)) : el('b', { className: 'shut', textContent: '题面就在你收到的那张卡上' })))

/** 发给本系的人的一句话 */
export const invite = (x, url) => `${x.title}有人先替${x.from}拟了这一道。你真正想问的是什么？写一句就行，${lastDay}以前：${url}`
/** 拿到眼前看。came：扫了题卡上的码来的；among：能一张接一张往下翻的那一批，turned 告诉外面翻到哪张了 */
export function look(x, { came = false, among = [], turned } = {}) {
  const top = el('dialog', { className: 'pic look' }), quiet = (textContent, onclick) => el('button', { type: 'button', className: 'quiet', textContent, onclick })
  let told; const heard = ({ detail: d }) => { if (d.key === keyOf(x)) { x.likes = d.likes; told() } }; addEventListener('challenge:like', heard); top.addEventListener('close', () => removeEventListener('challenge:like', heard))   // 赞了以后，下面那句话跟着变
  const turn = d => { const i = among.indexOf(x); if (i < 0 || among.length < 2) return; x = among[(i + d + among.length) % among.length]; show(d); top.focus({ preventScroll: true }); turned?.(x) }
  const arrow = (d, ariaLabel, path) => el('button', { type: 'button', className: 'look-way', ariaLabel, innerHTML: icon(path), onclick: () => turn(d) })
  function show(d = 0) {
    const short = x.from.length > 8 ? '本单位' : x.from, mine = own(x), can = !!(x.n || x.code), next = () => !x.n && site.gifts && gifts.find(g => g.at > (x.likes || 0))
    const words = invite(x, `${site.home}${x.n}?s=g`)
    const pass = async () => { track('copy', 1, 'unit'); if (navigator.share) try { await navigator.share({ text: words }); return } catch (e) { if (e.name === 'AbortError') return } copy(words, '已复制，可以直接粘到群里。') }
    const poster = async e => { const b = e.currentTarget; b.disabled = true; try { await (await import('./card.js')).poster(x.n, x.from, x.title); track('poster', +x.n) } catch { say('海报没有生成，请再试一次。') } b.disabled = false }
    const line = () => (x.n ? `先替${short}拟的，没有经过院系审定。觉得不对，正好来改。` : mine ? `这是你的题${x.likes ? `，已经有 ${x.likes} 个赞` : ''}。` : came && !x.title ? '组委会看过以后，这里也会显示题面。赞现在就能点。' : next() && x.likes ? `再来 ${next().at - x.likes} 个赞，出题的人就能得到${next().name}。` : '想知道答案，就给它点个赞。')
    const mineToo = !closed() && (x.n ? el('button', { type: 'button', className: 'soft', textContent: '换成你真正想问的', onclick: () => { top.close(); go.write({ like: x.title, unit: x.from }) } }) : quiet('我也有一道', () => { top.close(); go.write({ like: x.title }) }))
    const card = el('div', { className: 'look-card' }, face({ ...x, src: x.big || x.src || moonFor(x.no) }, true), can && stamp(x, true))
    top.ariaLabel = x.title || `第 ${x.no} 题`
    top.replaceChildren(...[card, el('p', { className: 'look-line', textContent: line() }), el('div', { className: 'look-main' }, can && !mine && heart(x), x.n && mineToo),
      el('div', { className: 'look-do' }, x.n ? quiet('发到本系的群里', pass) : mineToo, x.n && quiet('生成海报', poster), can && (x.n || !came) && el('a', { className: 'quiet', href: hrefOf(x), target: '_blank', textContent: '看详情' }), quiet(came ? '看看征题' : '关上', () => top.close())),
      among.length > 1 && arrow(-1, '上一张', 'M15 5l-7 7 7 7'), among.length > 1 && arrow(1, '下一张', 'M9 5l7 7-7 7')].filter(Boolean))
    if (d && moving()) card.animate([{ transform: `translateX(${d * 60}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.7,.2,1)' })
    if (x.n) track('unit', +x.n)
    told = () => { $('.look-line', top).textContent = line() }
  }
  // 手机上左右划一下，换下一张
  let from = null; top.addEventListener('touchstart', e => { from = [e.touches[0].clientX, e.touches[0].clientY] }, { passive: true })
  top.addEventListener('touchend', e => { if (!from) return; const t = e.changedTouches[0], dx = t.clientX - from[0], dy = t.clientY - from[1]; from = null; if (Math.abs(dx) > 46 && Math.abs(dx) > 2 * Math.abs(dy)) turn(dx < 0 ? 1 : -1) })
  top.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); turn(d) } })
  top.addEventListener('close', () => top.remove()); top.addEventListener('click', e => { if (e.target === top) top.close() }); show(); document.body.append(top); top.tabIndex = -1; top.showModal(); top.focus({ preventScroll: true })
}
