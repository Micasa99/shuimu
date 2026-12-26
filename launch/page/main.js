// 入口：接上按钮、首屏那张小卡、底下的一条，和从信里点进来的私人链接。写题的面板空闲时先取好，点开就能打字。
import { $, $$, api, art, closed, daysLeft, el, go, lastDay, moonFor, say, site, store, touch, track, wechat } from './kit.js'
import { gifts, moments } from './gifts.js'
import { back, dress, SHOAL, toggle } from './me.js'
import { measure, moving, setMotion, wake } from './stage.js'

let writer = null
const load = () => import('./write.js').then(async m => { await m.dressed; return (writer = m) })          // 样式到了才算好，慢网下不会先闪一下白板
export function write(o) { if (closed()) return say(`征题在${lastDay}截止了。`); writer ? writer.write(o) : load().then(m => m.write(o)) }
go.write = write
// 赛制和画廊走近了才长出来，会把下面的往下推：先走着，长好了再对准一次；这中间人自己划过，就不再拉他
let hands = 0
for (const on of ['wheel', 'touchmove', 'keydown']) addEventListener(on, () => { hands = Date.now() }, { passive: true })
export function goTo(e) { const t = Date.now(), to = () => e.scrollIntoView({ behavior: moving() ? 'smooth' : 'auto' }); to(); Promise.all(['./film.js', './wall.js'].map(f => import(f).then(m => m.ready))).then(() => { if (hands < t && Date.now() - t < 2e4) to() }) }
const withWriter = f => (writer ? f(writer) : load().then(f))
;(window.requestIdleCallback || (f => setTimeout(f, 1200)))(() => load().catch(() => {}), { timeout: 2500 })

$('.due b').textContent = closed() ? '' : daysLeft || '今'
$('.due .left').textContent = closed() ? '征题已经截止' : daysLeft ? '天后截止' : '天截止'
$('.due .when').textContent = `${lastDay}，以正式通知为准`
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-write],[data-mine],[data-find],[data-me],[data-meet]')
  if (!b) return
  e.preventDefault()
  if ('me' in b.dataset) return toggle(b)
  if ('meet' in b.dataset) { meet.showModal ? meet.showModal() : meet.setAttribute('open', ''); meet.focus({ preventScroll: true }); return track('meet', 1, b.closest('header') ? 'top' : b.closest('.hero') ? 'hero' : b.closest('#notice') ? 'later' : b.closest('#faq') ? 'faq' : 'done') }
  if ('write' in b.dataset) { const x = !b.dataset.like && !b.dataset.title && half(); x ? withWriter(m => m.mine(x.key)) : write({ like: b.dataset.like, title: b.dataset.title }) }
  else withWriter(m => ('mine' in b.dataset ? m.list() : m.find()))
})
// 扫了别人题卡上的码进来：先把那张卡拿到眼前，点个赞；记下是谁带来的
const card = site.card && !(store.get('mine') || []).some(x => x.no === site.card.no) ? { ...site.card, src: site.card.src && site.base + site.card.src } : null
const see = () => import('./look.js').then(m => m.look(card, { came: true }))
if (card) { store.set('via', card.code); see() }
// 留了名字还没写完的那一道：几处“写下你的问题”都改成接着写，不再给一张白卡
const half = () => !closed() && (store.get('mine') || []).findLast?.(x => x.lacking?.length)
// 首屏那张小卡：有没交的草稿先说草稿，扫着题卡来的先看到那道题，交过的说交过的，都没有就放本院系的拟题
const peek = $('.peek')
function hint() {
  const d = store.get('draft'), mine = store.get('mine') || [], u = site.unit
  $$('[data-mine]:not(.peek)').forEach(b => { b.hidden = !mine.length })
  const on = half(); $$('button.primary[data-write]').forEach(b => { b.textContent = on ? `接着写第 ${on.no} 题` : '写下你的问题' })
  const set = (small, text, pic, to) => { peek.hidden = false; peek.replaceChildren(el('img', { src: pic, alt: '' }), el('span', {}, el('small', { textContent: small }), el('b', { textContent: text }))); delete peek.dataset.write; delete peek.dataset.mine; peek.onclick = null; if (typeof to === 'function') peek.onclick = to; else peek.dataset[to] = '' }
  const news = mine.find(x => x.news); for (const b of $$('.mast .mine,.yours,.mast [data-me].in')) { b.classList.toggle('news', !!news); news ? b.setAttribute('aria-label', `${b.dataset.me == null ? '你的题' : b.textContent}，有新回复`) : b.removeAttribute('aria-label') }
  peek.classList.toggle('fresh', !!news)
  if (news) set(news.news === 'stuck' ? `第 ${news.no} 题还没公开，点开看看` : `第 ${news.no} 题有新回复`, news.title, news.art ? site.base + news.art : moonFor(news.no), () => withWriter(m => m.mine(news.key)))
  else if (d?.form?.title && !closed()) set('还没交，接着写', d.form.title, art + 'moon-3.webp', 'write')
  else if (card) set(`你扫的题卡，来自${card.from}`, card.title || `第 ${card.no} 题`, card.src || moonFor(card.no), see)
  else if (mine.length) set(mine.length > 1 ? `你有 ${mine.length} 道题` : mine[0].lacking?.length ? `第 ${mine[0].no} 题还没写完，接着写` : mine[0].likes ? `第 ${mine[0].no} 题，${mine[0].likes} 个赞` : `第 ${mine[0].no} 题，已收到`, mine.at(-1).title, mine.at(-1).art ? site.base + mine.at(-1).art : moonFor(mine.at(-1).no), 'mine')
  else if (u) set(`先替${u[1]}拟了一道`, u[2], `${art}w-${u[0]}.webp`, () => { goTo($('#cards')); import('./wall.js').then(m => m.showUnit(u[0])) })
  else peek.hidden = true
  measure()
}
hint(); addEventListener('challenge:mine', () => { hint(); wake() }); addEventListener('challenge:closed', wake); addEventListener('pageshow', e => { if (e.persisted) hint() })

