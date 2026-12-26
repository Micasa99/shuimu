// 数据看板。数从 /api/desk/data 来（../stats.ts 里算），这里只管画：图是自己画的 SVG，数直接标在图上。
// 院系、领域、网址、报错都是别人写的字，一律用 textContent 放进页面，不会被当成代码。
import { units } from './questions.js'
const at = new URL('../', import.meta.url).href, $ = (s, e = document) => e.querySelector(s), full = kids => kids.flat(4).filter(x => x != null && x !== false && x !== '')
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...full(kids)); return e }, p = (className, ...kids) => el('p', { className }, ...kids), b = t => el('b', { textContent: t }), link = (textContent, to) => (typeof to === 'string' ? el('a', { className: 'link', href: to, textContent }) : el('button', { type: 'button', className: 'link', textContent, onclick: to }))
const svg = (tag, props = {}, ...kids) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in props) e.setAttribute(k, props[k]); e.append(...full(kids)); return e }
const HOUR = 36e5, DAY = 864e5, east = ms => new Date(ms + 288e5), hm = ms => east(ms).toISOString().slice(11, 16), md = ms => `${east(ms).getUTCMonth() + 1} 月 ${east(ms).getUTCDate()} 日`, dot = ms => `${east(ms).getUTCMonth() + 1}.${east(ms).getUTCDate()}`, clock = ms => `${md(ms)} ${hm(ms)}`
const num = n => n.toLocaleString('en-US'), short = n => (n < 1e4 ? num(n) : (n / 1e4).toFixed(1) + '万'), sum = l => l.reduce((a, b) => a + b, 0), top = o => Object.entries(o).sort((a, b) => b[1] - a[1]), range_ = (n, f) => Array.from({ length: n }, (_, i) => f(i))
// 总共不到十个人的，不算百分之几
const pct = (a, b) => { const v = b ? a / b * 100 : 0; return !b || b < 10 ? '' : v >= 9.95 || !a ? Math.round(v) + '%' : v.toFixed(1) + '%' }, span = ms => (ms < HOUR ? `${Math.max(1, Math.round(ms / 6e4))} 分钟` : ms < 2 * DAY ? `${Math.round(ms / HOUR)} 小时` : `${Math.floor(ms / DAY)} 天`), secs = ms => (ms / 1000).toFixed(1) + ' 秒'

const RANGE = { today: '今天', yesterday: '昨天', week: '近 7 天', push: '推文发出后', all: '全部' }, WAS = { today: '昨天这时候', yesterday: '前天', week: '前 7 天', push: '发出前', all: '' }
const SRC = { article: '公众号推文', poster: '院系海报', share: '题卡和转发', group: '群里', moments: '朋友圈', mail: '信里的链接', web: '别的网站', wechat: '微信里点开', direct: '直接打开' }
const DEV = { 'wx-ios': '微信 iPhone', 'wx-android': '微信安卓', 'wx-pc': '电脑微信', ios: 'iPhone', android: '安卓', pc: '电脑' }
const STEP = ['来了', '往下看了', '点了写题', '留了名字', '写完整了'], SEEN = ['首屏', '示例题', '赛程', '院系题卡', '进群的码', '常见问题'], STAY = { 0: '10 秒内', 10: '到 30 秒', 30: '到 1 分', 60: '到 3 分', 180: '到 10 分', 600: '更久' }
let range = new URLSearchParams(location.search).get('range') || 'today', own = false, by = 'all', dept = 'mute', more = false, data, saying
if (!RANGE[range]) range = 'today'
const say = t => { const s = $('#say'); ($('dialog[open]') || document.body).append(s); s.textContent = t; s.hidden = false; clearTimeout(saying); saying = setTimeout(() => { s.hidden = true }, Math.max(2600, t.length * 110)) }

