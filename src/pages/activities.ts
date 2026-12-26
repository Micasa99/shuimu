// 竞赛活动：比赛的征题、赛题、组队、交卷、评审和结果，和各组织近期的宣讲、报告、组会。
// 比赛不另建题目和队伍：题目就是科学问题，队伍就是科研项目，结束以后两样都照常在。
import { challengeId, contestLinks, invitation } from './edition.ts'
import * as core from '../core.ts'
import { fail, type User } from '../core.ts'
import { addProblem, announce, award, awaited, contestById, contests, dates, decideSent, enter, entriesWhere, entryById, entryFile, entrySeen, formsOf, isOpen, leave, organises, problemsIn, review, reviews, reviewsOf, saveContest, SENT, sendingsOf, sentTo, setPublic, setStaff, SIDES, staffOf, stageIs, submit, type Contest, type Entry, type Stage } from '../contests.ts'
import { form, redirect, send, type Ctx, type Router } from '../http.ts'
import { hrefOf, picture, problemsFor, sayOf, type Problem } from '../library.ts'
import { coming } from '../meets.ts'
import { mark } from '../parts.ts'
import { affiliationsOf, isCampus, person, personBy, shownNames, unitName } from '../people.ts'
import { INVITATION, railOf } from '../pins.ts'
import { keep, remind } from './pins.ts'
import { recruitRows, recruitsWhere, type Recruit } from '../recruit.ts'
import { ago, avatar, blankslate, flash, html, icon, markdown, raw } from '../render.ts'
import { page, said } from '../shell.ts'
import { inSpace, type Tab } from '../side.ts'
import { leads, mine, repoOf, spaceById, spaceByName } from '../spaces.ts'
import { or } from './account.ts'
import { meetRows, tabRow } from './orgs.ts'
import { creditPicks, creditsIn, filePicks, makersOf, openFiles } from './projects.ts'
import { none } from './repo.ts'
import { signRows } from './writing.ts'

const human = (c: Ctx) => (c.user?.kind === 'human' && !c.viaToken ? c.user : null)
const flow = (x: Contest) => html`<ol class="flow">${x.stages.map((s, i) => html`<li class="${stageIs(s)}"><span class="no">${stageIs(s) === 'past' ? icon('check', '', 13) : i + 1}</span><b>${s.name}</b><small>${dates(s)}</small>${s.note ? html`<p>${s.note}</p>` : ''}</li>`)}</ol>`
const nowOf = (x: Contest) => x.stages.find(s => stageIs(s) === 'now')