// 这台设备上交过题的，打开时问一句有没有新回复
if (store.get('mine')?.length) api('POST', 'said', { keys: store.get('mine').map(x => x.key) }).then(({ news, stuck }) => { store.set('mine', (store.get('mine') || []).map(x => ({ ...x, news: stuck.includes(x.no) ? 'stuck' : news.includes(x.no) }))); hint() }, () => {})

if (closed()) for (const b of $$('[data-write]:not(.peek)')) b.hidden = true
for (const x of $$('[data-no-show]')) x.hidden = !!site.show
for (const x of $$('[data-show]')) x.hidden = !site.show
for (const x of $$('[data-shoal]')) { x.hidden = !SHOAL; if (SHOAL && x.tagName === 'A') { x.href = SHOAL; x.onclick = () => track('shoal', 1, x.className) } }
if (closed() && SHOAL) $('.hero .primary').after(el('a', { className: 'primary', href: SHOAL, textContent: '看大家公开的题', onclick: () => track('shoal', 1, 'hero') }))
if (site.pause) { const p = $('.halt'); p.textContent = site.pause; p.hidden = false }
if (site.group) for (const f of [$('#join'), $('#meet [data-group]')]) { f.hidden = false; $('img', f).src = site.base + 'group' }
for (const x of $$('[data-wx]')) x.hidden = !site.wx
if (site.wx) { $('#meet').classList.add('three'); $('#meet [data-wx] img').src = site.base + 'contact' }
// 码指向云盘文件夹的（群满了、过期了，主办方在里面换图，外面的码不变）：打开以后还要再长按一次，先说清楚；手机上直接点过去，不用扫自己的屏幕
if (site.group && site.groupLink) for (const f of $$('#join figcaption,#meet [data-group] figcaption')) f.append(el('small', {}, ...(touch ? [el('a', { href: site.groupLink, textContent: '点这里打开' }), '，再长按图里的码进群'] : ['扫开后点里面的图，再长按码进群'])))
// 进群、关注公众号：页眉、首屏、交完题都点得开。不在微信里的手机扫不了自己，告诉他先存图
const meet = $('#meet')
$('.meet-how span').textContent = wechat ? '长按就能识别。' : touch ? '长按存下图片，打开微信扫一扫，从相册里选。' : '用微信扫一扫。'
meet.addEventListener('click', e => { if (e.target === meet || e.target.closest('.meet-x')) meet.close ? meet.close() : meet.removeAttribute('open') })
for (const x of $$('[data-day]')) x.textContent = lastDay
for (const x of $$('[data-close]')) x.textContent = new Date(site.close - 1 + 288e5).toISOString().slice(0, 10).replaceAll('-', '.')
for (const x of $$('[data-contact]')) site.contact ? x.append(site.contact) : x.remove()
if (!site.mail && !site.sso) for (const b of $$('[data-find]')) b.remove()
for (const x of $$('[data-art]')) x.hidden = !site.art
for (const x of $$('[data-ai]')) x.hidden = !site.ai
for (const x of $$('[data-helper]')) x.hidden = !site.helper || !site.show
if (site.gifts && gifts.length) {
  const how = $('.how'); how.append(...['写完整一道，请大家来点赞。', `你的题攒到\u00a0${gifts.map(g => g.at).join('、')}\u00a0个赞，`, '绳上的东西一样一样归你。'].map(t => el('span', { textContent: t }))); how.hidden = false
  $('.airing-fine').append('纪念品数量有限，图是设计稿。')
}
const motion = $('#motion'), tell = () => { motion.textContent = moving() ? '关掉动态效果' : '打开动态效果' }
motion.onclick = () => { setMotion(!moving()); tell() }; tell()