// ---- 画图 ----
const hush = () => { $('#tip').hidden = true; for (const x of document.querySelectorAll('svg .at')) x.setAttribute('visibility', 'hidden') }
addEventListener('pointerdown', hush, true)
const post = (x, w, y, base) => { const r = Math.min(4, w / 2, base - y); return `M${x} ${base}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${base}z` }      // 上头是圆角，脚是平的
/** 一格一根柱子。parts 从下往上摞；back 是垫在后面的前一段；dots 是柱子下面的一排圆，越多越大；flag 是一条竖线，画在第几格的左边。数能标的都标，挤不下的让给高的，点一下那一格就看得到 */
function columns(W, H, { n, parts, back, dots, tick, flag, tip, name, cap = 1e9 }) {
  W = Math.min(W, n * cap)
  const total = range_(n, i => sum(parts.map(q => q.v[i] || 0))), most = Math.max(4, ...total, ...(back ?? [])), slot = W / n, base = H - 24 - (dots ? 34 : 0), head = flag ? 42 : 22, y = v => base - v / most * (base - head), x = i => (i + .5) * slot
  const w = Math.min(24, Math.max(3, slot * .5)), wide = Math.min(36, Math.max(5, slot * .82)), said = []
  for (const i of [...total.keys()].filter(i => total[i]).sort((a, b) => total[b] - total[a])) {
    const text = short(total[i]), half = text.length * 3.7 + 2, cy = y(total[i]) - 6
    if (said.some(o => Math.abs(o.x - x(i)) < o.half + half && Math.abs(o.cy - cy) < 14) || [i - 1, i + 1].some(j => half > slot - w / 2 && y(total[j] || 0) < cy)) continue
    said.push({ i, x: Math.min(W - half, Math.max(half, x(i))), cy, half, text })
  }
  const big = dots && Math.max(1, ...dots), r = v => Math.max(2.5, Math.min(12, slot * .48) * Math.sqrt(v / big)), hint = $('#tip')
  const s = svg('svg', { width: W, height: H, role: 'img', 'aria-label': `${name}：${range_(n, i => i).filter(i => total[i]).map(tip).join('；') || '还没有'}` }, svg('rect', { class: 'at', width: slot, height: base, fill: '#0000000b', visibility: 'hidden' }),
    back?.map((v, i) => v > 0 && svg('path', { d: post(x(i) - wide / 2, wide, y(v), base), fill: 'var(--was)' })), flag && svg('path', { d: `M${flag.at * slot} 4V${base}`, stroke: 'var(--two)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }),
    total.map((_, i) => { let low = 0; return parts.map((q, k) => { const v = q.v[i] || 0, from = low; low += v; if (!v) return ''; const foot = y(from) - (from ? 2 : 0), peak = Math.min(y(low), foot - 1.5), last = parts.slice(k + 1).every(z => !z.v[i]); return svg('path', { d: last ? post(x(i) - w / 2, w, peak, foot) : `M${x(i) - w / 2} ${foot}V${peak}H${x(i) + w / 2}V${foot}z`, fill: q.fill?.(i) ?? 'var(--tone)' }) }) }),
    svg('path', { d: `M0 ${base + .5}H${W}`, stroke: 'var(--rule)' }), said.map((o, k) => svg('text', { x: o.x, y: o.cy, 'text-anchor': 'middle', class: k ? 'v' : 'v top' }, o.text)),
    range_(n, i => { const t = tick(i); return t && svg('text', { x: Math.max(t.length * 3.4, Math.min(W - t.length * 3.4, x(i))), y: base + 18, 'text-anchor': 'middle' }, t) }),
    dots?.map((v, i) => v > 0 && [svg('circle', { cx: x(i), cy: base + 42, r: r(v), fill: 'var(--tone)' }), r(v) > 7.5 && svg('text', { x: x(i), y: base + 46, 'text-anchor': 'middle', style: 'fill:#fff;font-size:11px' }, String(v))]),
    flag && svg('text', { x: flag.at * slot + (flag.at / n > .5 ? -8 : 8), y: 14, 'text-anchor': flag.at / n > .5 ? 'end' : 'start', class: 'v' }, flag.text))
  s.onpointermove = s.onpointerdown = e => { const box = s.getBoundingClientRect(), i = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - box.left) / slot))), on = $('.at', s); on.setAttribute('x', i * slot); on.setAttribute('visibility', 'visible'); hint.textContent = tip(i); hint.hidden = false; const half = hint.offsetWidth / 2; hint.style.left = Math.min(innerWidth - half - 8, Math.max(half + 8, box.left + x(i))) + 'px'; hint.style.top = box.top + scrollY + Math.max(8, y(Math.max(total[i], back?.[i] ?? 0)) - 26) + 'px' }
  s.onpointerleave = e => { if (e.pointerType === 'mouse') hush() }; return s                // 手机上手指抬起来还留着，点别处才收
}
// 横条。under 是垫在后面浅一档的，mark 是前一段在哪儿的一道竖线，track 是满格
function bar(share, { fill = 'var(--tone)', track, mark, under } = {}) {
  const box = (v, f) => v > 0 && [svg('rect', { width: Math.max(.8, Math.min(1, v) * 100) + '%', height: 12, rx: 4, fill: f }), svg('rect', { width: v > .04 ? 4 : 1, height: 12, fill: f })]
  return svg('svg', { class: 'bar', 'aria-hidden': 'true' }, track && svg('rect', { width: '100%', height: 12, rx: 4, fill: 'var(--track)' }), box(under, 'var(--pale)'), box(share, fill), mark > 0 && ['#fff', 'var(--two)'].map((fill, i) => svg('rect', { x: Math.min(1, mark) * 100 + '%', y: -3, width: i ? 2 : 6, height: 18, transform: `translate(${i ? -1 : -3})`, fill })))
}
/** 一行一样东西：名字、条、几列数，数右边对齐。第一列数是主要的，后面的淡一点；sub 是这一行下面的小字 */
function rows(heads, list) {
  const bars = list.some(x => x.bar), e = el('div', { className: 'rows' }, el('span'), bars && el('span'), heads.map(h => el('span', { className: 'head', textContent: h })), list.map(x => [el('span', { className: 'name', textContent: x.name }), bars && (x.bar ?? el('span')), x.nums.map((v, i) => el('span', { className: i ? 'num old' : 'num', textContent: typeof v === 'number' ? num(v) : v ?? '' })), x.sub && el('small', { textContent: x.sub })]))
  e.style.gridTemplateColumns = `${bars ? 'fit-content(12.5em) minmax(36px,1fr)' : '1fr'} repeat(${heads.length},auto)`; return e
}
const key = (...list) => p('key', list.filter(Boolean).map(([cls, text]) => el('span', {}, el('i', { className: cls }), text))), seg = (now, list, set) => el('div', { className: 'seg' }, list.map(([k, t]) => el('button', { type: 'button', textContent: t, ariaPressed: String(now === k), onclick: () => { set(k); draw() } })))
const block = (id, title, ...kids) => el('div', { id }, typeof title === 'string' ? el('h2', { textContent: title }) : el('div', { className: 'top' }, el('h2', { textContent: title[0] }), title[1]), ...kids), pair = (...kids) => el('div', { className: 'pair' }, ...kids)

