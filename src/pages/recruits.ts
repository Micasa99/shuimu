// 招募与合作：找队友、合作者，或帮忙复核的人。替团队和项目招的，通过申请就直接加进去。
import * as core from '../core.ts'
import { fail, type User } from '../core.ts'
import { contestById, contests } from '../contests.ts'
import { trying } from '../demo.ts'
import { form, redirect, type Ctx, type Router } from '../http.ts'
import { hrefOf, picture, problemById, problemsFor, readsProblem } from '../library.ts'
import { mark } from '../parts.ts'
import { identities, isCampus, person, shownNames, unitName, who } from '../people.ts'
import { apply, applicationsTo, closeRecruit, createRecruit, decide, KINDS, myApplication, recruitById, recruitRows, recruitsWhere, runs, wantsOf, withdrawApplication, type Kind, type Recruit } from '../recruit.ts'
import { ago, avatar, blankslate, flash, html, icon, markdown, raw } from '../render.ts'
import { page, said } from '../shell.ts'
import { mine, spaceByName, sees } from '../spaces.ts'
import { or } from './account.ts'
import { ownWords, plazaTop } from './plaza.ts'
import { none } from './repo.ts'

const SAY: Record<Kind, [string, string]> = {
  project: ['一起做一个项目', '这个项目要弄明白什么，做到哪了，需要什么样的人，每周大概花多少时间。'], contest: ['比赛组队', '想做哪道题，现在几个人，还缺什么样的人，打算什么时候碰头。'],
  mentor: ['找导师与合作', '在做什么，走到哪一步，想请对方帮哪方面的忙。'], verify: ['求验证或数据', '什么结果需要谁来验，或者需要什么数据、样本、仪器，能给对方什么。'], skill: ['我能帮忙', '会什么、做过什么、想参与哪类问题，每周有多少时间。'] }

