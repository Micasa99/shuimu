// 问题广场。/questions 是清单，只有大家交来的题；/questions/12 是其中一道。/questions/e007 是拟题示例，从首页的画廊和榜上点开，不在广场里。都是这一份脚本。
// 真题从服务器取，只有同意公开展示、已经放出去的才有正文；拟题示例的正文在 ideas.js，标题对不上的（换过题、详情还没跟上）不放旧的。
import { $, $$, api, art, closed, copy, el, from, go, icon, lastDay, moonFor, phrases as cut, say, site, skips, store, track } from './kit.js'
import { gifts } from './gifts.js'
import { ideas } from './ideas.js'
import { clauses, face, heart, invite, keyOf, own, stamp } from './look.js'
import { figures } from './pics.js'
import { units } from './questions.js'
import { Rope, wake } from './rope.js'

let calm = matchMedia('(prefers-reduced-motion:reduce)').matches; try { const kept = localStorage.getItem('challenge:motion'); if (kept) calm = kept === 'off' } catch {}
document.documentElement.classList.toggle('calm', calm)
const main = $('#main'), base = `${site.base}questions`, query = new URLSearchParams(location.search), p = (className, ...kids) => el('p', { className }, ...kids), a = (href, className, ...kids) => el('a', { href, className }, ...kids)
if (closed()) $('[data-write]').remove()

/* ---------- 两种题摆成一个样子 ---------- */
const FIELD = { ma: '数学', cs: '计算机', ph: '物理与天文', ch: '化学与材料', li: '生命与健康', ea: '地球与环境', en: '工程与能源', so: '人文与社会' }
const NEED = { P: '普通电脑', C: 'CPU 集群', G: 'GPU', I: '实验仪器' }, TEST = { S: '程序自动检验', M: '仿真测试', H: '实测或实验', L: '实测或实验', E: '专家评审' }, TIME = ['', '1 小时内', '当天', '2 至 3 天', '4 至 7 天', '一周以上']
// 题目按小句分块：一行放得下就连着排，一小句比一行还长，就在这一块里匀着断，不让问号自己掉到下一行。有很长一串英文的不分，照旧随处可断，不把版面撑出去
const phrases = text => cut(text).map(x => (typeof x === 'string' && !/[!-~]{16}/.test(x) ? el('span', { className: 'ph', textContent: x }) : x))
const names = (table, codes = '') => [...new Set([...codes].map(k => table[k]))], fieldOf = new Map(units.map(([n, from]) => [from, ideas[n]?.sort])), sortOf = from => fieldOf.get(from) ?? (from?.length > 1 ? fieldOf.get(units.find(u => skips(from, u[1]))?.[1]) : undefined)      // 院系填的是简称（中文系、电机系），也归得进学科
const example = ([n, from, title]) => { const i = ideas[n]?.title === title ? ideas[n] : null; return { n, key: 'e' + n, title, from, src: `${art}s-${n}.webp`, big: `${art}p-${n}.webp`, sort: ideas[n]?.sort, field: i?.field ?? '', say: i?.ask ?? '', need: names(NEED, i?.need), test: names(TEST, i?.test), time: TIME[i?.time ?? 0], idea: i, likes: 0 } }
const real = x => { const src = x.src ? site.base + x.src : moonFor(x.no); return { ...x, key: String(x.no), src, big: src, sort: sortOf(x.from), field: (x.domain ?? '').split(/[、,，;；]/)[0], need: x.compute ?? [], test: x.verify ?? [], time: x.cycle ?? '' } }
const chip = x => el('span', { className: 'chip' + (x.n ? '' : ' real'), textContent: x.n ? '拟题示例' : `第 ${x.no} 题` })
const facts = x => [...x.need, ...x.test, x.time].filter(t => t && t !== '其他' && t !== '尚不确定')
async function load(drafts) {
  const got = await api('GET', 'questions').catch(() => null); if (!got && !drafts) say('大家交来的题一时没取到，过一会儿刷新再看。')
  return drafts ? units.map(u => ({ ...example(u), likes: got?.units[u[0]] ?? 0 })) : (got?.list ?? []).map(real)
}

/* ---------- 清单 ---------- */
const GROUPS = [
  ['need', '需要什么', ['普通电脑', 'CPU 集群', 'GPU', '实验仪器'], x => x.need],
  ['test', '怎么检验', ['程序自动检验', '仿真测试', '实测或实验', '专家评审'], x => x.test],
  ['time', '多久能验', TIME.slice(1), x => [x.time]]]