// 空白题卡：电脑上直接在卡上写第一句，手机上点一下就打开面板
const ask = $('#ask'), last = $('.last'), phone = matchMedia('(max-width:760px)')
const role = () => { ask.readOnly = phone.matches; ask.inputMode = phone.matches ? 'none' : 'text' }
role(); phone.addEventListener('change', role)
ask.addEventListener('click', () => { if (phone.matches) { ask.blur(); write() } })
ask.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); last.requestSubmit() } })
last.addEventListener('submit', e => { e.preventDefault(); write({ title: ask.value.trim() }); ask.value = '' })
for (const x of $$('.by-word input')) x.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) withWriter(m => m.word(f)) })

// 一次回报可能带着先后两条（先说没到、再说到了），要都看：只看头一条，这一段就再也不出来
const near = (sel, margin, f) => new IntersectionObserver((list, me) => { if (list.some(x => x.isIntersecting)) { me.disconnect(); f() } }, { rootMargin: margin }).observe($(sel))
near('#wall', '900px', () => import('./wall.js')); near('#path', '1200px', () => import('./film.js'))
$$('.mast a[href^="#"],footer a[href^="#"]').forEach(a => { a.addEventListener('click', e => { e.preventDefault(); goTo($(a.hash)) }) })
// 信里的链接写在 # 后面，不会进任何一层服务器的日志；读完就从地址栏抹掉，免得把页面转发出去时带上
function key() {
  const h = new URLSearchParams(location.hash.slice(1)), k = h.get('k'), m = h.get('m')
  if (h.has('in')) { history.replaceState(null, '', location.pathname + location.search); return back(h.get('in')) }
  if (k) { history.replaceState(null, '', location.pathname + location.search); withWriter(w => w.mine(k, m)) } else if (h.has('write')) { history.replaceState(null, '', location.pathname + location.search); write({ like: h.get('like') || undefined, unit: h.get('unit') || undefined }) }
  else if (/^#(path|wall|board|cards|faq)$/.test(location.hash)) goTo($(location.hash))      // 单独转发某一段的链接，例如 #board 直接落在榜上
}
// 右上角的登录在 me.js。到了学校的登录页又退回来：有的浏览器把原来那一页留着，什么也不用做；有的重新打开，就回到刚才写的地方
dress(); if (!location.hash) back(); addEventListener('pageshow', e => { if (e.persisted) $('#notice').hidden = true })
key(); addEventListener('hashchange', key)
track('view', innerWidth, navigator.connection?.effectiveType)
import './trace.js'                                                            // 从哪来、看到哪、待多久