// ---- 和前一段比 ----
const was = () => (range === 'push' ? `发出前 ${span(data.win[1] - data.win[0])}` : WAS[range]), here = () => (range === 'push' ? '发出后' : RANGE[range]), old = (f, d = data.before) => (d ? [f(d)] : []), heads = () => [here(), ...(data.before ? [WAS[range]] : [])]
// 差得多说几倍，差得少说百分之几；太少的只摆出来，不算比例
function versus(n, before, unit) {
  if (before == null) return ''
  const w = was(), x = n / before, had = `${num(before)} ${unit}`
  return !before ? `${w}还没有` : before < 10 ? `${w}是 ${had}` : x >= 2 ? `${w}是 ${had}，现在是它的 ${x >= 10 ? Math.round(x) : Number(x.toFixed(1))} 倍` : Math.abs(x - 1) < .05 ? `和${w}差不多（${had}）` : `比${w}${x > 1 ? '多' : '少'} ${Math.round(Math.abs(x - 1) * 100)}%（${had}）`
}

// 推文发出很久以后，前面没有同样长的一段可比，就比每小时来多少人
function pace() { const { lead, now, win } = data, each = (n, ms) => { const x = n / (ms / HOUR); return x >= 10 ? num(Math.round(x)) : Number(x.toFixed(1)) }; return lead?.ms >= HOUR ? `平均每小时 ${each(now.people, win[1] - win[0])} 人，发出前是 ${each(lead.n, lead.ms)} 人` : '' }