const ALL = [['f', '学科', Object.values(FIELD), x => [FIELD[x.sort]]], ...GROUPS]
async function list() {
  document.body.classList.add('is-list')
  // 选了什么写在地址里：能转发，点进一道题再退回来还在
  const pick = Object.fromEntries(ALL.map(([k, , values]) => [k, values[Number(query.get(k)) - 1] ?? ''])); let words = (query.get('q') ?? '').slice(0, 60), order = query.get('sort') === 'new' ? 'new' : 'like'
  const find = el('input', { type: 'search', id: 'q', value: words, placeholder: '搜题目、院系、方向', autocomplete: 'off', enterKeyHint: 'search' }), tabs = el('div', { className: 'fields-in' }), rail = el('div', { className: 'sift-in' }), rows = el('div', { className: 'rows' }), sorts = el('div', { className: 'sorts', role: 'group', ariaLabel: '怎么排' })
  main.append(el('section', { className: 'scene' }, el('div', { className: 'col top' }, el('div', {}, el('h1', { textContent: '问题广场' }), p('intro', '')), el('label', { className: 'seek' }, el('span', { className: 'ico', innerHTML: icon('M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13zM15.4 15.4 20 20') }), find))),
    el('nav', { className: 'fields', ariaLabel: '学科' }, tabs), el('div', { className: 'col page' }, el('details', { className: 'sift', open: innerWidth > 1000 }, el('summary', { textContent: '筛选' }), rail), el('section', { ariaLabel: '题目' }, sorts, rows)))
  const all = await load(), few = !site.embedded && all.length < 8, text = new Map(all.map(x => [x, [x.title, x.from, x.field, x.say, FIELD[x.sort], x.no && `第${x.no}题`].join(' ').toLowerCase()])), made = new Map()
  document.body.classList.toggle('few', few)                                    // 独立活动页题少时收起筛选，平台内保留搜索与筛选入口
  $('.intro').textContent = all.length ? `大家交来的 ${all.length} 道，都在等一个答案。想知道答案，就点个赞。` : '写完整、公开了的题，都会出现在这里。'
  const says = x => words.trim().toLowerCase().split(/\s+/).every(w => text.get(x).includes(w) || (w.length > 1 && skips(w, x.from))), fits = (x, but) => ALL.every(([k, , , of]) => k === but || !pick[k] || of(x).includes(pick[k]))
  const row = x => made.get(x) ?? (made.set(x, el('article', { className: 'ques' }, a(`${base}/${x.key}`, 'plate-pic', el('img', { src: x.pic ? site.base + x.pic : x.src, alt: '', loading: 'lazy', decoding: 'async', width: 150, height: 150 })),
    el('div', { className: 'told' }, p('meta', chip(x), el('span', { textContent: x.from }), x.field && el('span', { textContent: x.field })), el('h2', {}, a(`${base}/${x.key}`, '', ...phrases(x.title))), x.say && p('ask', x.say), facts(x).length > 0 && p('facts', ...facts(x).map(t => el('span', { textContent: t })))), stamp(x))), made.get(x))
  const choice = ([k, , , of], value, i, found) => { const n = found.filter(x => fits(x, k) && (!value || of(x).includes(value))).length, on = pick[k] === value, b = el('button', { type: 'button', className: n ? '' : 'none', textContent: value || '全部' }, el('small', { textContent: n })); b.setAttribute('aria-pressed', String(on)); b.dataset.at = k + i; b.onclick = () => { pick[k] = on ? '' : value; draw(); top_() }; return b }
  function draw() {
    const had = document.activeElement?.dataset?.at                                            // 按键都重画一遍，光标还落在刚按的那个上
    const found = all.filter(says), left = found.filter(x => fits(x)).sort(order === 'new' ? (p, q) => (q.at ?? 0) - (p.at ?? 0) : (p, q) => (q.likes || 0) - (p.likes || 0)), any = words.trim() || ALL.some(([k]) => pick[k])
    tabs.replaceChildren(...['', ...ALL[0][2]].map((v, i) => choice(ALL[0], v, i, found)))
    rail.replaceChildren(...GROUPS.map(g => el('div', { className: 'group' }, el('h3', { textContent: g[1] }), ...g[2].map((v, i) => choice(g, v, i, found)))), ...(any ? [el('button', { type: 'button', className: 'link clear', textContent: '清空筛选', onclick: () => { for (const [k] of ALL) pick[k] = ''; words = find.value = ''; draw() } })] : []))
    sorts.replaceChildren(...[['like', '赞最多'], ['new', '最新']].map(([k, t]) => { const b = el('button', { type: 'button', textContent: t, onclick: () => { order = k; draw() } }); b.setAttribute('aria-pressed', String(order === k)); b.dataset.at = 'sort' + k; return b }))
    if (had) $(`[data-at="${had}"]`)?.focus({ preventScroll: true })
    sorts.hidden = left.length < 2
    const none = t => el('div', { className: 'nothing' }, el('p', { textContent: t }), !closed() && a(`${site.base}#write`, 'primary', '写下你的问题'))
    rows.replaceChildren(...left.map(row), ...(!left.length && all.length ? [none('没有找到。换几个字，或者清空筛选。')] : !few && all.length ? [] : closed() ? (all.length ? [] : [none('还没有公开的题。')])
      : [el('div', { className: 'next-one' }, el('div', {}, el('h2', { textContent: all.length ? '下一道，写你的。' : '第一道，等你来写。' }), el('p', { textContent: `写一句就能先记下，${lastDay}截止。` })), a(`${site.base}#write`, 'primary', '写下你的问题'), a(`${site.base}#board`, 'look-first', '先看看可以怎么问'))]))
    const u = new URLSearchParams(); for (const [k, , values] of ALL) if (pick[k]) u.set(k, values.indexOf(pick[k]) + 1); if (words.trim()) u.set('q', words.trim()); if (order === 'new') u.set('sort', 'new')
    history.replaceState(history.state, '', u.size ? `?${u}` : location.pathname); try { sessionStorage.setItem('challenge:walk', JSON.stringify(left.map(x => x.key))) } catch {}
  }
  // 滚下去以后再选，回到第一道
  const top_ = () => { const y = rows.getBoundingClientRect().top - 180; if (y < 0) scrollTo({ top: scrollY + y, behavior: 'instant' }) }
  let soon = 0; find.oninput = () => { clearTimeout(soon); soon = setTimeout(() => { words = find.value.slice(0, 60); draw() }, 160) }
  draw(); try { const y = Number(sessionStorage.getItem('challenge:at')); if (y && performance.getEntriesByType('navigation')[0]?.type === 'back_forward') scrollTo({ top: y, behavior: 'instant' }) } catch {}
  addEventListener('pagehide', () => { try { sessionStorage.setItem('challenge:at', String(scrollY)) } catch {} })
  // 点进去的那张图，跟着飞到题卡上（浏览器认得就飞，不认得照常打开）
  rows.addEventListener('click', e => { const r = e.target.closest('.ques'); if (r && e.target.closest('a') && !e.metaKey && !e.ctrlKey) { for (const i of $$('.plate-pic img', rows)) i.style.viewTransitionName = ''; $('.plate-pic img', r).style.viewTransitionName = 'plate' } })
}