async function list(c: Ctx) {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, q = c.url.searchParams, kind = q.get('kind') ?? '', word = (q.get('q') ?? '').trim().slice(0, 60), own = !!u && q.get('mine') === '1', like = `%${word}%`
  const rows = await recruitsWhere(`${own ? 'r.author_id = ?' : "r.state = 'open'"}${kind in KINDS ? ' AND r.kind = ?' : ''}${word ? ' AND (r.title ILIKE ? OR r.body ILIKE ? OR r.wants ILIKE ? OR p.title ILIKE ?)' : ''} ORDER BY r.id DESC LIMIT 100`, ...(own ? [u!.id] : []), ...(kind in KINDS ? [kind] : []), ...(word ? [like, like, like, like] : []))
  const applied = u ? await recruitsWhere("r.id IN (SELECT recruit_id FROM recruit_applications WHERE user_id = ? AND state <> 'withdrawn') ORDER BY r.id DESC LIMIT 8", u.id) : [], to = (k: string) => `/recruits${k ? `?kind=${k}` : ''}`
  const main = html`<form class="filter" action="/recruits" data-auto>${kind ? html`<input type="hidden" name="kind" value="${kind}">` : ''}<input type="search" name="q" value="${word}" placeholder="按方向、技能或问题找" aria-label="搜索招募"></form>
      <nav class="chips" aria-label="类型"><a href="${to('')}"${!kind && !own ? raw(' aria-current="page"') : ''}>全部</a>${Object.entries(KINDS).map(([k, l]) => html`<a href="${to(k)}"${k === kind ? raw(' aria-current="page"') : ''}>${l}</a>`)}${u ? html`<a href="/recruits?mine=1"${own ? raw(' aria-current="page"') : ''}>我发布的</a>` : ''}</nav>
      ${await recruitRows(rows)}${rows.length ? '' : blankslate('person-add', word || kind || own ? '没有符合的招募' : '还没有招募', html`写清要做什么、需要什么样的人，就能发一条。${u ? '' : html`先<a class="link" href="/login?next=/recruits/new">登录</a>。`}`)}`,
    aside = html`${applied.length ? html`<div><h3>我申请过的</h3>${applied.map(r => html`<p style="margin-bottom:8px"><a class="t" style="font-size:14.5px" href="/recruits/${r.id}">${r.title}</a></p>`)}</div>` : ''}<div><h3>怎样写容易找到人</h3><ul class="qa"><li><b>先说问题</b>要弄明白什么，一句话让别的院系的人也看得懂。</li><li><b>再说缺什么</b>具体到一件事，例如「会做有限元」「能提供井场数据」。</li><li><b>说清投入</b>每周多久，到什么时候，成果怎样署名。</li></ul></div>`
  if (u && trying(c, 'plaza') === 'one') { const { here, top } = await plazaTop(c, 'recruits', '找队友、合作者，或帮忙复核结果的人')
    return page(c, { title: '招募 · 交流广场', ...here, fill: true, body: html`<div class="room plaza">${top}<div class="stream"><div>${main}</div></div><aside class="aside plaza-side"><a class="btn primary full" style="margin:0" href="/recruits/new">${icon('plus', '', 16)}发一条招募</a>${aside}</aside></div>` }) }
  await page(c, { title: '招募与合作', nav: 'recruits', desc: '找队友、合作者，或帮忙复核结果的人。', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>招募与合作</h1><p>找队友、合作者，或帮忙复核结果的人。先聊聊也行，去<a class="link" href="/plaza">交流广场</a>。</p></div><a class="btn primary" href="/recruits/new">${icon('plus', '', 16)}发一条招募</a></div>
    <div class="split"><div>${main}</div><aside class="aside">${aside}</aside></div></div>` })
}

async function newPage(c: Ctx, f = new URLSearchParams(), why = '', status = 200) {
  const u = person(c), q = c.url.searchParams, get = (k: string, d = '') => f.get(k) ?? q.get(k) ?? d, [spaces, open, campus, words] = await Promise.all([mine(u, "m.role = 'admin' AND s.kind IN ('team', 'project')"), contests(), isCampus(u), ownWords(u, Number(get('message')) || 0)])
  if (!campus && !spaces.length && !core.isAdmin(u)) return page(c, { title: '发一条招募', nav: 'recruits', body: html`<div class="wrap mid">${blankslate('person-add', '发布招募需要校内身份', html`在校的话，先<a class="link" href="/settings/account">绑定清华邮箱</a>。校外合作者可以由所在项目的负责人发布，也可以直接申请别人的招募。`)}</div>` })
  const s = get('space') ? await spaceByName(get('space')) : undefined, given = get('problem') || (s?.kind === 'project' ? (await problemsFor(u, 'p.id IN (SELECT problem FROM project_problems WHERE org_id = ?) LIMIT 1', s.org_id))[0]?.id ?? '' : ''), p = given ? await problemById(given) : undefined, from = p && await readsProblem(u, p) ? p : undefined
  const kind = (get('kind') || (get('contest') ? 'contest' : s?.kind === 'team' ? 'mentor' : 'project')) as Kind
  await page(c, { title: '发一条招募', nav: 'recruits', private: true, status, body: html`<div class="wrap"><div class="head"><div class="grow"><h1>发一条招募</h1><p>全站都能看到。有人申请时你会收到提醒。</p></div></div><div class="split"><div>${why ? flash(why, 'error') : ''}<form class="stack" method="post">${from ? html`<input type="hidden" name="problem" value="${from.id}"><div class="note">${icon('planet', '', 17)}<span>关于「<a class="link" href="${hrefOf(from)}">${from.title}</a>」</span></div>` : ''}${words ? html`<input type="hidden" name="message" value="${words.id}"><div class="note">${icon('messages-square', '', 17)}<span>从你在<a class="link" href="${words.href}">广场</a>说的话开始写，发布以后那句话下面会带上这条招募</span></div>` : ''}
      <fieldset><legend>类型</legend><div class="opts">${Object.entries(SAY).map(([k, [l, small]]) => html`<label><input type="radio" name="kind" value="${k}"${k === kind ? raw(' checked') : ''}><span>${l}<small>${small}</small></span></label>`)}</div></fieldset>
      <label class="f">标题<input name="title" value="${get('title', from ? `一起做「${from.title}」` : '')}" maxlength="80" placeholder="例如：找一位会做信号处理的同学，一起看桥梁视频" required></label>
      <label class="f">说明<textarea name="body" rows="8" required>${get('body', words?.text ?? '')}</textarea><small>写进展、分工和时间安排。项目里还不公开的内容不要写在这里。</small></label>
      <label class="f"><span>需要什么 <em>选填，用顿号分开</em></span><input name="wants" value="${get('wants')}" maxlength="200" placeholder="例如：信号处理、有限元、井场数据"></label>
      <div class="cols">${spaces.length ? html`<label class="f">替谁招<select name="space"><option value="">我个人</option>${spaces.map(x => html`<option value="${x.name}"${x.name === get('space') ? raw(' selected') : ''}>${x.title}</option>`)}</select><small>替项目或团队招，通过申请的人会直接加入。它的名称会一起公开</small></label>` : ''}
        ${open.length ? html`<label class="f">关联比赛<select name="contest"><option value="">不关联</option>${open.map(x => html`<option value="${x.id}"${x.id === get('contest') ? raw(' selected') : ''}>${x.title}</option>`)}</select></label>` : ''}</div>
      <div class="form-end"><button class="btn primary lg">发布</button></div></form></div><aside class="aside"><div><h3>发布以后</h3><ol class="plain"><li>有人申请，会出现在你首页的「等你处理」。</li><li>看过介绍再决定，合适就通过。</li><li>人找齐了，把招募结束掉。</li></ol></div></aside></div></div>` })
}

async function one(c: Ctx) { const r = await recruitById(Number(c.p.id)); return r ?? fail(404, 'Page not found.') }
async function show(c: Ctx, r: Recruit, why = '', status = 200) {
  const u: User | null = c.user?.kind === 'human' && !c.viaToken ? c.user : null, run = await runs(u, r), [apps, my, p, x, s, ids] = await Promise.all([run ? applicationsTo(r) : [], u ? myApplication(u, r) : undefined, r.problem ? problemById(r.problem) : undefined, r.contest ? contestById(r.contest) : undefined, r.space ? spaceByName(r.space) : undefined, identities([r.author_id])])
  const shown = await shownNames([r.author, ...apps.map(a => a.login)]), at = await identities(apps.map(a => a.user_id)), seeP = p && await readsProblem(u, p) ? p : undefined, inside = !!u && !!r.org_id && !!await core.roleIn(u, r.org_id), open = !!s && await sees(u, s)
  await page(c, { title: r.title, nav: 'recruits', status, desc: r.body.slice(0, 120), body: html`<div class="wrap"><div class="crumb"><a href="/recruits">招募与合作</a><span class="c-quiet">/</span><a href="/recruits?kind=${r.kind}">${KINDS[r.kind]}</a>${run ? html`<div class="acts"><form method="post" action="/recruits/${r.id}/close"><button class="btn sm" name="open" value="${r.state === 'open' ? '' : '1'}">${r.state === 'open' ? '结束招募' : '重新打开'}</button></form></div>` : ''}</div>
    <div class="split"><div>${why ? flash(why, 'error') : ''}<div class="thread-head"><h1>${r.title}</h1><p class="metas" style="margin-top:8px">${who(r.author, shown, 24)}<span>${ids.get(r.author_id) ?? ''}</span><span>${ago(r.created_at)}</span>${r.state === 'closed' ? html`<span class="tag">已结束</span>` : ''}</p></div>
      ${markdown(r.body)}${wantsOf(r).length ? html`<p class="facts-line" style="margin-top:20px"><span>需要</span>${wantsOf(r).map(w => html`<span class="tag brand">${w}</span>`)}</p>` : ''}
      ${run ? html`<section><div class="bar"><h2>申请<span class="count">${apps.length}</span></h2></div>${apps.map(a => html`<div class="row top"><a href="/${a.login}">${avatar(a.login, 34)}</a><div class="grow"><a class="t" href="/${a.login}">${shown(a.login)}</a> <span class="meta">${at.get(a.user_id) ?? ''}</span><p>${a.body}</p><p class="meta">${ago(a.created_at)}</p></div>${a.state === 'pending' ? html`<form class="acts" method="post" action="/recruits/${r.id}/decide"><input type="hidden" name="id" value="${a.id}"><button class="btn sm primary" name="yes" value="1">通过</button><button class="btn sm" name="yes" value="0">婉拒</button></form>` : html`<span class="tag ${a.state === 'accepted' ? 'ok' : ''}">${a.state === 'accepted' ? '已通过' : '已婉拒'}</span>${a.state === 'accepted' ? html`<a class="btn sm" href="/messages/${a.login}">和 TA 说一声</a>` : ''}`}</div>`)}${apps.length ? '' : none(html`还没有人申请。把这一页的地址发到班级群、课题组群里。`)}</section>` : ''}</div>
    <aside class="aside">${run || inside ? '' : html`<div class="invite-box"><h3>${my && my.state !== 'withdrawn' ? '你的申请' : '申请加入'}</h3>${!u ? html`<p class="meta">登录以后就能申请。</p><a class="btn primary full" href="/login?next=/recruits/${r.id}">登录</a>`
      : my?.state === 'accepted' ? html`<p class="meta" style="margin-bottom:12px">已经通过${s ? `，你在「${s.title}」里了` : ''}。和${shown(r.author)}说一声，约个时间。</p>${s ? html`<a class="btn primary full" href="/${s.name}">去${s.title}</a>` : ''}<a class="btn${s ? '' : ' primary'} full"${s ? raw(' style="margin-top:9px"') : ''} href="/messages/${r.author}">给${shown(r.author)}发消息</a>` : my?.state === 'pending' ? html`<p>${my.body}</p><p class="meta">等对方回复，结果会提醒你。</p><form method="post" action="/recruits/${r.id}/withdraw"><button class="btn sm">撤回申请</button></form>`
      : r.state !== 'open' ? html`<p class="meta">这条招募已经结束。</p>` : html`${my?.state === 'declined' ? html`<p class="meta">上次没有通过，可以补充后再申请一次。</p>` : ''}<form class="stack tight" method="post" action="/recruits/${r.id}/apply"><textarea name="body" rows="4" placeholder="你是谁，做过什么，想参与哪部分" aria-label="自我介绍" required></textarea><button class="btn primary full">发出申请</button></form>${s ? html`<p class="meta" style="margin:10px 0 0">通过后会加入「${s.title}」。</p>` : ''}`}</div>`}
      ${s ? html`<div><h3>替谁招</h3><div class="lead-row">${open ? html`<a href="/${s.name}">${mark(s, 32)}</a>` : mark(s, 32)}<div>${open ? html`<a class="t" href="/${s.name}">${s.title}</a>` : html`<b class="t">${s.title}</b>`}${!open ? html`<small>项目内容只有成员看得到</small>` : s.line ? html`<small>${s.line}</small>` : ''}</div></div></div>` : ''}${seeP ? html`<div><h3>关于哪个问题</h3><a class="pick" href="${hrefOf(seeP)}">${picture(seeP.cover, 46)}<span><b>${seeP.title}</b><small>${unitName(seeP.unit)}</small></span></a></div>` : ''}${x ? html`<div><h3>比赛</h3><p><a class="t" style="font-size:14.5px" href="/activities/${x.id}">${x.title}</a></p></div>` : ''}
      <div><h3>转给别人</h3><button class="btn sm" type="button" data-copy="${c.origin}/recruits/${r.id}">${icon('link', '', 14)}复制地址</button></div></aside></div></div>` })
}

export function recruitRoutes(r: Router) {
  r.on('GET', '/recruits', list)
  r.on('GET', '/recruits/new', c => newPage(c))
  r.on('POST', '/recruits/new', async c => { const u = person(c), f = await form(c), g = (k: string) => f.get(k) ?? ''
    await or(async () => { const id = await createRecruit(u, { kind: g('kind'), title: g('title'), body: g('body'), wants: g('wants'), space: g('space'), problem: g('problem'), contest: g('contest'), message: (await ownWords(u, Number(g('message')) || 0))?.id }); said(c, '发布了。把这一页转到群里，有人申请会提醒你。'); redirect(c, `/recruits/${id}`) }, (why, st) => newPage(c, f, why, st)) })
  r.on('GET', '/recruits/:id', async c => show(c, await one(c)))
  const act = (path: string, f: (u: User, x: Recruit, f: URLSearchParams) => Promise<unknown>, says: (x: Recruit, f: URLSearchParams) => string) => r.on('POST', `/recruits/:id/${path}`, async c => { const x = await one(c), u = person(c), q = await form(c); await or(async () => { await f(u, x, q); said(c, says(x, q)); redirect(c, `/recruits/${x.id}`) }, async (why, st) => show(c, (await recruitById(x.id))!, why, st)) })
  act('apply', (u, x, f) => apply(u, x, f.get('body') ?? ''), () => '申请发出去了，有答复会提醒你。')
  act('withdraw', (u, x) => withdrawApplication(u, x), () => '申请撤回了。')
  act('decide', (u, x, f) => decide(u, x, Number(f.get('id')), f.get('yes') === '1'), (x, f) => (f.get('yes') === '1' ? `通过了，已经告诉 TA${x.org_id ? '，也加进来了' : ''}。接着说一声，约个时间。` : '婉拒了，已经告诉 TA。'))
  act('close', (u, x, f) => closeRecruit(u, x, f.get('open') === '1'), (_x, f) => (f.get('open') === '1' ? '重新打开了，又能申请了。' : '招募结束了，不再收新的申请。'))
}