// ---- 最上面 ----
function hero(W) {
  const { now, before, q, qBefore, desk, chart: c } = data, n = c.now.length, hourly = c.step === HOUR, time = i => c.from + i * c.step, made = range_(n, () => 0), many = data.win[1] - data.win[0] > DAY; for (const t of q.made) made[Math.floor((t - c.from) / c.step)]++
  const wait = desk.waiting.length, longest = wait && data.at - desk.waiting[0][1], every = n < 9 ? 1 : hourly ? (W < 500 ? 6 : n > 26 ? 4 : 3) : Math.ceil(n / (W / 46)), flag = data.push ? Math.floor((data.push - c.from) / c.step) : -1, note = t => el('small', { textContent: t })
  const chart = columns(W, W < 500 ? 256 : 340, { name: '什么时候来的', n, cap: 120, back: c.was, dots: q.made.length ? made : null, flag: flag >= 0 && flag < n && { at: flag, text: `推文发出 ${hourly ? hm(data.push) : clock(data.push)}` }, parts: [{ v: c.before ?? [], fill: () => 'var(--pale)' }, { v: c.now }],
    tick: i => { const h = east(time(i)).getUTCHours(); return hourly ? (h % every ? '' : `${h} 时`) : (n - 1 - i) % every ? '' : dot(time(i)) },
    tip: i => [hourly ? `${east(time(i)).getUTCHours()} 时` : md(time(i)), `${num((c.now[i] || 0) + (c.before?.[i] || 0))} 人`, c.was && `${range === 'today' ? '昨天' : WAS[range]} ${num(c.was[i] || 0)}`, made[i] && `交了 ${made[i]} 道`].filter(Boolean).join('　') })
  return el('div', { className: 'hero' },
    el('div', {}, p('big' + (now.people > 9999 ? ' long' : ''), b(num(now.people)), many ? ' 人次' : ' 人', note(before || range !== 'push' ? versus(now.people, before?.people, '人') : pace()), many && note(`${num(now.fresh)} 人是第一次来`), note(`打开了 ${num(now.opens)} 次${before ? `，${was()} ${num(before.opens)} 次` : ''}`)),
      el('div', { className: 'sums' }, p('mid', b(num(q.n)), ' 道题交上来', note(versus(q.n, qBefore?.n, '道')), q.n > 0 && note(q.whole ? `${q.whole} 道写完整了` : '都还没有写完整')), p('mid' + (longest > DAY ? ' bad' : ''), b(num(wait)), ' 道还没看过', note(wait ? `最久的等了 ${span(longest)}` : '写完整的都看过了')))),
    el('figure', {}, chart, key(['', here()], c.before && ['p', '发出前'], c.was && ['w', range === 'today' ? '昨天' : WAS[range]], q.made.length && ['o', '交上来的题'])))
}
// 要不要做点什么。只看现在，和选的是哪一段没有关系
const REASON = { 1024: '学校那边没有答话', 1026: '登录的票过期了，多半是退回去又点了一次', 1028: '去学校登录和回到这里用了两个网络地址，开着代理或者中途换了网', 1029: '我们服务器的地址没有在学校登记', 没有带票回来: '在学校的登录页退了回来', 不是这次登录的: '从旧的页面回来的' }, reason = note => REASON[note] ?? REASON[note.slice(0, 4)] ?? (note || '没有说原因')
const people = (list, f = () => true) => sum(list.filter(f).map(x => x.people)), waf = x => /^(fail|no_answer)$/.test(x.name) && x.n === 403, blocked = l => Math.max(people(l, x => waf(x) && x.name === 'fail'), people(l, x => waf(x) && x.name !== 'fail'))
const places = () => units.map(([n, name]) => ({ name, seen: data.now.units[n] ?? 0, old: data.before?.units[n] ?? 0, sent: data.desk.depts[name] ?? 0 })), mute = () => places().filter(x => x.seen && !x.sent).sort((a, b) => b.seen - a.seen)
function todo() {
  const { desk, alert: a } = data, list = [], add = (now, ...kids) => list.push([now, el('li', { className: now ? 'now' : '' }, p('', ...kids))]), late = desk.waiting.filter(x => data.at - x[1] > DAY).length, stop = blocked(a.bad)
  if (desk.waiting.length) { const left = DAY - (data.at - desk.waiting[0][1]); add(left < DAY / 4, b(`${desk.waiting.length} 道`), '写完整的题还没看过，', late ? [b(`${late} 道`), '已经等了超过 24 小时。'] : ['最久的再过 ', b(span(left)), '就满 24 小时。'], link('去看', at + 'desk#没看过')) }
  if (a.failed > 2 || stop) add(!!stop, '一天内有 ', b(`${Math.max(a.failed, stop)} 个人`), '交题没有成', stop ? [stop < a.failed ? ['，', b(`${stop} 个`), '是'] : '，都是', '被学校的网络防护拦下的。请信息化技术中心给 /challenge/api/ 放行，电话 62784859。'] : '。', link('看详细', '#wrong'))
  const no = a.bad.filter(x => x.name === 'sso_no'), down = sum(a.bad.filter(x => x.name === 'sso_down').map(x => x.times)), wrong = people(a.bad, x => x.name === 'error')
  if (down) add(true, '清华登录一天内有 ', b(`${down} 次`), '连不上。', link('看详细', '#use')); else if (people(no) > Math.max(2, (a.did.sso_in ?? 0) * .25)) add(false, '一天内有 ', b(`${people(no)} 个人`), `没登录成，最多的是${reason(no[0].note)}。`, link('看详细', '#use'))
  if (wrong > Math.max(2, a.people * .01)) add(true, '一天内有 ', b(`${wrong} 个人`), '碰到页面报错。', link('看详细', '#wrong'))
  const calm = mute().filter(x => x.seen >= 5); if (calm.length) add(false, b(calm.slice(0, 3).map(x => x.name).join('、')), calm.length > 3 ? `等 ${calm.length} 个院系有人看，还没有人交过题。` : '有人看，还没有人交过题。', link('看名单', '#dept'))
  if (!data.push) add(false, '推文什么时候发的还没有填。填了，就看得出它带来多少人。', link('去填', settings))
  return el('ul', { className: 'todo' }, list.length ? list.sort((x, y) => y[0] - x[0]).map(x => x[1]) : el('li', { className: 'ok' }, p('', '现在没有要处理的。')))
}
// 一天里几点来的人多：一行一天，一格一小时
function hours(W) {
  if (!data.hours) return null
  const { from, n } = data.hours, days = n.length / 24, most = Math.max(1, ...n), left = 44, w = (W - left) / 24, h = W < 500 ? 16 : 20, at_ = n.indexOf(most), each = range_(24, i => sum(range_(days, d => n[d * 24 + i]))), peak = each.indexOf(Math.max(...each))
  return block('hours', '几点来的人多', p('two', `一行一天，一格一小时，颜色越深人越多。加起来，${peak} 点到 ${peak + 1} 点最多。`), el('figure', {}, svg('svg', { width: W, height: days * (h + 3) + 20, role: 'img', 'aria-label': `最多的一小时是 ${clock(from + at_ * HOUR)}，${most} 人` },
    range_(days, d => [svg('text', { x: 0, y: d * (h + 3) + h / 2 + 4 }, dot(from + d * DAY)), range_(24, i => { const v = n[d * 24 + i], i_ = d * 24 + i; return [svg('rect', { x: left + i * w, y: d * (h + 3), width: w - 2.5, height: h, rx: 3, fill: v ? `rgb(76 63 96/${(.09 + .91 * Math.sqrt(v / most)).toFixed(3)})` : 'var(--track)' }, svg('title', {}, `${md(from + d * DAY)} ${i} 时　${num(v)} 人`)), w > 30 && v >= most * .22 && svg('text', { x: left + (i + .5) * w - 1.2, y: d * (h + 3) + h / 2 + 4, 'text-anchor': 'middle', style: 'fill:#fff;font-size:11px' }, short(n[i_]))] })]),
    [0, 6, 12, 18].map(i => svg('text', { x: left + i * w, y: days * (h + 3) + 13 }, `${i} 时`)))))
}