/* ---------- 一道题 ---------- */
const block = (title, ...kids) => { const body = kids.flat().filter(Boolean); return body.length ? el('section', { className: 'block' }, el('h2', { textContent: title }), el('div', {}, ...body)) : null }
// 出题的人一行一段地写，照他的分段；网址和 arXiv 编号点得开。写的是什么字就显示什么字，不当网页代码
const LINK = /(https?:\/\/[^\s<>"'，。；、！？（）()【】《》]+|arXiv:\s?\d{4}\.\d{4,5}(?:v\d+)?)/gi
const linked = t => t.split(LINK).map((s, i) => { if (i % 2 === 0) return s; const arxiv = /^arxiv/i.test(s), href = arxiv ? 'https://arxiv.org/abs/' + s.replace(/^arxiv:\s?/i, '') : s, l = a(href, 'out', arxiv || s.length < 46 ? s : s.slice(0, 43) + '…'); l.target = '_blank'; l.rel = 'nofollow ugc noopener noreferrer'; return l })
const text = t => String(t ?? '').split(/\n+/).map(s => s.trim()).filter(Boolean).map(s => el('p', {}, ...linked(s))), tags = list => { const l = [list ?? []].flat().filter(t => t !== '其他'); return l.length ? p('tags', ...l.map(t => el('span', { textContent: t }))) : null }
const out = (href, words) => { const l = a(href, 'out', words); l.target = '_blank'; l.rel = 'noopener noreferrer'; return l }
const link = x => `${site.home}questions/${x.key}`
async function single(key) {
  document.body.classList.add('is-one'); if (key[0] === 'e') { $('.mast .here')?.removeAttribute('aria-current'); $('#drafted').hidden = false }      // 示例不在广场里
  const draft = key[0] === 'e', x = draft ? example(units.find(u => u[0] === key.slice(1))) : real(await api('GET', `questions?no=${key}`)), i = x.idea, short = x.from.length > 8 ? '本单位' : x.from, title = clauses(x.title), figs = k => { const l = (x.pics ?? []).filter(p => p.field === k); return l.length ? figures(l, site.base) : null }
  const share = async () => { const words = draft ? invite(x, link(x) + '?s=g') : `有人在问：${x.title}你怎么看？${link(x)}?s=g`; track('copy', 1, 'plaza'); if (navigator.share) try { await navigator.share({ text: words }); return } catch (e) { if (e.name === 'AbortError') return } copy(words, '已复制，可以直接粘到群里。') }
  const write = () => go.write(draft ? { like: x.title, unit: x.from } : { like: x.title })
  const btn = (className, textContent, onclick) => el('button', { type: 'button', className, textContent, onclick }), like = own(x) ? p('say-own', `这是你的题${x.likes ? `，已经有 ${x.likes} 个赞` : ''}。`) : heart(x)
  const tier = () => !draft && site.gifts && gifts.find(g => g.at > (x.likes || 0)), tellWhy = () => (draft ? `先替${short}拟的，没有经过院系审定。` : tier() ? `再来 ${tier().at - (x.likes || 0)} 个赞，出题的人就能得到${tier().name}。` : '想知道答案，就给它点个赞。')
  const why = p('why', el('span', { textContent: tellWhy() }), a(site.base, '', `${site.contest}正在向全校征题`))
  addEventListener('challenge:like', ({ detail: d }) => { if (d.key === keyOf(x)) { x.likes = d.likes; why.firstChild.textContent = tellWhy() } })
  const some = [['哪一类问题', i?.kind], ['需要什么', x.need.filter(t => t !== '其他').join('、')], ['怎么检验', x.test.filter(t => t !== '其他').join('、')], ['验一遍要多久', x.time]].filter(f => f[1])
  const card = el('div', { className: 'peg look-card' }, el('i', { className: 'clip' }), face({ ...x, src: x.big }, true), stamp(x, true)), hook = el('div', { className: 'hook look' })
  main.append(el('section', { className: 'scene' }, p('col crumb', draft ? a(`${site.base}#board`, '', '首页的拟题示例') : a(base, '', '问题广场'), !draft && x.sort && a(`${base}?f=${Object.keys(FIELD).indexOf(x.sort) + 1}`, '', FIELD[x.sort])), hook,
    el('div', { className: 'col' }, el('div', { className: 'head' }, p('meta', chip(x), el('span', { textContent: x.from }), x.field && el('span', { textContent: x.field }), !draft && x.role && x.role !== x.from && el('span', { textContent: x.role })), el('h1', { className: x.title.length > 26 ? 'long' : '' }, ...(title.length > 2 || x.title.length > 26 ? phrases(x.title) : title.map(t => el('span', { textContent: t })))),
      draft && i && p('ask', i.ask), el('div', { className: 'acts' }, like, btn('soft', draft ? '发到本系的群里' : '发给同学', share)), why,
      some.length > 0 && el('dl', { className: 'some' }, ...some.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))))))),
    el('div', { className: 'col body' }, el('div', { className: 'main' }, ...(draft ? (i ? [
      block('已经做到哪一步', text(i.known), p('from', out(i.url, i.from)), i.more && p('from', out(i.more_url, i.more))), block('要先备齐什么', text(i.before)), block('手上有什么', text(i.have)), block('打算怎么检验', text(i.check)), block('第一步可以做什么', text(i.first && i.first.replace(/[^。？！]$/, '$&。')))] : [block('这道题刚换过', text('正文还在写，过几天再来看。觉得题目有意思，可以先点个赞。'))]) : x.told ? [
      block('难在哪里', text(x.problem), figs('problem'), x.domain && tags(x.domain.split(/[、,，;；]\s*/))), block('试过什么', text(x.tried), figs('tried'), x.stuck?.some(t => t !== '其他') && p('aside', '用 AI 工具时碰到的困难'), tags(x.stuck)), block('手上有什么', tags(x.share), text(x.data), figs('data')), block('怎样才算解决', text(x.goal), figs('goal')), block('怎么检验', tags(x.verify), text(x.method), figs('method'))] : [block('题面', text('出题的人只公开了题目。'))]).filter(Boolean), draft ? '' : ladder(x) ?? ''),
      // 旁边始终是同一件事：请看的人也写一道。奖品的进度放在正文读完以后
      closed() ? '' : el('aside', { className: 'note' }, el('h2', { textContent: '你真正想问的是什么？' }), el('p', { textContent: `${draft ? `这一道是先替${short}拟的，没有经过院系审定。` : ''}写一句就能先记下，写完整就有一张自己的题卡。${lastDay}截止。` }), btn('primary', draft ? '换成你真正想问的' : '写下你的问题', write))))
  const lay = () => { const small = innerWidth <= 1000; return { still: true, steady: true, light: .6, lean: .012, off: [.09, .11], u: r => r.host.clientHeight, a: small ? .11 : .2, b: small ? .05 : .085, sag: small ? .06 : .05, at: r => [small ? .5 : Math.min(.79, (r.w - Math.max(r.w * .05, (r.w - 1560) / 2) - card.offsetWidth / 2 - 20) / r.w)] } }
  const rope = new Rope(hook, [{ card, cast: el('i') }], lay()); wake($('.scene'), [hook]); rope.step(0, 0, false)
  matchMedia('(max-width:1000px)').addEventListener('change', () => { rope.lay = { ...rope.lay, ...lay() }; for (const c of rope.cards) c.px = undefined; rope.measure(); rope.step(0, 0, false) })
  if (draft) track('unit', +x.n); else if (from) store.set('via', x.code)                       // 从转发的链接看到这道题，后来自己也写了一道的，记在它名下
  // 赞数和相近的题晚一步到，不挡着看正文
  const all = await load(draft), now = all.find(y => y.key === key); if (now && draft) { x.likes = now.likes; dispatchEvent(new CustomEvent('challenge:like', { detail: { key: keyOf(x), likes: x.likes } })) }
  let walk = []; try { walk = JSON.parse(sessionStorage.getItem('challenge:walk')) ?? [] } catch {} if (!walk.includes(key)) walk = all.map(y => y.key)
  const near = all.filter(y => y.key !== key && y.sort && y.sort === x.sort).sort((p, q) => (q.likes || 0) - (p.likes || 0)).slice(0, 5), at = walk.indexOf(key), [prev, next] = [-1, 1].map(d => all.find(y => y.key === walk[at + d]))
  main.append(el('section', { className: 'col after' }, near.length > 0 && el('h2', { textContent: `${FIELD[x.sort]}的其他题` }), near.length > 0 && el('div', { className: 'near' }, ...near.map(y => a(`${base}/${y.key}`, '', el('img', { src: y.pic ? site.base + y.pic : y.src, alt: '', loading: 'lazy' }), el('b', {}, ...phrases(y.title)), el('small', { textContent: `${y.n ? '拟题示例' : `第 ${y.no} 题`} · ${y.from}` })))),
    el('nav', { className: 'pages', ariaLabel: '前后两道' }, prev ? a(`${base}/${prev.key}`, 'prev', el('small', { textContent: '上一道' }), el('b', {}, ...phrases(prev.title))) : el('span'), next ? a(`${base}/${next.key}`, 'next', el('small', { textContent: '下一道' }), el('b', {}, ...phrases(next.title))) : el('span'))))
  addEventListener('keydown', e => { const y = { ArrowLeft: prev, ArrowRight: next }[e.key]; if (y && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) location.href = `${base}/${y.key}` })
}
/** 赞到哪儿了，再来几个出题的人得到什么 */
function ladder(x) {
  if (!site.gifts || !gifts.length) return null
  const box = el('div', { className: 'ladder' }), draw = () => {
    const n = x.likes || 0, next = gifts.find(g => g.at > n)
    box.replaceChildren(el('h2', {}, ...phrases(next ? (n ? `再来 ${next.at - n} 个赞，出题的人就能得到${next.name}` : `满 ${next.at} 个赞，出题的人得到${next.name}`) : `${n} 个赞，几样都送出去了`)), el('ol', {}, ...gifts.map((g, i) => { const was = gifts[i - 1]?.at ?? 0, li = el('li', { className: n >= g.at ? 'got' : '' }, el('img', { src: `${art}prize-${g.kind}.webp`, alt: '' }), el('b', { textContent: `${g.at} 个赞` }), el('span', { textContent: g.name })); li.style.setProperty('--k', Math.min(1, Math.max(0, (n - was) / (g.at - was))).toFixed(3)); return li })))
  }
  draw(); addEventListener('challenge:like', ({ detail: d }) => { if (d.key === keyOf(x)) { x.likes = d.likes; draw() } }); return box
}
;(site.key ? single(site.key) : list()).catch(e => { console.error(e); main.replaceChildren(el('div', { className: 'nothing col' }, el('p', { textContent: e.status === 404 ? e.message : '没有打开，刷新再试一次。' }), a(base, 'primary', '回问题广场'))) })
import './trace.js'                                                            // 从哪来、待多久，和首页一样数
track('plaza', innerWidth, site.key || 'list')
