// 组委会的收件台。所有内容都用 textContent 放进页面，出题人写的字不会被当成代码。
import { fields, labels } from './form.js'
import { gifts, moments } from './gifts.js'
import { zoom } from './pics.js'
const $ = (s, e = document) => e.querySelector(s), el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(x => x != null && x !== false && x !== 0)); return e }
const time = ms => new Date(ms + 288e5).toISOString().slice(5, 16).replace('T', ' '), day = ms => time(ms).slice(0, 5)
const MARKS = ['看过', '入围', '待沟通', '重复', '不合适'], WHO = ['contact', 'role', 'department', 'email', 'phone', 'agent']
const DEV = { 'wx-ios': '微信 iPhone', 'wx-android': '微信安卓', ios: 'iPhone', android: '安卓', pc: '电脑', 'wx-pc': '电脑微信' }
// 等组委会动手的。值守程序在跑，就照它交来的单子（x.todo，为什么在 x.doubt）；没在跑，就是写完整了还没标记的、等着公开或者想挂到画廊的、图没看过的。赞够了该发纪念品的、看过又改了的，都算
const fresh = x => !x.mark && !x.lacking.length, asks = x => (x.hang && !x.hung && !x.shut) || (x.open && !x.opened && !x.open_why && x.held && !['还没有登录', '题面里提到还没发表，或不能公开'].includes(x.held)), unseen = x => !x.lacking.length && x.pics.some(p => !p.ok), due = x => (gifts.findLast(g => g.at <= x.share.likes)?.at ?? 0) > (x.given || 0)
const ONLY = Object.entries({ 全部: () => true, 等你处理: x => (data.duty ? x.todo.length > 0 : fresh(x) || asks(x) || unseen(x)) || due(x) || (x.changed.length > 0 && !x.lacking.length), 没看过: fresh, 等着公开: asks, 图没看过: unseen, 该发纪念品: due, 写了一半: x => x.lacking.length, 又改过: x => x.changed.length, ...Object.fromEntries(MARKS.map(m => [m, x => x.mark === m])), 已挂出: x => x.hung, 今天: x => day(x.made_at) === day(Date.now()), 写完整: x => !x.lacking.length })
const TOP = ['今天', '写完整']                                                 // 这两样点顶上的数字来筛，选中了才列在筛选条里
const one = $('#one'), toast = $('#say'), drafts = new Map()
let data, only = ONLY.some(([t]) => '#' + t === decodeURIComponent(location.hash)) ? decodeURIComponent(location.hash.slice(1)) : '全部', walk = [], leave = () => {}, saying
// 抽屉开着时，提示放进抽屉里，不然被它盖住
const say = t => { (one.open ? one : document.body).append(toast); toast.textContent = t; toast.hidden = false; clearTimeout(saying); saying = setTimeout(() => { toast.hidden = true }, 2600) }
async function api(method, path, body) {
  const raw = body instanceof Blob, r = await fetch('api/desk/' + path, { method, headers: body && !raw ? { 'content-type': 'application/json' } : {}, body: raw ? body : body && JSON.stringify(body) }).catch(() => { throw Error('网络断了') }), v = await r.json().catch(() => ({}))
  if (r.status === 401) { one.close(); $('#desk').hidden = true; $('#login').hidden = false; $('#thu').hidden = !v.sso; $('#key').focus() }
  if (!r.ok) throw Object.assign(Error(v.say || '服务器没有答话'), { status: r.status })
  return v
}
async function refresh() {
  data = await api('GET', 'list'); if (location.search === '?to=data') return location.replace('desk/data')      // 从数据那一页过来登录的，登好了送回去
  $('#login').hidden = true; $('#desk').hidden = false; draw()
  const no = Number(/^#(\d+)$/.exec(location.hash)?.[1]); if (no) { history.replaceState(null, '', location.pathname); walk = hits().map(x => x.no); show(no) }      // 别处给的链接 desk#12，直接打开那一道
}

// ---- 清单 ----
const tally = (list, f) => [...list.reduce((m, x) => m.set(f(x), (m.get(f(x)) || 0) + 1), new Map())], most = list => list.sort((a, b) => b[1] - a[1])
// 只写一个题号的，就找那一道；别的在全文里找，隔开的几个词都要有
function hits() {
  const q = $('#q').value.trim().toLowerCase(), no = Number(/^(?:第\s*|#)?(\d+)\s*题?$/.exec(q)?.[1]), list = data.list.filter(ONLY.find(([t]) => t === only)[1]), it = list.filter(x => x.no === no)
  return it.length ? it : list.filter(x => { const all = [x.mark, x.note, x.why, ...x.files.map(f => f.name), ...Object.values(x.form).flat()].join('\n').toLowerCase(); return q.split(/\s+/).every(w => all.includes(w)) })
}
function pick(t) { only = t; draw(); const bar = $('.tools'); if (bar.getBoundingClientRect().top <= 0) scrollTo(0, $('#list').getBoundingClientRect().top + scrollY - bar.offsetHeight) }
function draw() {
  const s = data.stats, list = data.list, n = Object.fromEntries(ONLY.map(([t, f]) => [t, list.filter(f).length])), bad = t => el('span', { className: 'bad', textContent: t }), last = new Date(s.close - 1 + 288e5)
  $('#state').replaceChildren(...[`${data.who}　${last.getUTCMonth() + 1} 月 ${last.getUTCDate()} 日截止`, s.pause && bad(`　现在停收：${s.pause}`), !s.mail.on && '　还没有接邮箱，提醒要自己发', s.mail.failing.length && bad(`　有 ${s.mail.waiting} 封信没发出去：${s.mail.failing[0].error}`),
    s.art.error && bad(`　配图卡住了，${s.art.waiting} 道在排队：${s.art.error}`), s.art.on && s.art.today >= s.art.daily && bad(`　今天的 ${s.art.daily} 张配图用完了`), s.fails && bad(`　一天内 ${s.fails} 人点了交但没交上（断网、填错都算）`),
    s.sso?.down > 0 && bad(`　清华登录一天内有 ${s.sso.down} 次连不上`), s.sso?.no > 2 && s.sso.no > s.sso.in && bad(`　清华登录一天内没成 ${s.sso.no} 次，成了 ${s.sso.in} 次${s.sso.why ? `，最近一次：${s.sso.why}` : ''}`),
    s.errors.length && bad(`　一天内有 ${s.errors.reduce((n, x) => n + x.n, 0)} 次页面报错，最多的一条：${s.errors[0].note}（${DEV[s.errors[0].dev] || s.errors[0].dev}）`)].filter(Boolean))
  const tile = (t, say) => el('button', { onclick: () => pick(t) }, el('b', { textContent: n[t] }), el('span', { className: 'two', textContent: say }))
  $('#sums').replaceChildren(tile('今天', '今天交的'), tile('写完整', '写完整的'), tile('等你处理', '等你处理'))
  const units = most(tally(list, x => x.form.department)), people = most(tally([...new Map(list.map(x => [x.email, x])).values()], x => x.form.role))
  $('#facts').replaceChildren(...Object.entries({ 一共: `记下 ${list.length} 道，写了一半 ${n.写了一半} 道${s.out ? `，撤回 ${s.out} 道` : ''}`, 每天: tally(list, x => day(x.made_at)).slice(0, 7).map(([k, n]) => `${k} ${n} 道`).join('　'), 出题人: people.map(([k, n]) => `${k} ${n} 位`).join('　'), 院系: `${units.length} 个：${units.slice(0, 5).map(([k, n]) => `${k} ${n}`).join('　')}${units.length > 5 ? '……' : ''}` }).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]))
  $('#group').textContent = s.group ? '换群二维码' : '放群二维码'; $('#wx').textContent = s.wx ? '换联系微信码' : '放联系微信码'
  $('#only').replaceChildren(...ONLY.filter(([t]) => t === only || (n[t] && !TOP.includes(t))).map(([t]) => el('button', { className: 'b s' + (t === only ? ' on' : ''), ariaPressed: String(t === only), textContent: `${t} ${n[t]}`, onclick: () => pick(t) })))
  const hit = hits(), whole = hit.filter(x => !x.lacking.length)
  $('#judges').textContent = `评委表 ${whole.length} 道`; $('#judges').href = 'api/desk/judges.csv?no=' + whole.map(x => x.no).join()
  const held = document.activeElement.dataset.no                                // 正停在哪一行，重画以后还停在那一行
  $('#list').replaceChildren(...hit.map(row), hit.length ? '' : el('p', { className: 'two', textContent: '没有符合的题目。', style: 'padding:24px 0' }))
  if (held && !one.open) $(`.row[data-no="${held}"]`)?.focus({ preventScroll: true })
}
function row(x) {
  const tag = (t, hot) => el('span', { className: 'tag' + (hot ? ' hot' : ''), textContent: t }), hot = t => el('span', { className: 'hot', textContent: '　' + t })
  const b = el('button', { className: 'row' + (String(x.no) === one.dataset.no ? ' here' : ''), onclick: () => { walk = hits().map(x => x.no); show(x.no) } }, el('span', { className: 'n', textContent: x.no }), el('b', { textContent: x.form.title }),
    el('span', { className: 'tags' }, ...(data.duty ? x.todo.map(t => tag(t, true)) : [asks(x) && tag(x.hang && !x.hung && !x.shut ? '想挂到画廊' : '等着公开', true)]), due(x) && tag('该发纪念品', true), x.mark && tag(`${x.mark}${x.mark_by ? ` ${x.mark_by}` : ''}`)),
    el('p', { className: 'two' }, [`${x.form.contact} ${x.form.role}`, x.form.department, time(x.made_at), x.files.length && `附件 ${x.files.length} 份`, x.share.likes && `${x.share.likes} 个赞`, x.share.brought && `带来 ${x.share.brought} 道`, x.nudged && `${day(x.nudged)} 复制过提醒`].filter(Boolean).join('　'), x.lacking.length && hot(`还差 ${x.lacking.join('、')}`), x.changed.length && hot('看过以后又改过')))
  b.dataset.no = x.no; return b
}

// ---- 一道题 ----
// 抽屉里的一块自己画自己：点完只重画这一块，写到一半的备注不会丢。焦点也留在原来那个按钮上，标完接着按 → 才翻得动
const part = paint => { const box = el('div'), again = () => { const on = box.contains(document.activeElement) && document.activeElement.textContent; box.replaceChildren(...[paint(again)].flat().filter(Boolean)); if (on !== false) ([...box.querySelectorAll('button')].find(b => b.textContent === on) || one).focus({ preventScroll: true }) }; again(); return box }
// 带上清单是几点取的：这中间出题人改过，就取来新的让人再看一遍
// 做完哪一样，单子上就划掉哪一样，和服务端一样
const DID = { open: ['看能不能公开', '看要不要收回'], pics: ['看图'], hang: ['看卡面'], reply: ['读了回一条'] }
const send = async (x, path, body, again, done) => { try { Object.assign(x, await api('POST', path, { no: x.no, seen: data.now, ...body })); x.todo = body.mark ? [] : x.todo.filter(t => body.drop || !DID[path]?.includes(t)); again(); draw(); if (done) say(done); return true } catch (e) { if (e.status === 409) await anew(x.no); say(e.message) } }
const anew = no => refresh().then(() => show(no), e => say(e.message))
// 点两下才算，免得误点：第一下先问一声，四秒不理就变回来
const twice = (text, ask, go) => { const b = el('button', { className: 'b s', textContent: text, onclick: () => { if (b.textContent === ask) return go(); b.textContent = ask; b.classList.add('on'); setTimeout(() => { b.textContent = text; b.classList.remove('on') }, 4000) } }); return b }
const list = form => fields.filter(f => form[f.key]?.length).flatMap(f => [el('dt', { textContent: labels[f.key] }), el('dd', { textContent: [form[f.key]].flat().join('、') })])
// walk 是打开时这个筛选里的题号：标完以后它就不在筛选里了，上一道、下一道仍按这个顺序走
const step = k => { const to = walk[walk.indexOf(Number(one.dataset.no)) + k]; if (to) { leave(); show(to) } }
function show(no) {
  const x = data.list.find(x => x.no === no); if (!x) { one.close(); return say('这道题已经撤回了') }
  const at = walk.indexOf(no), go = (t, k) => el('button', { className: 'b s', textContent: t, disabled: !walk[at + k], onclick: () => step(k) })
  const marks = part(again => [el('div', { className: 'acts' }, ...MARKS.map(m => el('button', { className: 'b s' + (x.mark === m ? ' on' : ''), textContent: m, ariaPressed: String(x.mark === m), onclick: async () => { if (await send(x, 'mark', { mark: x.mark === m && !x.changed.length ? '' : m }, again, '记下了') && x.changed.length) { await anew(no); say('出题人刚改过，这是新的') } } }))),
    x.changed.length ? el('p', { className: 'two hot', textContent: `看过以后又改过：${x.changed.join('、')}。再点「${x.mark}」算重新看过。` }) : x.mark && x.mark_by && el('p', { className: 'two', textContent: `${x.mark_by} ${time(x.mark_at)} 标的` })])
  const note = el('textarea', { rows: 2, value: x.note, maxLength: 1000, placeholder: '备注，只有组委会看得到' })
  note.onchange = leave = async () => { const was = x.note; if (note.value === was) return; x.note = note.value; if (!await send(x, 'mark', { note: note.value }, () => {}, '备注记下了')) x.note = was }
  // 写了一半的：一段能直接发给本人的话，里面有他自己的链接。取一次记一次
  const nudge = x.lacking.length && part(again => {
    const box = x.said && el('textarea', { rows: 11, readOnly: true, value: x.said }), copy = async () => { const t = $('textarea[readonly]', one); t.select(); const ok = await (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(() => true, () => document.execCommand('copy')); say(ok ? '复制好了，可以发给出题人了' : '没有复制成功，长按下面这段话复制') }
    return [el('dl', {}, el('dt', { textContent: '还差' }), el('dd', { textContent: x.lacking.join('、') })), el('div', { className: 'acts', style: 'margin-top:8px;align-items:center' }, el('button', { className: 'b go', textContent: '复制提醒的话', onclick: async () => { if (x.said || await send(x, 'nudge', {}, () => {})) { again(); copy() } } }), x.nudged && el('span', { className: 'two', textContent: `上次复制是 ${time(x.nudged)}` })), box]
  })
  // 公开展示：写完整的自动放出去，程序筛出来的留在这里等人看。公开的就是下面这几栏，一个字不多
  const open = x.open && !x.lacking.length && part(again => {
    const no = e => { const why = el('input', { required: true, maxLength: 100, placeholder: '写一句原因，出题人看得到' }); e.target.parentNode.replaceWith(el('form', { className: 'acts', style: 'margin-top:10px', onsubmit: e => { e.preventDefault(); send(x, 'open', { on: false, why: why.value }, again, '记下了，出题人打开自己的题就看得到') } }, why, el('button', { className: 'b go', textContent: x.opened ? '收回来' : '不放' }))); why.focus() }
    const row = (k, name) => x.form[k]?.length ? [el('dt', { textContent: name }), el('dd', { textContent: [x.form[k]].flat().join('、') })] : []
    return el('details', { open: !x.opened, style: 'margin-top:16px' }, el('summary', { textContent: x.opened ? '题目已经公开展示，校外也看得到' : x.open_why ? `没有公开：${x.open_why}` : x.held === '还没有登录' ? '还没公开：出题人没有登录，不知道是谁交的' : `还没公开：${x.held}` }), el('dl', {}, ...['title', 'problem', 'domain', 'stuck', 'tried', 'share', 'data', 'compute', 'goal', 'verify', 'method', 'cycle', 'department', 'role'].flatMap(k => row(k, labels[k]))), el('p', { className: 'two', textContent: '只有上面这几栏，没有名字、邮箱和附件。请看有没有涉密、他人隐私或没授权的内容。' }),
      el('div', { className: 'acts', style: 'margin-top:10px' }, !x.opened && el('button', { className: 'b go', textContent: '看过了，放出去', onclick: () => send(x, 'open', { on: true }, again, '放出去了，十分钟内看得到') }), !x.open_why && el('button', { className: 'b', textContent: x.opened ? '收回来' : '不放', onclick: no })))
  })
  // 写在各栏里的图：题面自动公开，图要人看过才跟着出来。点开看大图
  const shots = x.pics.length && part(again => {
    const left = x.pics.filter(p => !p.ok), go = (ids, ok, done) => send(x, 'pics', { ids, ok }, again, done)
    return el('div', { className: 'shots' }, el('p', { className: left.length ? 'two hot' : 'two', textContent: left.length ? `题面里有 ${left.length} 张图没看过，看过了才跟着题面公开。请看有没有人脸、证件、涉密或没授权的内容。` : '题面里的图都看过了，跟着题面公开。' }),
      el('div', { className: 'shot-row' }, ...x.pics.map((p, i) => el('figure', {}, el('button', { type: 'button', ariaLabel: '看大图', onclick: () => zoom(x.pics, i) }, el('img', { src: p.src, alt: p.say, loading: 'lazy' })), el('figcaption', { textContent: labels[p.field] + (p.say ? `：${p.say}` : '') }), p.ok && el('button', { className: 'b s', textContent: '不公开', onclick: () => go([p.id], false, '收回来了，只有出题人和组委会看得到') })))),
      left.length > 0 && el('div', { className: 'acts' }, el('button', { className: 'b go', textContent: `看过了，${left.length > 1 ? `这 ${left.length} 张` : '这张'}可以公开`, onclick: () => go(left.map(p => p.id), true, '记下了，跟着题面一起公开') })))
  })
  // 画廊：出题人自己点过“挂出去”才有这一块。不挂、拿下来都要写一句原因，他在自己那一页看得到
  const hang = x.hang && part(again => {
    const no = e => { const why = el('input', { required: true, maxLength: 100, placeholder: '写一句原因，出题人看得到' }); e.target.parentNode.replaceWith(el('form', { onsubmit: e => { e.preventDefault(); send(x, 'hang', { on: false, why: why.value }, again, '记下了，出题人打开自己的题就看得到') } }, why, el('button', { className: 'b go', textContent: x.hung ? '拿下来' : '不挂' }))); why.focus() }
    return el('div', { className: 'hang' }, el('img', { src: x.hang, alt: '卡面' }), el('div', {}, el('p', { className: 'two', textContent: x.shut ? `没有挂出来：${x.why}。出题人再点一次「挂出去」，会重新排进来。` : `${x.hung ? '已经挂在首页的画廊里' : x.opened && x.shut === null ? '题目公开了，首页的画廊里已经有，先画着月亮；出题人想换上这张图' : '出题人想挂到首页的画廊里'}，看得到题目、这张图和院系，没有名字。` }), x.opened && el('p', { className: 'two', textContent: x.shut ? '画廊和榜上没有它，问题广场里还有；要整道收回，用上面那一块。' : `点「${x.hung ? '拿下来' : '不挂'}」，画廊和榜上就没有它了，问题广场里还有；要整道收回，用上面那一块。` }),
      el('div', { className: 'acts' }, !x.hung && el('button', { className: x.shut ? 'b' : 'b go', textContent: x.shut ? '还是挂出来' : '看过了，挂出来', onclick: () => send(x, 'hang', { on: true }, again, '挂出来了，首页的画廊里看得到') }), !x.shut && el('button', { className: 'b', textContent: x.hung ? '拿下来' : '不挂', onclick: no }))))
  })
  const gift = !x.lacking.length && part(again => {
    const line = (why, name, got, on, off) => el('dd', { className: 'gift' }, `${why}：${name}${got ? '，已发' : ''}`, got ? el('button', { className: 'b s', textContent: '撤回', onclick: () => send(x, 'gift', off, again, '撤回了') }) : twice('记为已发', '确定已发？', () => send(x, 'gift', on, again, '记下了')))
    const got = gifts.filter(g => g.at <= x.share.likes).map(g => line(`网站上满 ${g.at} 个赞`, g.name, (x.given || 0) >= g.at, { at: g.at }, { at: gifts[gifts.indexOf(g) - 1]?.at ?? 0 })), shown = moments && line(`朋友圈截图满 ${moments.at} 个赞`, moments.name, x.moments, { moments: true }, { moments: false })
    return (got.length || shown) && el('dl', {}, el('dt', { textContent: `纪念品，网站上现在 ${x.share.likes} 个赞${x.share.likes ? `，${[x.share.known && `登录的人点了 ${x.share.known} 个`, x.share.nets && `没登录的来自 ${x.share.nets} 处网络，最多的一处点了 ${x.share.most} 个`].filter(Boolean).join('；')}` : ''}` }), ...got, shown)
  })
  const art = part(again => { const b = (t, what) => el('button', { className: 'b s', textContent: t, onclick: async () => { try { x.art = await api('POST', 'art', { no, do: what }); again() } catch (e) { say(e.message) } } }); return [x.art.src && el('img', { className: 'art', src: x.art.src, alt: '配图' }), data.stats.art.on && !x.lacking.length && el('div', { className: 'acts', style: 'margin-top:8px' }, x.art.making || x.art.later ? el('span', { className: 'two', textContent: '正在画' }) : b(x.art.src ? '重画' : '配一张图', 'again'), x.art.src && b('不用这张图', 'off'))] })
  // 回复：写给出题人看的。写了没发的先留着，翻过去再翻回来还在；撤掉小助手写的那条，它的话放进框里，改了再发
  const box = part(again => {
    const t = el('textarea', { rows: 2, maxLength: 1000, value: drafts.get(no) ?? '', placeholder: '写给出题人的回复，他打开自己的题就看得到' }); t.oninput = () => drafts.set(no, t.value)
    return [...x.replies.map(r => el('div', { className: 'said' }, el('p', { className: 'two' }, `${r.who}　${time(r.at)}　${r.seen ? `出题人 ${time(r.seen)} 看过` : '出题人还没看'}`, twice('撤掉', '确定撤掉？', () => { if (r.who === '小助手' && !drafts.get(no)) drafts.set(no, r.text); send(x, 'reply', { drop: r.id }, again, '撤掉了，出题人那边也没有了') })), el('p', { textContent: r.text }))),
      t, el('div', { className: 'acts', style: 'margin-top:8px' }, el('button', { className: 'b', textContent: '回复出题人', onclick: () => t.value.trim() ? send(x, 'reply', { text: t.value }, () => { drafts.delete(no); again() }, data.stats.mail.on ? '回复了，十分钟后也寄一封信给他' : '回复了，出题人打开自己的题就看得到') : t.focus() }))]
  })
  // 要做的那一样排在最前面；公开那一块摆着题面的时候，下面不再摆一遍
  const twiceShown = open && !x.opened ? ['title', 'problem', 'domain', 'stuck', 'tried', 'share', 'data', 'compute', 'goal', 'verify', 'method', 'cycle'] : ['title'], text = el('dl', {}, ...list(Object.fromEntries(Object.entries(x.form).filter(([k]) => !twiceShown.includes(k) && !WHO.includes(k)))))
  const by = { 看能不能公开: [open], 看要不要收回: [open], 看图: [shots], 看卡面: [hang], 读了回一条: [text, box] }, first = [...new Set(x.todo.flatMap(t => by[t] ?? []))], rest = (...l) => l.filter(e => !first.includes(e))
  const old = x.version > 1 && part(again => x.old ? x.old.slice(1).map(v => el('details', {}, el('summary', { textContent: `第 ${v.v} 版　${time(v.at)}` }), el('dl', {}, ...list(v.form)))) : el('button', { className: 'b s', style: 'margin-top:22px', textContent: `看以前的 ${x.version - 1} 版`, onclick: async () => { try { x.old = await api('GET', 'versions?no=' + no); again() } catch (e) { say(e.message) } } }))
  one.dataset.no = no
  one.replaceChildren(el('div', { className: 'one' }, el('div', { className: 'bar' }, el('div', { className: 'acts' }, go('上一道', -1), go('下一道', 1), el('span', { className: 'two', textContent: `${at + 1} / ${walk.length}` }), el('button', { className: 'b s', textContent: '关上', onclick: () => one.close() })), marks),
    el('h2', { textContent: x.form.title }), el('p', { className: 'two', textContent: `第 ${no} 题　${time(x.made_at)}${x.from ? `　从${x.from}的链接来` : ''}` }), el('p', {}, `${x.form.contact}　${x.form.role}　${x.form.department}　`, el('a', { href: 'mailto:' + x.form.email, textContent: x.form.email }), x.email_ok ? '（已确认）' : '', x.form.phone ? `　${x.form.phone}` : '', x.form.agent ? `　代交：${x.form.agent}` : '', x.sso ? `　登录的人学工号 ${x.sso}` : ''),
    x.todo.length > 0 && el('p', { className: 'ask' }, el('b', { textContent: x.todo.join('、') }), x.doubt), ...first, note, ...rest(box, nudge, open, shots, hang), due(x) && gift, x.files.length && el('dl', {}, el('dt', { textContent: '附件（来自出题人，打开前先查毒）' }), ...x.files.map(f => el('dd', {}, el('a', { href: 'api/desk/file?id=' + f.id, textContent: `${f.name}　${Math.ceil(f.size / 1024)} KB` })))),
    ...rest(text), !due(x) && gift, art, old))
  if (!one.open) one.showModal()
  one.scrollTop = 0; one.focus()
}
one.onclick = e => { if (e.target === one) one.close() }
one.onkeydown = e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k && !/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) step(k) }
// 关上以后回到清单里刚才那一行；它不在这个筛选里了，就停在后面最近的一行
one.onclose = () => { leave(); if (!data) return; draw(); const at = walk.indexOf(Number(one.dataset.no)), b = [...walk.slice(at), ...walk.slice(0, at).reverse()].map(no => $(`.row[data-no="${no}"]`)).find(Boolean); b?.scrollIntoView({ block: 'nearest' }); b?.focus({ preventScroll: true }) }

$('#login').onsubmit = async e => { e.preventDefault(); try { await api('POST', 'login', { key: $('#key').value }); $('#key').value = ''; $('#no').textContent = ''; await refresh() } catch (x) { $('#no').textContent = x.message } }
$('#again').onclick = () => refresh().then(() => say('是最新的了'), e => say(e.message))
let typed = ''; $('#q').oninput = e => { if (!typed && e.target.value) only = '全部'; typed = e.target.value; draw() }      // 一开始搜，就在全部里搜
for (const i of document.querySelectorAll('.b input[type=file]')) i.onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { await api('POST', i.dataset.to ? 'group?to=' + i.dataset.to : 'group', f); await refresh(); say('换好了，首页马上看得到') } catch (x) { say(x.message) } }
// 一分钟取一次新的。正开着一道、正在搜、已经往下翻的时候不动，免得眼前的跳走
refresh().catch(() => {}); setInterval(() => { if (!document.hidden && data && !one.open && !$('#q').value && $('.tools').getBoundingClientRect().top > 0) refresh().catch(() => {}) }, 60000)