// ---- 来的人 ----
const copy = k => { const url = `${at}?s=${k}`; (navigator.clipboard?.writeText(url) ?? Promise.reject()).then(() => say(`复制好了：${url}`), () => say(url)) }
function sources() {
  const now = data.now.src, list = Object.entries(now).sort((a, b) => b[1][0] - a[1][0]), most = list[0][1][0], sub = { web: top(data.now.hosts).slice(0, 3).map(([h, n]) => `${h} ${n}`).join('　'), wechat: '链接上没有记号，看不出是谁发的' }
  return block('from', '从哪来的', rows([...heads(), '交了题'], list.map(([k, v]) => ({ name: SRC[k], sub: sub[k], bar: bar(v[0] / most), nums: [v[0], ...old(d => d.src[k]?.[0] ?? 0), v[3]] }))),
    p('two say', '发出去的链接带上记号，这里才分得开。点一下复制：', [['w', '推文用的'], ['q', '群里用的'], ['t', '朋友圈用的'], ['m', '信里用的']].map(([k, t]) => [link(t, () => copy(k)), '　'])))
}
function steps() {
  const { now, before } = data, cut = { from: [now.src, SRC], dev: [now.dev, DEV] }[by], keep = i => now.steps[i] / (now.steps[i - 1] || 1), worst = [1, 2, 3, 4].filter(i => now.steps[i - 1] > 9).sort((a, b) => keep(a) - keep(b))[0], NEXT = ['', '打开以后，没有往下看', '往下看了，没有点写题', '点了写题，没有留下名字', '留了名字，没有写完整']
  const after = [...[['share', '分享题卡'], ['hang', '挂到画廊']].filter(([k]) => now.did[k]).map(([k, t]) => `${t} ${num(now.did[k])} 人`), data.q.opened && `公开展示 ${num(data.q.opened)} 道`].filter(Boolean), title = ['走到哪一步', seg(by, [['all', '合起来'], ['from', '按来源'], ['dev', '按设备']], k => { by = k })]
  if (cut) return block('steps', title, el('div', { className: 'cut' }, ['', '来的人', '往下看', '点写题', '留名字', '写完整'].map(t => el('span', { className: 'head', textContent: t })), Object.entries(cut[0]).sort((a, b) => b[1][0] - a[1][0]).map(([k, v]) => [el('span', { textContent: cut[1][k] ?? k }), v.map((n, i) => el('span', { className: 'num' }, i && v[i - 1] > 9 ? [pct(n, v[i - 1]), bar(n / v[i - 1], { track: true })] : num(n), i > 0 && el('small', { textContent: v[i - 1] > 9 ? num(n) : '' })))])), p('two say', '百分数是占上一步的，下面的小字是人数。上一步不到十个人的，只写人数。'))
  return block('steps', title, rows(['占上一步', ...heads()], STEP.map((name, i) => ({ name, bar: i ? bar(keep(i), { track: true, mark: before?.steps[i - 1] > 9 && before.steps[i] / before.steps[i - 1] }) : null, nums: [i ? pct(now.steps[i], now.steps[i - 1]) : '', num(now.steps[i]), ...old(d => d.steps[i])] }))), before && key(['l', `${was()}占上一步多少`]),
    worst && p('say', '掉得最多的一步：', b(NEXT[worst]), `，${num(now.steps[worst - 1] - now.steps[worst])} 人。`), after.length > 0 && p('two', `写完整以后：${after.join('，')}。`))
}
function depth(W) {
  const { now, before } = data, half = W > 900 ? (W - 72) / 2 : W; if (!now.full) return null
  const names = Object.keys(STAY), v = names.map(k => now.stay[k] ?? 0), o = before?.full ? names.map(k => (before.stay[k] ?? 0) / before.full * now.full) : null
  return pair(block('seen', '看到哪一段', rows(['占来的人', ...heads()], SEEN.map((name, i) => ({ name, bar: bar(now.seen[i] / now.full, { track: true }), nums: [pct(now.seen[i], now.full), num(now.seen[i]), ...old(d => d.seen[i])] })))),
    block('stay', '待了多久', el('figure', { className: 'say' }, columns(half, 210, { name: '待了多久', n: 6, cap: 84, parts: [{ v }], back: o, tick: i => STAY[names[i]], tip: i => [STAY[names[i]], `${num(v[i])} 人`, pct(v[i], now.full), o && `${was()} ${pct(before.stay[names[i]] ?? 0, before.full)}`].filter(Boolean).join('　') }), o && key(['', here()], ['w', `${was()}，按同样多的人折算`]))))
}