async function list(c: Ctx) {
  const u = human(c), [all, meets, run] = await Promise.all([contests(), coming(u, 'TRUE', [], 40), u ? mine(u, "m.role = 'admin' AND s.kind IN ('unit', 'team')") : []])
  await page(c, { title: '竞赛活动', nav: 'activities', desc: '校内的科学竞赛、宣讲和学术活动。', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>竞赛活动</h1><p>有组织的校级科研活动，和各院系、科协、课题组办的宣讲与报告。</p></div>${u && core.isAdmin(u) ? html`<a class="btn" href="/activities/new">${icon('plus', '', 16)}办一项比赛</a>` : ''}${run.length ? html`<a class="btn primary" href="/meets/new?space=${run[0].name}">${icon('calendar', '', 16)}发布活动</a>` : ''}</div>
    ${all.map(x => x.id === challengeId ? html`<article class="meet-challenge">
      <a class="meet-film" href="/activities/${x.id}"><span class="meet-plates" aria-hidden="true">${['threads','flow','wells','lens'].map(key => html`<img src="/static/challenge/assets/l2-${key}.jpg" alt="">`)}</span>
      <div><p>${nowOf(x) ? '正在'+nowOf(x)!.name+'　·　' : ''}四条赛道　/　16 道示例题</p><h2>${x.title}</h2><span>进入比赛首页　→</span></div></a>
      <div class="meet-ways"><a class="btn primary" href="/challenge/">挑战赛征题</a><a class="btn" href="/challenge/questions">问题广场</a><a class="more" href="/activities/${x.id}?tab=call">征题邀请</a><a class="btn" href="/activities/${x.id}?tab=work">参赛工作台</a><a class="more" href="/challenge/atlas#units">院系题卡与海报 ↗</a>
      ${x.notice ? html`<small class="meta">${x.notice}</small>` : ''}</div></article>`
    : html`<article class="contest"><div class="grow"><p class="metas">${nowOf(x) ? html`<span class="tag ok"><i class="dot live"></i>正在${nowOf(x)!.name}</span>` : ''}<span>${x.organiser}</span></p><h2><a href="/activities/${x.id}">${x.title}</a></h2><p class="lead">${x.line}</p>${flow(x)}<div class="acts"><a class="btn primary" href="/activities/${x.id}">了解和参加</a>${x.notice ? html`<span class="meta">${x.notice}</span>` : ''}</div></div>${x.cover ? html`<a href="/activities/${x.id}" tabindex="-1" aria-hidden="true"><img src="${x.cover}" alt=""></a>` : ''}</article>`)}
    <section><div class="bar"><h2>近期活动<span class="count">${meets.length}</span></h2></div>${meets.length ? meetRows(meets) : none(html`还没有安排。${run.length ? html`<a class="link" href="/meets/new?space=${run[0].name}">发布一场</a>` : '院系、科协和课题组的负责人可以发布宣讲、报告和组会。'}`)}</section></div>` })
}

async function one(c: Ctx) { return await contestById(c.p.id) ?? fail(404, 'Page not found.') }
// 征题可以从比赛内进入，也可以作为独立入口。两处使用同一页和同一份院系信息。
async function filmPage(c: Ctx, title: string, key: string, tab: string, tabs: Tab[], view: 'tracks' | 'invite' | 'cards', desc?: string) {
  const u = human(c)
  const unit = view !== 'tracks' && u ? (await affiliationsOf(u.id))[0]?.unit : ''
  const url = view === 'tracks' ? '/challenge/tracks' : invitation(unit, view === 'cards')
  if (!u) return redirect(c, url)
  return page(c, { title, desc, nav: 'activities', at: key, sect: tab, pages: tabs, fill: true, noStore: true,
    scripts: ['contest.js'], body: html`<div class="contest-screen">
      ${tabRow(tabs, tab, key)}
      <iframe class="contest-film" src="${url}" title="${title}" allow="fullscreen" allowfullscreen></iframe>
    </div>` })
}

function invitePage(c: Ctx) {
  const { key, href, name } = INVITATION
  const cards = c.url.searchParams.get('tab') === 'cards'
  const tabs: Tab[] = [
    ['', href, '征题邀请', undefined, false, 'megaphone'],
    ['cards', href+'?tab=cards', '院系题卡与海报', undefined, false, 'gate'],
    ['collect', '/challenge/', '挑战赛征题', undefined, false, 'pencil'],
    ['questions', '/challenge/questions', '问题广场', undefined, false, 'planet'],
    ['write', '/problems/new?from=challenge', '平台写题', undefined, false, 'pencil'],
    ['activities', `/activities/${challengeId}`, '比赛首页']
  ]
  return filmPage(c, cards ? '院系题卡与海报' : name, key, cards ? 'cards' : '', tabs, cards ? 'cards' : 'invite')
}

async function show(c: Ctx, x: Contest, why = '', status = 200) {
  const u = human(c), [run, judge, chosen, entries, wanted] = await Promise.all([organises(u, x.id), u ? reviews(u, x.id) : false, problemsIn(x), entriesWhere('e.contest = ? ORDER BY e.id', x.id), recruitsWhere("r.contest = ? AND r.state = 'open' ORDER BY r.id DESC LIMIT 20", x.id)])
  const sent = run ? await sentTo(x) : [], want = c.url.searchParams.get('tab') ?? '', to = (k: string, l: string, n?: number): Tab => [k, `/activities/${x.id}${k ? `?tab=${k}` : ''}`, l, n], special = x.id === challengeId,
    tabs = [to('', '介绍'), ...(special ? [to('call','征题'), to('work','参赛工作台')] : []), to('problems', '赛题', chosen.length), to('teams', '队伍', entries.length), to('results', '结果', entries.filter(e => e.award).length), ...(run ? [to('sent', '收到的题', sent.length)] : []), ...(judge || run ? [to('review', '评审', entries.filter(e => e.sha).length)] : []), ...(run ? [to('settings', '设置')] : [])], tab = tabs.some(t => t[0] === want) ? want : ''
  // 介绍与征题各有独立的滚动时间线。访客直接看全屏；登录后仍可用固定侧栏切换到赛题和队伍。
  if (special && !why && (tab === '' || tab === 'call')) {
    const title = tab === 'call' ? '征题邀请' : '比赛介绍'
    return filmPage(c, title+' · '+x.title, `contest:${x.id}`, tab, tabs, tab === 'call' ? 'invite' : 'tracks', x.line)
  }
  const desk = special && tab === 'work'
  const body = tab === 'problems' ? await problemsTab(x, u, chosen, entries) : tab === 'teams' ? await teamsTab(x, entries, wanted) : tab === 'results' ? resultsTab(x, entries) : tab === 'sent' ? await sentTab(x, u, sent) : tab === 'review' ? await reviewTab(x, u, entries) : tab === 'settings' ? await settingsTab(x) : await introTab(x, u, run, wanted)
  await page(c, { title: x.title, nav: 'activities', at: `contest:${x.id}`, sect: tab, pages: tabs, status, desc: x.line, image: x.cover, noStore: run || judge, body: html`<div class="wrap"><div class="crumb"><a href="/activities">竞赛活动</a><span class="c-quiet">/</span><span>${x.title}</span></div>
    <header class="hero${tab ? ' slim' : ''}"><div><h1 style="word-break:normal">${x.title}</h1>${tab ? '' : html`<p class="say">${x.line}</p>`}<p class="facts-line"><span>${x.organiser}</span><span>每队最多 ${x.team_max} 人</span>${x.campus_only ? html`<span>校内师生参加</span>` : ''}${x.notice ? html`<span class="tag warn">${x.notice}</span>` : ''}</p></div>${x.cover && !tab ? html`<div class="hero-pic"><img src="${x.cover}" alt=""></div>` : ''}</header>${!tab || desk ? flow(x) : ''}
    ${tabRow(tabs, tab, `contest:${x.id}`)}${why ? flash(why, 'error') : ''}${desk ? contestLinks() : ''}${body}</div>` })
}

async function introTab(x: Contest, u: User | null, run: boolean, wanted: Recruit[]) {
  const call = isOpen(x, 'call'), solve = isOpen(x, 'solve'), [campus, heads, drafts, staff] = await Promise.all([isCampus(u), u ? mine(u, "m.role = 'admin' AND s.kind IN ('unit', 'team')") : [], u && call ? problemsFor(u, "p.asker_id = ? AND p.state IN ('draft', 'open') ORDER BY p.updated_at DESC LIMIT 8", u.id) : [], staffOf(x)]), unsent: Problem[] = []
  for (const p of drafts) if (!(await sendingsOf(p)).some(s => s.contest === x.id && s.state !== 'returned')) unsent.push(p)
  const waits = awaited(x), kept = !!u && (await railOf(u)).rail.some(p => p.key === `contest:${x.id}`)
  // 还没到选题的时候，来参赛的人能先做的两件：等公布时提醒，先找队友
  const early = html`<div class="early"><b>想参赛</b><p class="meta">赛题公布以后才能报名，现在可以先找好队友。</p>${kept ? html`<p class="meta kept">${icon('check', '', 15)}已固定在左边，公布赛题时会提醒你</p>` : u ? html`<form method="post" action="/pins"><input type="hidden" name="item" value="contest:${x.id}"><button class="btn full" name="on" value="1">${icon('bell', '', 15)}公布赛题时提醒我</button></form>` : html`<a class="btn full" href="/login?next=${encodeURIComponent(`/activities/${x.id}?remind=1`)}">${icon('bell', '', 15)}登录，公布赛题时提醒我</a>`}<a class="btn full" href="/activities/${x.id}?tab=teams">${wanted.length ? `看看在找人的 ${wanted.length} 条` : '找队友'}</a></div>`
  const shown = await shownNames(staff.map(s => s.login)), roles = (r: string) => staff.filter(s => s.role === r)
  return html`<div class="split act-first"><div class="study"><section>${markdown(x.about)}</section>${x.rules ? html`<section><h2>规则</h2>${markdown(x.rules)}</section>` : ''}</div>
    <aside class="aside"><div class="invite-box"><h3>${call ? '现在可以做什么' : solve ? '现在可以报名' : '接下来'}</h3>${call ? html`<b>有想研究的问题</b><p class="meta">写下来，送来参加。草稿只有主办方和一起写的人看得到，没选上的照样可以开放。</p>${x.id === challengeId ? html`<a class="btn primary full" href="/activities/${x.id}?tab=call">打开征题邀请</a><a class="btn full" href="/problems/new?from=challenge">直接写题</a>` : html`<a class="btn primary full" href="/problems/new">${icon('planet', '', 16)}提出一个问题</a>`}${unsent.map(p => html`<form method="post" action="/problems/${p.id}/send" style="margin-top:12px"><input type="hidden" name="contest" value="${x.id}"><p><a class="t" style="font-size:14.5px" href="${hrefOf(p)}">${p.title || '还没有标题'}</a></p><button class="act">${icon('arrow-right', '', 14)}用这道题参加</button></form>`)}${early}`
      : solve ? html`<p class="meta">选一道赛题，和同伴开一个项目，再用这个项目报名。</p><a class="btn primary full" href="?tab=problems">看赛题并报名</a><a class="btn full" style="margin-top:9px" href="/activities/${x.id}?tab=teams">找队友</a>` : html`<p class="meta">${x.stages.find(s => stageIs(s) === 'next') ? html`${x.stages.find(s => stageIs(s) === 'next')!.name}：${dates(x.stages.find(s => stageIs(s) === 'next')!)}` : '已经结束，赛题还开放，可以接着做。'}</p>${waits ? early : ''}`}${u && !campus && x.campus_only ? html`<p class="meta" style="margin:10px 0 0">参加需要校内身份，<a class="link" href="/settings/account">绑定清华邮箱</a>。</p>` : ''}</div>
      ${call && heads.length ? html`<div><h3>转给更多人</h3><p class="meta" style="margin-bottom:8px">用你负责的组织发一个链接，能看到谁提了什么。</p>${heads.slice(0, 4).map(s => html`<div class="lead-row"><a href="/${s.name}?tab=call&contest=${x.id}">${mark(s, 28)}</a><a class="t" href="/${s.name}?tab=call&contest=${x.id}">${s.title}</a></div>`)}</div>` : ''}
      ${staff.length ? html`<div><h3>主办与评审</h3>${roles('organiser').map(s => html`<div class="lead-row"><a href="/${s.login}">${avatar(s.login, 28)}</a><div><a class="t" href="/${s.login}">${shown(s.login)}</a><small>主办方</small></div></div>`)}${roles('reviewer').map(s => html`<div class="lead-row"><a href="/${s.login}">${avatar(s.login, 28)}</a><div><a class="t" href="/${s.login}">${shown(s.login)}</a><small>评审</small></div></div>`)}</div>` : ''}${run ? html`<div><p class="meta">你是主办方。收到的题、评审和设置在上面的标签里。</p></div>` : ''}</aside></div>`
}

async function problemsTab(x: Contest, u: User | null, chosen: Awaited<ReturnType<typeof problemsIn>>, entries: Entry[]) {
  const solve = isOpen(x, 'solve'), teams = u && solve ? (await mine(u, "s.kind = 'project' AND m.role = 'admin' AND s.state = 'active'")).filter(s => !entries.some(e => e.org_id === s.org_id)) : []
  if (!chosen.length) return blankslate('planet', '赛题还没有公布', html`${x.stages.find(s => s.key === 'announce') ? `${x.stages.find(s => s.key === 'announce')!.name}：${dates(x.stages.find(s => s.key === 'announce')!)}。` : ''}${isOpen(x, 'call') ? html`现在正在征题，<a class="link" href="/problems/new">提出一个问题</a>。` : ''}`)
  return html`${chosen.map(p => { const n = entries.filter(e => e.problem === p.id).length; return html`<article class="prob">${picture(p.cover, 84)}<div class="grow"><h3><a href="${hrefOf(p)}">${p.title}</a></h3><p class="q">${sayOf(p)}</p><p class="metas">${p.unit ? html`<span>${unitName(p.unit)}</span>` : ''}<span>${n ? `${n} 支队伍在做` : '还没有队伍'}</span></p></div>${solve && u ? html`<details class="menu"><summary class="btn sm primary">用这道题参赛</summary><div class="menu-pop"><div class="menu-group">${teams.length ? html`<small>用已有的项目报名</small>` : ''}${teams.map(s => html`<form method="post" action="/activities/${x.id}/enter"><input type="hidden" name="problem" value="${p.id}"><button name="space" value="${s.name}">${icon('flask-conical')}<span>${s.title}</span></button></form>`)}<a href="/projects/new?problem=${p.id}">${icon('plus')}<span>新开一个项目</span></a></div></div></details>` : ''}</article>` })}`
}
const teamsTab = async (x: Contest, entries: Entry[], wanted: Recruit[]) => html`<section><div class="bar"><h2>正在找队友${wanted.length ? html`<span class="count">${wanted.length}</span>` : ''}</h2><a class="more" href="/recruits/new?kind=contest&contest=${x.id}">${icon('plus', '', 15)}发一条</a></div>${wanted.length ? await recruitRows(wanted) : none('还没有人发。写清想做哪类题、现在几个人、还缺什么样的人。')}</section>
    <section><div class="bar"><h2>已报名的队伍${entries.length ? html`<span class="count">${entries.length}</span>` : ''}</h2></div>${entries.length ? entries.map(e => html`<div class="row"><div class="grow"><a class="t" href="/activities/${x.id}/entries/${e.id}">${e.space_title}</a><p class="metas"><span>${e.problem_title}</span><span>${e.people} 人</span></p></div>${e.sha ? html`<span class="tag ok">已交卷</span>` : html`<span class="tag">研究中</span>`}</div>`) : none(isOpen(x, 'solve') ? html`还没有。从<a class="link" href="/activities/${x.id}?tab=problems">赛题</a>里选一道，用项目报名。` : '赛题公布以后才能报名。')}</section>`
const resultsTab = (x: Contest, entries: Entry[]) => { const won = entries.filter(e => e.award); return won.length ? html`${won.map(e => html`<div class="row"><span class="tag brand">${e.award}</span><div class="grow"><a class="t" href="/activities/${x.id}/entries/${e.id}">${e.space_title}</a><p class="meta">${e.problem_title}</p></div></div>`)}<p class="meta" style="margin-top:20px">比赛结束以后，每道赛题照常开放，后来的人接着这些成果做。</p>` : blankslate('trophy', '结果还没有公布', '评审和复核完成以后在这里公示。') }

async function sentTab(x: Contest, u: User | null, sent: Awaited<ReturnType<typeof sentTo>>) {
  const hosts = (await staffOf(x)).filter(s => s.role === 'organiser'), shown = await shownNames([...sent.map(p => p.asker), ...hosts.map(h => h.login)]), ready = sent.filter(p => p.sent === 'chosen' && p.state === 'draft').length
  // 定了主办方就由主办方来选，别的校级管理员只看。这里只是不摆按钮，能不能做由 contests.ts 判断
  const decides = !hosts.length || hosts.some(h => h.login === u?.name), forms = await formsOf(x)
  return html`<div class="split"><div>${sent.map(p => html`<div class="row top"><div class="grow"><a class="t" href="${hrefOf(p)}">${p.title}</a> <span class="tag${p.sent === 'chosen' ? ' ok' : p.sent === 'returned' ? ' warn' : ''}">${SENT[p.sent]}</span><p class="sub clip2">${sayOf(p)}</p><p class="metas"><span>${shown(p.asker)}</span>${p.unit ? html`<span>${unitName(p.unit)}</span>` : ''}<span>${ago(p.sent_at)}送来</span>${p.state === 'open' ? html`<span>已经开放</span>` : ''}</p>${p.sent_note ? html`<p class="meta">意见：${p.sent_note}</p>` : ''}${forms.has(p.id) ? html`<details class="signed"><summary class="act">${icon('id-card', '', 15)}署名、授权和联系方式</summary><dl>${signRows(forms.get(p.id)!).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl></details>` : ''}
      ${!decides ? '' : html`<form class="inline" style="margin-top:9px" method="post" action="/activities/${x.id}/decide"><input type="hidden" name="problem" value="${p.id}"><button class="btn sm${p.sent === 'chosen' ? '' : ' primary'}" name="state" value="chosen"${p.sent === 'chosen' ? raw(' disabled') : ''}>选为赛题</button><input name="note" maxlength="400" placeholder="要改什么，写在这里" aria-label="意见" style="min-height:30px;padding:3px 11px;font-size:13px"><button class="btn sm" name="state" value="returned">请再改改</button><button class="btn sm" name="state" value="passed">本次不选</button></form>`}</div></div>`)}${sent.length ? '' : blankslate('inbox', '还没有收到问题', '把征集转给各院系和科协，收到的题会出现在这里。')}</div>
    <aside class="aside">${!decides ? html`<div><h3>由主办方来选</h3>${hosts.map(h => html`<div class="lead-row"><a href="/${h.login}">${avatar(h.login, 28)}</a><a class="t" href="/${h.login}">${shown(h.login)}</a></div>`)}<p class="meta" style="margin-top:10px">选哪些题、什么时候公布由主办方定。要换人，在「设置」里改。</p></div>` : html`${hosts.length ? '' : html`<div><h3>还没有指定主办方</h3><p class="meta">先由校级管理员来选。懂行的老师来选更合适，在<a class="link" href="/activities/${x.id}?tab=settings">设置</a>里加上就行。</p></div>`}<div><h3>发榜</h3><p class="meta" style="margin-bottom:10px">选上的草稿这时一起公开，成为开放的科学问题。现在有 ${ready} 道等着公开。</p><form method="post" action="/activities/${x.id}/announce" data-confirm="把选上的题现在公开？公开以后谁都能看到。"><button class="btn primary full"${ready ? '' : raw(' disabled')}>公布赛题</button></form></div><div><h3>直接列入一个开放的问题</h3><form class="inline" method="post" action="/activities/${x.id}/add"><input name="problem" placeholder="问题的地址" aria-label="问题的地址" required><button class="btn">列入</button></form></div>`}</aside></div>`
}
async function reviewTab(x: Contest, u: User | null, entries: Entry[]) {
  const done = entries.filter(e => e.sha), rows = await Promise.all(done.map(async e => ({ e, r: await reviewsOf(e) })))
  return rows.length ? html`${rows.map(({ e, r }) => html`<div class="row"><div class="grow"><a class="t" href="/activities/${x.id}/entries/${e.id}">${e.space_title}</a><p class="metas"><span>${e.problem_title}</span><span>${ago(e.submitted_at!)}交卷</span></p></div>${Object.entries(SIDES).map(([k, l]) => { const s = r.filter(y => y.kind === k); return html`<span class="end">${l} ${s.length ? html`<b>${(s.reduce((n, y) => n + y.score, 0) / s.length).toFixed(1)}</b>（${s.length} 位）` : '未评'}</span>` })}${r.some(y => y.reviewer === u?.name) ? html`<span class="tag ok">你已评</span>` : html`<a class="btn sm primary" href="/activities/${x.id}/entries/${e.id}#review">去评审</a>`}</div>`)}` : blankslate('scale', '还没有队伍交卷')
}
const day = (n: string, v = '') => html`<input type="date" name="${n}" value="${v}" aria-label="${n.startsWith('from') ? '开始' : '结束'}">`
const contestForm = (x: Partial<Contest>, isNew = false) => html`<form class="stack" method="post" action="/activities/${isNew ? 'new' : `${x.id}/settings`}">${isNew ? html`<label class="f">地址<input name="id" placeholder="例如 ai4s-2027" pattern="[a-z0-9][a-z0-9\\-]+" required></label>` : ''}<div class="cols"><label class="f">名称<input name="title" value="${x.title}" required></label><label class="f">主办<input name="organiser" value="${x.organiser}"></label></div><label class="f">一句话<input name="line" value="${x.line}"></label><label class="f">介绍<textarea name="about" rows="8">${x.about}</textarea></label><label class="f">规则<textarea name="rules" rows="8">${x.rules}</textarea></label>
    <fieldset><legend>阶段</legend>${(x.stages ?? BLANK).map((s, i) => html`<div class="stage-row"><input type="hidden" name="key${i}" value="${s.key}"><input name="name${i}" value="${s.name}" aria-label="名称">${day(`from${i}`, s.from)}${day(`to${i}`, s.to)}<input name="when${i}" value="${s.when}" placeholder="日期没定时写在这里" aria-label="时间说明"><input name="note${i}" value="${s.note}" placeholder="做什么" aria-label="说明"></div>`)}<small class="meta">填了日期就按日期开关：征题、报名和交卷只在当天开放。</small></fieldset>
    <div class="cols"><label class="f">每队最多几人<input type="number" name="team_max" min="1" max="50" value="${x.team_max ?? 6}"></label><label class="f">日期说明<input name="notice" value="${x.notice}" placeholder="例如 示意，以正式通知为准"></label></div><label class="f">图片地址<input name="cover" value="${x.cover}"></label><div class="chks"><label><input type="checkbox" name="campus_only" value="1"${x.campus_only ?? 1 ? raw(' checked') : ''}>只限校内师生参加</label></div><div><button class="btn primary">${isNew ? '建好' : '保存'}</button></div></form>`
const BLANK: Stage[] = [{ key: 'call', name: '征题' }, { key: 'announce', name: '发榜' }, { key: 'solve', name: '揭榜' }, { key: 'review', name: '评审与公示' }]
const contestIn = (f: URLSearchParams, id: string): Omit<Contest, 'created_at'> => { const g = (k: string) => (f.get(k) ?? '').trim(); return { id, title: g('title').slice(0, 80), line: g('line').slice(0, 200), about: g('about').slice(0, 20_000), rules: g('rules').slice(0, 20_000), cover: /^(\/[^/]|https:\/\/)/.test(g('cover')) ? g('cover') : '', organiser: g('organiser').slice(0, 80), team_max: Math.max(1, Math.min(50, Number(g('team_max')) || 6)), campus_only: f.has('campus_only') ? 1 : 0, notice: g('notice').slice(0, 60),
  stages: [0, 1, 2, 3, 4, 5].filter(i => f.has(`key${i}`)).map(i => { const d = (k: string) => (/^\d{4}-\d\d-\d\d$/.test(g(k)) ? g(k) : undefined); return { key: g(`key${i}`), name: g(`name${i}`).slice(0, 20), from: d(`from${i}`), to: d(`to${i}`), when: g(`when${i}`).slice(0, 40) || undefined, note: g(`note${i}`).slice(0, 80) || undefined } }) } }
async function settingsTab(x: Contest) {
  const staff = await staffOf(x), shown = await shownNames(staff.map(s => s.login))
  return html`<div class="split"><div>${contestForm(x)}</div><aside class="aside"><div><h3>主办方和评审</h3>${staff.map(s => html`<div class="lead-row">${avatar(s.login, 28)}<div class="grow"><a class="t" href="/${s.login}">${shown(s.login)}</a><small>${s.role === 'organiser' ? '主办方' : '评审'}</small></div><form method="post" action="/activities/${x.id}/staff"><input type="hidden" name="login" value="${s.login}"><input type="hidden" name="role" value="${s.role}"><button class="act" name="on" value="0">移除</button></form></div>`)}<form class="stack tight" style="margin-top:12px" method="post" action="/activities/${x.id}/staff"><input name="login" placeholder="姓名、邮箱或用户名" aria-label="姓名、邮箱或用户名" required><select name="role" aria-label="职责"><option value="reviewer">评审</option><option value="organiser">主办方</option></select><button class="btn" name="on" value="1">添加</button></form></div></aside></div>`
}

// ---- 一支队伍交上来的内容 --------------------------------------------------------------
async function entryPage(c: Ctx, x: Contest, e: Entry, why = '', status = 200) {
  const u = human(c), s = (await spaceById(e.org_id))!, [lead, seen, judge, run, notes] = await Promise.all([leads(u, s), entrySeen(u, e), u ? reviews(u, x.id) : false, organises(u, x.id), reviewsOf(e)]), at = `/activities/${x.id}/entries/${e.id}`, a = seen ? e.answers : null, inside = !!u && !!await core.roleIn(u, e.org_id), said = judge || run || inside || !!e.award
  const shown = await shownNames([...(a?.credits.map(k => k.name) ?? []), ...notes.map(n => n.reviewer)]), mineOf = (k: string) => notes.find(n => n.kind === k && n.reviewer === u?.name)
  await page(c, { title: `${e.space_title} · ${x.title}`, nav: 'activities', private: !e.public, status, noStore: true, body: html`<div class="wrap"><div class="crumb"><a href="/activities">竞赛活动</a><span class="c-quiet">/</span><a href="/activities/${x.id}?tab=teams">${x.title}</a><span class="c-quiet">/</span><span>${e.space_title}</span>${lead ? html`<div class="acts">${isOpen(x, 'solve') ? html`<a class="btn sm primary" href="${at}/submit">${e.sha ? '重新交卷' : '交卷'}</a>` : ''}${e.sha ? html`<form method="post" action="${at}/public"><button class="btn sm" name="on" value="${e.public ? '0' : '1'}">${e.public ? '收回公开' : '向所有人公开'}</button></form>` : html`<form method="post" action="${at}/leave" data-confirm="退出以后可以重新报名。确定退出？"><button class="btn sm">退出比赛</button></form>`}</div>` : ''}</div>
    <header class="hero slim"><div class="hero-id">${mark(s, 58)}<div><h1>${e.space_title}</h1><p class="facts-line"><span>${e.problem_title}</span><span>${e.people} 人</span>${e.sha ? html`<span class="tag ok">${ago(e.submitted_at!)}交卷</span><span>版本 <span class="sha">${e.sha.slice(0, 7)}</span></span>` : html`<span class="tag">研究中</span>`}${e.award ? html`<span class="tag brand">${e.award}</span>` : ''}</p></div></div></header>${why ? flash(why, 'error') : ''}
    <div class="split"><div class="study">${a ? html`<section><h2>现在知道了什么</h2>${markdown(a.known)}</section><section><h2>证据</h2>${markdown(a.evidence)}</section>${a.reproduce ? html`<section><h2>怎样复现</h2>${markdown(a.reproduce)}</section>` : ''}${a.next ? html`<section><h2>还没弄清的</h2>${markdown(a.next)}</section>` : ''}${a.files.length ? html`<section><h2>文件</h2><div class="files">${a.files.map(f => html`<a href="${at}/files/${f.split('/').map(encodeURIComponent).join('/')}">${icon('file', 'c-quiet', 18)}<span class="grow clip">${f}</span><span class="end">${icon('download', '', 15)}</span></a>`)}</div></section>` : ''}` : blankslate(e.sha ? 'lock' : 'flask-conical', e.sha ? '队伍还没有公开' : '还在研究', e.sha ? '主办方和评审能看到。队伍决定公开以后，这里谁都能看。' : '交卷以后内容会出现在这里。')}
      ${judge && e.sha && !inside ? html`<section id="review"><h2>评审</h2><div class="two">${Object.entries(SIDES).map(([k, l]) => { const m = mineOf(k); return html`<form class="stack tight" method="post" action="${at}/review"><input type="hidden" name="kind" value="${k}"><b>${l}</b><p class="meta">${k === 'science' ? '结论成立吗，证据够不够，别人能不能复现，往前走了多少。' : '人和智能体怎样分工，过程看得清吗，办法能不能用到别的问题上。'}</p><div class="chks">${[1, 2, 3, 4, 5].map(n => html`<label><input type="radio" name="score" value="${n}"${m?.score === n ? raw(' checked') : ''} required>${n}</label>`)}</div><textarea name="body" rows="4" placeholder="理由" aria-label="${l}的理由" required>${m?.body}</textarea><div><button class="btn sm primary">${m ? '更新' : '提交'}</button></div></form>` })}</div></section>` : ''}
      ${said && notes.length ? html`<section><h2>评语</h2>${notes.map(n => html`<div class="row top">${run || judge ? avatar(n.reviewer, 30) : icon('scale', 'c-quiet', 22)}<div class="grow"><p class="metas"><b>${SIDES[n.kind]}</b><span>${n.score} 分</span>${run || judge ? html`<span>${shown(n.reviewer)}</span>` : ''}</p>${markdown(n.body)}</div></div>`)}</section>` : ''}</div>
    <aside class="aside">${a?.credits.length ? html`<div><h3>署名</h3>${a.credits.map(k => html`<div class="lead-row"><a href="/${k.name}">${avatar(k.name, 30)}</a><div><a class="t" href="/${k.name}">${shown(k.name)}</a>${k.role ? html`<small>${k.role}</small>` : ''}</div></div>`)}</div>` : ''}<div><h3>赛题</h3>${await (async () => { const p = (await problemsIn(x)).find(p => p.id === e.problem); return p ? html`<a class="pick" href="${hrefOf(p)}">${picture(p.cover, 46)}<span><b>${p.title}</b><small>${unitName(p.unit)}</small></span></a>` : html`<p class="meta">${e.problem_title}</p>` })()}</div>
      ${run ? html`<div><h3>公布结果</h3><form class="inline" method="post" action="${at}/award"><input name="award" value="${e.award}" maxlength="60" placeholder="例如 一等奖" aria-label="结果"><button class="btn">公布</button></form></div>` : ''}${inside && !e.public ? html`<div><p class="meta">交上来的内容只有队伍、主办方和评审看得到。项目里别的内容，他们也看不到。</p></div>` : ''}</aside></div></div>` })
}
async function submitPage(c: Ctx, x: Contest, e: Entry, f = new URLSearchParams(), why = '', status = 200) {
  const u = person(c), s = (await spaceById(e.org_id))!
  if (!await leads(u, s)) return fail(403, '由项目负责人交卷。')
  const repo = await repoOf(s) ?? fail(404, 'Page not found.'), sha = await core.defaultTip(repo) ?? fail(422, '项目里还没有内容。'), [files, { names, bot }] = await Promise.all([openFiles(repo, sha), makersOf(s, repo)]), shown = await shownNames(names), old = e.answers, get = (k: string, d = '') => f.get(k) ?? d
  await page(c, { title: '交卷', ...inSpace(s), sect: 'outcomes', private: true, noStore: true, status, body: html`<div class="wrap"><div class="crumb"><a href="/activities/${x.id}">${x.title}</a><span class="c-quiet">/</span><a href="/activities/${x.id}/entries/${e.id}">${e.space_title}</a></div><div class="head"><div class="grow"><h1>交卷</h1><p>交的是项目现在这个版本。主办方和评审只看得到这里写的内容和选中的文件。截止前可以重新交，以最后一次为准。</p></div></div>${why ? flash(why, 'error') : ''}
    <form class="write" method="post"><div class="stack"><input type="hidden" name="sha" value="${sha}"><label class="f">现在知道了什么<textarea name="known" rows="4" required>${get('known', old?.known)}</textarea></label><label class="f">证据是什么<textarea name="evidence" rows="4" required>${get('evidence', old?.evidence)}</textarea></label><label class="f">别人怎样复现<textarea name="reproduce" rows="4">${get('reproduce', old?.reproduce)}</textarea></label><label class="f">还没弄清的，和下一步<textarea name="next" rows="3">${get('next', old?.next)}</textarea></label>
      ${filePicks('交哪些文件', files, f.has('known') ? f.getAll('files') : old?.files ?? [], '最多 60 个。没有选中的文件不会交出去。')}</div><aside class="aside">${creditPicks(names, shown, bot, f.has('known') ? f.getAll('who') : old?.credits.map(k => k.name) ?? names.filter(n => !bot.has(n)), l => get(`role-${l}`, old?.credits.find(k => k.name === l)?.role))}<div><button class="btn primary lg full">交卷</button></div></aside></form></div>` })
}

export function activityRoutes(r: Router) {
  r.on('GET', INVITATION.href, invitePage)
  r.on('GET', '/activities', list)
  r.on('GET', '/activities/new', async c => { if (!core.isAdmin(person(c))) fail(403, '由平台建立比赛。'); await page(c, { title: '办一项比赛', nav: 'activities', body: html`<div class="wrap mid"><div class="head"><div class="grow"><h1>办一项比赛</h1><p>题目用平台上的科学问题，队伍用科研项目，不用另外建。</p></div></div>${contestForm({}, true)}</div>` }) })
  r.on('POST', '/activities/new', async c => { const u = person(c), f = await form(c), id = (f.get('id') ?? '').trim(); if (!core.isAdmin(u)) fail(403, '由平台建立比赛。'); if (await contestById(id)) fail(409, '这个地址已经用了。'); await saveContest(u, contestIn(f, id)); redirect(c, `/activities/${id}?tab=settings`) })
  r.on('GET', '/activities/:id', async c => { const x = await one(c); if (!await remind(c, `/activities/${x.id}`, keep(`contest:${x.id}`))) await show(c, x) })
  const act = (path: string, tab: string, f: (u: User, x: Contest, f: URLSearchParams) => Promise<unknown>, says: (f: URLSearchParams) => string) => r.on('POST', `/activities/:id/${path}`, async c => { const x = await one(c), u = person(c), q = await form(c); await or(async () => { const to = await f(u, x, q); said(c, says(q)); redirect(c, typeof to === 'string' ? to : `/activities/${x.id}?tab=${tab}`) }, (why, st) => { c.url.searchParams.set('tab', tab); return show(c, x, why, st) }) })
  act('decide', 'sent', (u, x, f) => decideSent(u, x, f.get('problem') ?? '', f.get('state') ?? '', f.get('note') ?? ''), f => ({ chosen: '选为赛题了，已经告诉提出的人，发榜时一起公开。', returned: '意见已经送到，改好了会再送来。' }[f.get('state') ?? ''] ?? '这次不选，已经告诉提出的人。问题照样可以开放。'))
  act('add', 'sent', (u, x, f) => addProblem(u, x, f.get('problem') ?? ''), () => '列入赛题了。')
  act('announce', 'problems', async (u, x) => { await announce(u, x) }, () => '赛题公布了，等着的人都收到了提醒。')
  act('staff', 'settings', async (u, x, f) => setStaff(u, x, f.get('on') === '0' ? f.get('login') ?? '' : (await personBy(f.get('login') ?? '')).name, f.get('role') ?? '', f.get('on') !== '0'), f => (f.get('on') !== '0' ? '加上了，TA 现在看得到收到的题和交卷。' : '移除了。'))
  act('settings', 'settings', (u, x, f) => saveContest(u, contestIn(f, x.id)), () => '已保存。')
  act('enter', 'problems', async (u, x, f) => { const s = await spaceByName(f.get('space') ?? '') ?? fail(404, '没有这个项目。'); await enter(u, x, s, f.get('problem') ?? ''); return `/activities/${x.id}/entries/${(await entriesWhere('e.contest = ? AND e.org_id = ?', x.id, s.org_id))[0].id}` }, () => '报名好了。截止前在这里交卷。')
  const E = '/activities/:id/entries/:entry', at = async (c: Ctx) => { const x = await one(c); return { x, e: await entryById(x, Number(c.p.entry)) ?? fail(404, 'Page not found.') } }
  r.on('GET', E, async c => { const { x, e } = await at(c); await entryPage(c, x, e) })
  r.on('GET', `${E}/submit`, async c => { const { x, e } = await at(c); await submitPage(c, x, e) })
  r.on('POST', `${E}/submit`, async c => { const { x, e } = await at(c), u = person(c), f = await form(c), g = (k: string) => f.get(k) ?? ''; await or(async () => { await submit(u, x, e, { known: g('known'), evidence: g('evidence'), reproduce: g('reproduce'), next: g('next'), credits: creditsIn(f), files: f.getAll('files') }, g('sha')); said(c, '交上去了。截止前可以重新交，以最后一次为准。'); redirect(c, `/activities/${x.id}/entries/${e.id}`) }, (why, st) => submitPage(c, x, e, f, why, st)) })
  r.on('GET', `${E}/files/*`, async c => { const { e } = await at(c); if (!await entrySeen(human(c), e)) fail(404, 'Page not found.'); const b = await entryFile(e, c.p.rest); if (!b?.data) return fail(404, 'Page not found.'); send(c, 200, b.data, 'application/octet-stream', { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(c.p.rest.split('/').pop()!)}`, 'cache-control': 'private, no-store' }) })
  const on = (path: string, f: (u: User, x: Contest, e: Entry, f: URLSearchParams) => Promise<unknown>, says: (f: URLSearchParams) => string) => r.on('POST', `${E}/${path}`, async c => { const { x, e } = await at(c), u = person(c), q = await form(c); await or(async () => { await f(u, x, e, q); said(c, says(q)); redirect(c, path === 'leave' ? `/activities/${x.id}?tab=teams` : `/activities/${x.id}/entries/${e.id}`) }, (why, st) => entryPage(c, x, e, why, st)) })
  on('public', (u, _x, e, f) => setPublic(u, e, f.get('on') === '1'), f => (f.get('on') === '1' ? '公开了，谁都能看到交上来的内容。' : '收回了，只有队伍、主办方和评审看得到。'))
  on('leave', (u, _x, e) => leave(u, e), () => '退出比赛了，项目还在。')
  on('review', (u, x, e, f) => review(u, x, e, f.get('kind') ?? '', Number(f.get('score')), f.get('body') ?? ''), () => '评审记下了，截止前还能改。')
  on('award', (u, x, e, f) => award(u, x, e, f.get('award') ?? ''), () => '结果公布了。')
}