// ---- 交上来的题 ----
function questions(W) {
  const { desk, q, qBefore } = data, half = W > 900 ? (W - 72) / 2 : W; if (!desk.n) return el('section', {}, block('asked', '交上来的题', p('say', '还没有人交题。')))
  const zero = ms => Math.floor((ms + 288e5) / DAY) * DAY - 288e5, from = Math.min(...Object.keys(desk.days).map(Number), data.first ? zero(data.first) : 1 / 0), n = Math.max(1, Math.round((zero(data.at) - from) / DAY) + 1), get = (i, k) => desk.days[from + i * DAY]?.[k] ?? 0, every = Math.ceil(n / (half / 40))
  const daily = columns(half, 210, { name: '每天交了几道', n, cap: 84, parts: [{ v: range_(n, i => get(i, 0)) }, { v: range_(n, i => get(i, 1)), fill: () => 'var(--pale)' }], tick: i => ((n - 1 - i) % every ? '' : dot(from + i * DAY)), tip: i => `${md(from + i * DAY)}　写完整 ${get(i, 0)} 道　写了一半 ${get(i, 1)} 道` })
  const bins = range_(25, () => 0); for (const [, t] of desk.waiting) bins[Math.min(24, Math.floor((data.at - t) / HOUR / 2))]++
  const line = columns(half, 210, { name: '还没看过的，等了多久', n: 25, parts: [{ v: bins, fill: i => (i > 11 ? 'var(--bad)' : 'var(--tone)') }], flag: { at: 12, text: '满 24 小时' }, tick: i => (i === 24 ? '更久' : i % 6 || i > 18 ? '' : `${i * 2} 小时`), tip: i => (i === 24 ? `等了两天以上　${bins[i]} 道` : `等了 ${i * 2} 到 ${i * 2 + 2} 小时　${bins[i]} 道`) })
  const quiet = mute(), sent = top(desk.depts).map(([name, n]) => ({ name, sent: n, seen: places().find(x => x.name === name)?.seen ?? 0 })), list = dept === 'mute' ? quiet : sent, show = more ? list : list.slice(0, 8), most = Math.max(1, ...list.map(x => (dept === 'mute' ? x.seen : x.sent))), roles = top(q.roles)
  return el('section', {}, el('h2', { className: 'big_', textContent: '交上来的题' }), p('two', `一共 ${num(desk.n)} 道，来自 ${sent.length} 个院系`),
    pair(el('div', {}, el('h3', { textContent: '每天交了几道' }), el('figure', {}, daily, key(['', '写完整'], ['p', '写了一半']))), el('div', {}, el('h3', { textContent: desk.waiting.length ? `还没看过的 ${desk.waiting.length} 道，等了多久` : '还没看过的' }), desk.waiting.length ? el('figure', {}, line) : p('say two', '写完整的都看过了。'))),
    pair(el('div', { id: 'dept' }, el('div', { className: 'top' }, el('h3', { textContent: '院系' }), seg(dept, [['mute', `有人看、没人交 ${quiet.length}`], ['sent', `交过题 ${sent.length}`]], k => { dept = k; more = false })), list.length ? rows(['看过的人', '交的题'], show.map(x => ({ name: x.name, bar: bar((dept === 'mute' ? x.seen : x.sent) / most, { fill: dept === 'mute' ? 'var(--pale)' : 'var(--tone)' }), nums: [x.seen, x.sent] }))) : p('say two', dept === 'mute' ? '从院系海报和链接来的，都有人交了。' : '还没有。'), list.length > 8 && p('say', link(more ? '收起' : `看全部 ${list.length} 个`, () => { more = !more; draw() })), p('two say', '看过的人，只数得出从本院系海报和链接进来的。')),
      el('div', {}, el('h3', { textContent: '交题的是谁' }), q.n ? rows(heads(), roles.map(([name, n]) => ({ name, bar: bar(n / roles[0][1]), nums: [n, ...old(d => d.roles[name] ?? 0, qBefore)] }))) : p('say two', '这一段还没有人交题。'), q.fields.length > 0 && [el('h3', { className: 'sub', textContent: '写到的领域' }), p('words', q.fields.slice(0, 24).map(([w, n]) => el('span', {}, w, n > 1 && el('i', { textContent: n }))))])))
}

// ---- 其余 ----
function rest() {
  const { now, before } = data, d = now.did, USE = [['meet', '打开进群小窗'], ['hold_group', '长按群二维码'], ['group', '点开群文件夹'], ['hold_gzh', '长按公众号二维码'], ['sso_go', '点了清华登录'], ['sso_in', '登录成了'], ['like', '点赞'], ['share', '分享题卡'], ['plaza', '打开问题广场'], ['shoal', '去看公开的题'], ['gift', '点开纪念品'], ['word_get', '下载提交表'], ['word', '传回填好的表']].filter(([k]) => d[k] || before?.did[k]), most = Math.max(1, ...USE.map(([k]) => d[k] ?? 0))
  const no = {}; for (const x of now.bad) if (x.name === 'sso_no') no[reason(x.note)] = (no[reason(x.note)] ?? 0) + x.people
  const nav = [['nav_path', '赛程'], ['nav_wall', '院系题卡'], ['nav_board', '点赞榜'], ['nav_questions', '问题广场'], ['nav_faq', '常见问题']].filter(([k]) => d[k]).map(([k, t]) => `${t} ${num(d[k])} 人`).join('，')
  const n = now.people - now.fresh, GAP = [['隔 1 天', g => g === 1], ['隔 2 天', g => g === 2], ['隔 3 到 6 天', g => g > 2 && g < 7], ['隔一周以上', g => g > 6]].map(([name, f]) => { const of = d => sum(Object.entries(d.gaps).filter(([g]) => f(Number(g))).map(x => x[1])); return { name, v: of(now), old: before && of(before) } }).filter(x => x.v), far = Math.max(1, ...GAP.map(x => x.v))
  const ready = Object.entries(now.ready).filter(x => x[1][0] > 2).sort((a, b) => b[1][0] - a[1][0]), slow = Math.max(4000, ...ready.map(x => x[1][2])), count = (l, f) => Math.max(people(l, x => x.name === 'fail' && f(x)), people(l, x => x.name === 'no_answer' && f(x)))
  const WRONG = [['被学校的网络防护拦下', x => x.n === 403], ['网断了', x => x.n === 0], ['有几栏填得不对', x => x.n === 422], ['服务器没有答话', x => x.n >= 500 && x.n !== 503], ['停收了，或者已经截止', x => x.n === 503 || x.n === 410], ['点得太快', x => x.n === 429]].map(([name, f]) => ({ name, v: count(now.bad, f), old: before && count(before.bad, f) })).filter(x => x.v || x.old), broke = now.bad.filter(x => x.name === 'error').slice(0, 5)
  return el('section', {}, pair(
    block('use', '大家用了什么', USE.length ? rows(heads(), USE.map(([k, name]) => ({ name, bar: bar((d[k] ?? 0) / most), nums: [d[k] ?? 0, ...old(x => x.did[k] ?? 0)] }))) : p('say two', '还没有。'), nav && p('two say', `页眉上点过：${nav}。`), top(no).length > 0 && [el('h3', { className: 'sub', textContent: '没登录成的' }), rows(['人'], top(no).map(([name, n]) => ({ name, nums: [n] })))]),
    block('again', '回来的人', p('say', n ? [`${num(now.people)} 人里有 `, b(num(n)), ' 人以前来过', pct(n, now.people) && `，占 ${pct(n, now.people)}`, '。'] : '还没有隔天再来的人。'), before?.people > 9 && p('two', `${was()}占 ${pct(before.people - before.fresh, before.people)}`), n > 0 && rows(heads(), GAP.map(x => ({ name: x.name, bar: bar(x.v / far), nums: [x.v, ...(before ? [x.old] : [])] }))), now.sentBack > 0 && p('two say', `留下名字的 ${num(now.steps[3])} 人里，${now.sentBack} 人是回来以后写的。`),
      el('h2', { className: 'sub', textContent: '打开快不快' }), p('two', '从点开到首屏的月亮画出来'), ready.length ? rows(['一半人在', '最慢的一成', ...(before ? [WAS[range]] : [])], ready.map(([k, [, a, z]]) => ({ name: DEV[k] ?? k, bar: bar(a / slow, { under: z / slow }), nums: [secs(a), secs(z), ...old(d => (d.ready[k]?.[0] > 2 ? secs(d.ready[k][1]) : ''))] }))) : p('say two', '人还太少，数不出来。')),
  ), el('div', { id: 'wrong', className: 'wrong' }, el('h2', { textContent: '出错的' }), WRONG.length || broke.length ? pair(WRONG.length > 0 && el('div', {}, el('h3', { textContent: '交题没有成' }), rows(heads(), WRONG.map(x => ({ name: x.name, nums: [x.v, ...(before ? [x.old] : [])] })))), broke.length > 0 && el('div', {}, el('h3', { textContent: '页面报错' }), el('ul', { className: 'broke' }, broke.map(x => el('li', {}, el('span', { textContent: `${x.people} 人　${DEV[x.dev] ?? x.dev}` }), el('code', { textContent: x.note })))))) : p('say two', '页面没有报错，交题也都成了。')))
}
function method() {
  const { now, fullFrom, win } = data
  return el('div', { className: 'fine' }, p('', '一个人怎么算：同一天、同一个网络地址、同一种手机，算一个人。只为了数当天有几个人，隔天就认不出来，再来算另一个人；不记姓名、学号和地址。同一个人换了网络会多算，几个人用同一个网络、同一款手机会少算。'),
    p('', now.own || now.bot ? `没算进来的：${[now.own && `自己人 ${now.own} 人`, now.bot && `机器人 ${now.bot} 个`].filter(Boolean).join('，')}。` : '', '登录过收件台的设备算自己人。', link(own ? '现在算上了，改回不算' : '把自己人也算上', () => { own = !own; load() })),
    fullFrom > win[0] && p('', `${clock(fullFrom)} 以前一次打开算一个人，也没有记看到哪一段、待了多久。`), p('', `${data.since ? `从 ${clock(data.since)} 起算。` : ''}链接上的记号跟着转发走：从推文进来的人再转给别人，点开的也算推文。`))
}

// ---- 取数、换一段 ----
function draw() {
  const body = $('#body'), W = body.clientWidth; if (!data || W < 200) return
  const some = data.now.people > 0
  $('#pick').replaceChildren(...Object.entries(RANGE).map(([k, t]) => el('button', { type: 'button', textContent: t, ariaPressed: String(k === range), onclick: () => { if (k === 'push' && !data.push) return settings(); range = k; history.replaceState(null, '', k === 'today' ? location.pathname : '?range=' + k); load() } }))); $('#now').textContent = `${hm(data.at)} 的数`
  body.replaceChildren(...full(some ? [hero(W > 900 ? W - 352 : W), todo(), hours(W), el('section', {}, pair(sources(), steps()), depth(W)), questions(W), rest(), method()] : [p('none', !data.first ? '还没有人来过。链接发出去以后，一分钟内这里就有数。' : range === 'push' && data.push > data.at ? `推文 ${clock(data.push)} 才发，到时候再来看。` : `${RANGE[range]}${range === 'today' || range === 'push' ? '还' : ''}没有人来过。`), todo(), questions(W), method()]))
}
let asking = 0, loaded = 0
async function load() {
  const mine = ++asking
  try {
    const r = await fetch(`${at}api/desk/data?range=${range}${own ? '&own=1' : ''}`); if (r.status === 401) return location.replace(at + 'desk?to=data')
    const v = await r.json(); if (!r.ok) throw Error(v.say); if (mine !== asking) return
    data = v; loaded = Date.now(); $('#wait').hidden = true; $('#page').hidden = false; $('#tip').hidden = true; draw()
  } catch (e) { if (data) say('没连上，过一分钟再试'); else $('#wait').textContent = /[\u4e00-\u9fff]/.test(e.message) ? e.message : '没连上，刷新再试一次。' }
}
function settings() {
  const show = ms => (ms ? new Date(ms + 288e5).toISOString().slice(0, 16) : ''), read = i => (i.value ? Date.parse(i.value + ':00+08:00') : 0), push = el('input', { type: 'datetime-local', value: show(data.push) }), since = el('input', { type: 'datetime-local', value: show(data.since) }), had = data.push
  const save = async e => { e.preventDefault(); try { const r = await fetch(at + 'api/desk/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ push: read(push), since: read(since) }) }), v = await r.json(); if (!r.ok) throw Error(v.say); if (v.push && v.push !== had) { range = 'push'; history.replaceState(null, '', '?range=push') } else if (!v.push && range === 'push') range = 'today'; d.close(); await load(); say('记下了，大家看到的都按这个算') } catch (x) { say(/[\u4e00-\u9fff]/.test(x.message) ? x.message : '没连上，再点一次') } }
  const d = el('dialog', { ariaLabel: '设置', onclose: () => d.remove() }, el('form', { onsubmit: save }, el('h2', { textContent: '设置' }), el('label', {}, '推文什么时候发的', push), el('label', {}, '从什么时候开始算', el('small', { textContent: '上线前后自己人试的那些，不算进来' }), since), el('div', { className: 'acts' }, el('button', { type: 'button', className: 'b', textContent: '取消', onclick: () => d.close() }), el('button', { className: 'b go', textContent: '保存' }))))
  document.body.append(d); d.showModal()
}
$('#set').onclick = settings
let wide = innerWidth; addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; draw() } })
// 一分钟取一次。整页一起换，地方没变，看不出闪；正开着设置的时候不动
const stale = () => !document.hidden && !$('dialog[open]') && Date.now() - loaded > 55000 && load()
load(); setInterval(stale, 60000); document.addEventListener('visibilitychange', stale)
