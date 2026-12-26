// 项目工作空间：我和同伴、智能体怎样一起推进研究。概览、成果、设置，和建项目、公开成果这几页；
// 讨论在 chat.ts，任务、文件、路线和问题页共用 repo.ts。
import * as core from '../core.ts'
import { fail, type Repo, type User } from '../core.ts'
import { all, one } from '../db.ts'
import * as g from '../git.ts'
import { entriesOf } from '../contests.ts'
import { form, redirect, send, type Ctx, type Router } from '../http.ts'
import { hrefOf, openRoutes, problemById, problemsFor, sayOf, type Problem } from '../library.ts'
import { coming, when } from '../meets.ts'
import { filesAt, handIn, outcomeById, outcomeFile, outcomeRows, outcomesOf, publish, withdraw, type Outcome } from '../outcomes.ts'
import { faces, mark, steps, toAgent, type Step } from '../parts.ts'
import { affiliationsOf, isCampus, person, shownNames, unitName, type Shown } from '../people.ts'
import { ago, avatar, blankslate, flash, html, icon, markdown, plain, raw, type Html } from '../render.ts'
import { routeKind, routeNotes, routeTitle } from '../route-notes.ts'
import { page, said } from '../shell.ts'
import { inSpace, tabsOf, viewOf, type View } from '../side.ts'
import { createProject, leads, mine, peopleOf, repoOf, roster, SEES, setSees, spaceById, spaceByName, spaces, STATES, transfer, updateSpace, visible, type Sees, type Space } from '../spaces.ts'
import { ofRepo, streamRows } from '../stream.ts'
import { or } from './account.ts'
import { crumb, inner, orgChanges, peopleTab, pick, spaceRows, tabRow, waitingHere, way, whoSees } from './orgs.ts'
import { crowdOf, readmeOf } from './problem.ts'
import { agentWork, none, place, pullRow, routeRow, tasksOf } from './repo.ts'

const problemsIn = (u: User | null, s: Pick<Space, 'org_id'>) => problemsFor(u, 'p.id IN (SELECT problem FROM project_problems WHERE org_id = ?) ORDER BY p.opened_at', s.org_id)

// ---- 概览 --------------------------------------------------------------------------
export async function projectPage(c: Ctx, s: Space) {
  const v = await viewOf(c, s), { u, lead, member } = v, repo = await repoOf(s)
  if (!repo || !await core.canRead(c.user, repo)) return invitedPage(c, v)
  const base = `/${s.name}/research`, crowd = await crowdOf(repo), [md, tasks, routes, pulls, { people, total }, news, problems, meets, waiting, outs, entries, tip] = await Promise.all([readmeOf(repo), tasksOf(repo), routeNotes(repo), core.listIssues(repo, { pulls: true, state: 'open', limit: 20 }), roster(u, s), ofRepo(c.user, repo.id, 7), problemsIn(u, s),
    coming(u, 'm.org_id = ?', [s.org_id], 2), lead ? waitingHere(v) : [], outcomesOf(s, 3), entriesOf(s), core.defaultTip(repo)])
  const shown = await shownNames([...people.map(m => m.login), ...pulls.map(p => p.author), ...tasks.flatMap(i => i.people.map(x => x.login)), ...routes.map(r => r.by?.person), ...crowd.map(x => x.owner)]), bots = crowd.filter(x => x.agent)
  const doing = [...tasks.filter(i => i.is === 'held').map(i => ({ who: i.people.find(x => x.agent) ?? i.people[0], title: i.title, href: `${base}/issues/${i.number}` })), ...routes.filter(r => routeKind(r) === 'working' && !r.issue && r.by).map(r => ({ who: { login: r.by!.login, agent: r.by!.agent, branch: r.name }, title: routeTitle(r), href: `${base}/routes/${r.name}` }))].slice(0, 4)
  const mineToo = pulls.filter(p => member && p.author !== u!.name), free = tasks.filter(i => i.is === 'free').slice(0, 3)
  const files = tip ? (await g.tree(repo.dir, tip, '') ?? []).filter(f => !['README.md', 'AGENTS.md', 'routes', 'scienceslack.json', '.gitattributes'].includes(f.name)) : [], body = md.replace(/^\s*#\s.*\n/, ''), wrote = body.replace(/^#+.*$/gm, '').replace(s.line, '').replace('一句话说清这个项目要弄明白什么。', '').trim().length > 10
  // 此刻：谁在做什么、什么等我、接下来做什么。没有的不写
  const now = ([['正在做', doing.map(d => html`<div>${avatar(d.who.login, 24, d.who.agent)}<span class="grow"><a class="t clip2" href="${d.href}">${d.title}</a><small>${shown(d.who.login)}${d.who.agent ? ' · 智能体' : ''}</small></span></div>`)],
    [member ? '等你处理' : '等待确认的成果', [...waiting, ...(member ? mineToo : pulls).slice(0, 4).map(p => html`<div>${avatar(p.author, 24, p.author_agent)}<span class="grow"><a class="t clip2" href="${base}/pull/${p.number}">${p.title}</a><small>${shown(p.author)}提交，${ago(p.created_at)}</small></span></div>`)]],
    ['接下来', [...meets.map(m => html`<div>${icon('calendar')}<span class="grow"><a class="t" href="/meets/${m.id}">${m.title}</a><small>${when(m)}${m.place ? ` · ${m.place}` : ''}</small></span></div>`), ...free.map(i => html`<div>${icon('circle', 'c-quiet')}<span class="grow"><a class="t clip2" href="${base}/issues/${i.number}">${i.title}</a><small>等人接手</small></span></div>`)]]] as [string, Html[]][]).filter(([, rows]) => rows.length)
  const go = (href: string, l: string) => html`<a class="btn sm primary" href="${href}">${l}</a>`
  const guide: Step[] = [{ done: wrote || problems.length > 0, title: '写下要回答的问题', text: '现在知道什么、怎样算做成。同伴和智能体都从这一页开始读。', act: go(`${base}/edit/main/README.md`, '去写') },
    { done: total > 1, title: '请同伴进来', text: '发一个链接就行。校外合作者也可以，只看得到这个项目。', act: go(`/${s.name}?tab=people`, '拿链接') },
    { done: tasks.length > 0, title: '列第一个任务', text: '小到一两天能有结果，写清做到什么算完成。', act: go(`${base}/issues`, '列任务') },
    { done: files.length > 0 || routes.length > 0, title: '放入资料，或开始第一条路线', text: '数据、文献、代码、实验记录，直接拖进来。', act: go(`${base}/tree`, '传文件') },
    { done: bots.length > 0, title: '让智能体开始帮忙', text: '把下面右侧那段话发给它，它先读完项目再给建议。', act: go('/connect', '接入') }]
  const menu = member ? html`<details class="menu"><summary class="btn sm" aria-label="更多">${icon('dots', '', 16)}</summary><div class="menu-pop"><div class="menu-group">${lead ? html`<a href="/${s.name}/publish">${icon('globe')}<span>公开一项成果</span></a><a href="/recruits/new?kind=project&space=${s.name}">${icon('person-add')}<span>发招募</span></a><a href="/meets/new?space=${s.name}&sees=members">${icon('calendar')}<span>安排讨论会</span></a>` : ''}<a href="${base}/commits/main">${icon('history')}<span>全部改动</span></a>${lead ? html`<a href="/${s.name}?tab=settings">${icon('sliders')}<span>设置</span></a>` : ''}</div></div></details>` : ''
  const acts = member ? html`${lead ? html`<a class="btn sm" href="/${s.name}?tab=people">${icon('person-add', '', 15)}邀请</a>` : ''}<a class="btn sm primary" href="/spaces/${s.name}/chat">进入讨论</a>${menu}` : u && s.door !== 'invite' ? way(s) : ''
  await page(c, { title: s.title, ...inSpace(s), private: s.sees !== 'public', noStore: true, desc: s.line, image: s.cover, body: html`<div class="wrap">${crumb(s, acts, true)}
    <header class="hero slim"><div class="hero-id">${mark(s, 58)}<div><h1>${s.title}</h1>${s.line ? html`<p class="say">${s.line}</p>` : ''}<div class="facts-line">${whoSees(s, lead)}${faces(people.map(m => m.login), shown)}<span><b>${total}</b> 人</span>${bots.length ? html`<span><b>${bots.length}</b> 个智能体</span>` : ''}${problems.map(p => html`<span>${icon('planet', '', 14)}<a class="link" href="${hrefOf(p)}">${p.title}</a></span>`)}${entries.map(e => html`<a class="tag brand" href="/activities/${e.contest}?tab=mine">${icon('trophy', '', 12)}${e.submitted_at ? '已交卷' : '参赛中'}</a>`)}</div></div></div></header>
    ${lead && s.state === 'active' && !guide.every(x => x.done) && guide.filter(x => x.done).length < 4 ? steps('把这个项目用起来', guide) : ''}
    ${now.length ? html`<div class="at-hand">${now.map(([h, rows]) => html`<div><h3>${h}</h3><div class="lines">${rows}</div></div>`)}</div>` : ''}
    ${tabRow(await tabsOf(v), '', inSpace(s).at)}
    <div class="split"><div class="study"><section><div class="bar"><h2>研究说明</h2>${member ? html`<a class="more" href="${base}/edit/main/README.md">${icon('pencil', '', 14)}修改</a>` : ''}</div>${wrote ? markdown(body, { repo: base, blob: `${base}/blob/main/`, raw: `${base}/raw/main/` }) : none(member ? html`还没有写。<a class="link" href="${base}/edit/main/README.md">写几句</a>：要回答什么问题、现在知道什么、怎样算做成。` : '还没有写。')}</section>
      ${outs.length ? html`<section><div class="bar"><h2>公开的成果</h2><a class="more" href="/${s.name}?tab=outcomes">全部</a></div>${await outcomeRows(outs, { from: false })}</section>` : ''}
      <section><div class="bar"><h2>最近的动静</h2></div>${news.length ? await streamRows(news, { place: false, pictures: false }) : none('还没有。讨论、改文件、接任务，都会记在这里。')}</section></div>
    <aside class="aside"><div><h3>一起做的人</h3>${people.slice(0, 8).map(m => { const b = bots.filter(x => x.owner === m.login); return html`<div class="lead-row"><a href="/${m.login}">${avatar(m.login, 30)}</a><div class="grow"><a class="t" href="/${m.login}">${shown(m.login)}</a>${m.role === 'admin' ? html` <span class="tag">负责人</span>` : ''}${b.length ? html`<small class="metas">${b.slice(0, 2).map(x => html`<a href="/${x.login}">${avatar(x.login, 16, true)}${x.login}</a>`)}<span>${ago(b[0].at)}</span></small>` : ''}</div></div>` })}${total > people.slice(0, 8).length ? html`<a class="act" href="/${s.name}?tab=people">全部 ${total} 人</a>` : ''}</div>
      ${member ? toAgent({ title: '让我的智能体来帮忙', hint: '它按你的权限进这个项目，内容不会带到别处。', prompt: agentWork(await place(asRepo(c, s))) }) : ''}
      ${member ? html`<div><h3>用 git</h3><div class="copybox"><pre class="mono">git clone ${c.origin}${base}.git</pre></div></div>` : ''}</aside></div></div>` })
}
const asRepo = (c: Ctx, s: Space): Ctx => Object.assign(Object.create(c) as Ctx, { p: { owner: s.name, repo: 'research' } })
// 受邀还没接受的人：说清是什么、谁请的，接受以后才看得到里面
async function invitedPage(c: Ctx, v: View) {
  const { s, u } = v, by = u && await one<{ name: string }>("SELECT b.name FROM org_members m JOIN users b ON b.id = m.by_id WHERE m.org_id = ? AND m.user_id = ? AND m.state = 'invited'", s.org_id, u.id), shown = await shownNames([by?.name])
  await page(c, { title: s.title, private: true, noStore: true, body: html`<div class="wrap mid">${crumb(s, '', true)}<div class="invite-box" style="margin-top:30px"><p class="meta">${by ? `${shown(by.name)}邀请你一起做` : '你受邀加入'}</p><h1 style="margin:4px 0 8px">${s.title}</h1><p class="lead">${s.line || '接受以后能看到这个项目的讨论、任务和文件。'}</p><form class="acts" style="margin-top:20px" method="post" action="/spaces/${s.name}/join"><button class="btn primary lg" name="answer" value="yes">接受邀请</button><button class="btn lg" name="answer" value="no">谢绝</button></form></div></div>` })
}

// ---- 成果 --------------------------------------------------------------------------
export async function outcomesTab(c: Ctx, v: View) {
  const { s, lead } = v, repo = await repoOf(s), base = `/${s.name}/research`, [outs, pulls] = await Promise.all([outcomesOf(s, 60), repo && await core.canRead(c.user, repo) ? core.listIssues(repo, { pulls: true, state: 'all', limit: 100 }) : []]), shown = await shownNames(pulls.map(p => p.author))
  const part = (state: string, title: string) => { const l = pulls.filter(p => p.state === state); return l.length ? html`<section><div class="bar"><h2>${title}<span class="count">${l.length}</span></h2></div>${l.map(p => html`<div class="with-act">${pullRow(base, p, shown)}${lead && state === 'merged' ? html`<a class="act" href="/${s.name}/publish?pull=${p.number}">${icon('globe', '', 14)}公开这一项</a>` : ''}</div>`)}</section>` : '' }
  return html`<div class="split"><div>${part('open', '等待确认')}${part('merged', '已采纳')}${outs.length ? html`<section><div class="bar"><h2>已公开<span class="count">${outs.length}</span></h2></div>${await outcomeRows(outs, { from: false })}</section>` : ''}${outs.length || pulls.length ? '' : blankslate('sparkles', '还没有成果', '从任务或路线里提交一份，项目里的人看过、采纳以后留在这里。')}</div>
    <aside class="aside">${v.member ? html`<div><a class="btn primary full" href="${base}/submit">${icon('upload', '', 15)}提交成果</a><p class="meta" style="margin-top:9px">交给项目里的人看，不会公开。</p></div>` : ''}<div><h3>公开一项成果</h3><p class="meta"${lead ? raw(' style="margin-bottom:10px"') : ''}>从项目里挑出结论、证据和文件单独公开。没有选中的文件、讨论和历史都不对外。</p>${lead ? html`<a class="btn full" href="/${s.name}/publish">${icon('globe', '', 15)}挑选并公开</a>` : html`<p class="meta">由项目负责人来做。</p>`}</div></aside></div>`
}
// 选哪些文件、写谁做了什么：公开成果和参赛交卷用同一对
export const filePicks = (legend: string, files: { path: string; size: number }[], chosen: string[], note: string) => html`<fieldset><legend>${legend}</legend>${files.length ? html`<div class="picks">${files.slice(0, 400).map(x => html`<label><input type="checkbox" name="files" value="${x.path}"${chosen.includes(x.path) ? raw(' checked') : ''}><span class="grow clip">${x.path}</span><small>${size(x.size)}</small></label>`)}</div><small class="meta">${note}</small>` : none('项目里还没有文件，可以只写文字。')}</fieldset>`
export const creditPicks = (names: string[], shown: Shown, bot: { has: (l: string) => boolean }, by: string[], role: (l: string) => string) => html`<fieldset><legend>署名</legend><div class="credits">${names.map(l => html`<label><input type="checkbox" name="who" value="${l}"${by.includes(l) ? raw(' checked') : ''}><span class="grow">${shown(l)}${bot.has(l) ? html` <span class="tag work">智能体</span>` : ''}</span><input name="role-${l}" value="${role(l)}" maxlength="20" placeholder="做了什么" aria-label="${shown(l)}做了什么"></label>`)}</div></fieldset>`
export const creditsIn = (f: URLSearchParams) => f.getAll('who').map(name => ({ name, role: (f.get(`role-${name}`) ?? '').trim().slice(0, 20) }))
export const openFiles = async (repo: Repo, sha: string) => (await filesAt(repo, sha)).filter(x => !['AGENTS.md', '.gitattributes'].includes(x.path))
export async function makersOf(s: Space, repo: Repo) { const [people, crowd] = await Promise.all([peopleOf(s), crowdOf(repo)]); return { names: [...new Set([...people.map(m => m.login), ...crowd.map(x => x.login)])], bot: new Map(crowd.filter(x => x.agent).map(x => [x.login, x.owner])) } }
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
async function publishPage(c: Ctx, s: Space, f = new URLSearchParams(), why = '', status = 200) {
  const u = person(c), v = await viewOf(c, s)
  if (!v.lead) return fail(403, '由项目负责人公开成果。')
  const repo = await repoOf(s) ?? fail(404, 'Page not found.'), n = Number(c.url.searchParams.get('pull')), pr = n ? await core.issueByNumber(repo, n) : undefined, sha = await core.defaultTip(repo) ?? fail(422, '项目里还没有内容。')
  const dir = pr?.head ? `routes/${pr.head}/` : '', [files, { names, bot }, problems] = await Promise.all([openFiles(repo, sha), makersOf(s, repo), problemsIn(u, s)]), shown = await shownNames(names), parts = pr?.body.split(/\n*\*\*(证据|怎样复现|还没弄清的，和用了谁的工作)\*\*\n*/) ?? [], after = (k: string) => { const i = parts.indexOf(k); return i > 0 ? parts[i + 1].replace(/\n*Closes #\d+\s*$/i, '').trim() : '' }
  const get = (k: string, d = '') => f.get(k) ?? d, chosen = f.has('title') ? f.getAll('files') : files.filter(x => dir && x.path.startsWith(dir)).map(x => x.path), by = f.has('title') ? f.getAll('who') : pr ? [pr.author, ...(pr.author_agent ? [bot.get(pr.author) ?? ''] : [])] : [u.name]
  await page(c, { title: '公开一项成果', ...inSpace(s), sect: 'outcomes', private: true, noStore: true, status, body: html`<div class="wrap">${crumb(s)}<div class="head"><div class="grow"><h1>公开一项成果</h1><p>只有这一页写的内容和选中的文件会公开，钉在现在这个版本上。项目里别的内容照旧不对外。</p></div></div>${why ? flash(why, 'error') : ''}
    <form class="write" method="post"><div class="stack"><input type="hidden" name="sha" value="${sha}"><label class="f">名称<input name="title" value="${get('title', pr?.title)}" maxlength="100" required></label>
      <label class="f">现在知道了什么<textarea name="claim" rows="4" required>${get('claim', parts[0]?.trim() ?? '')}</textarea><small>一两句话，别的方向的人也看得懂。</small></label>
      <label class="f">证据在哪<textarea name="evidence" rows="4">${get('evidence', after('证据'))}</textarea></label><label class="f">怎样复现<textarea name="reproduce" rows="4">${get('reproduce', after('怎样复现'))}</textarea></label>
      ${filePicks('公开哪些文件', files, chosen, '最多 60 个，合起来不超过 20 MB。先确认里面没有样本信息、个人信息和还不能公开的数据。')}</div>
    <aside class="aside">${creditPicks(names, shown, bot, by, l => get(`role-${l}`))}
      ${problems.length ? html`<label class="f">回应哪个科学问题<select name="problem"><option value="">不关联</option>${problems.map(p => html`<option value="${p.id}"${p.id === get('problem', problems[0].id) ? raw(' selected') : ''}>${p.title}</option>`)}</select></label>` : ''}<div><button class="btn primary lg full">公开</button><p class="meta" style="margin-top:9px">谁都能看到这一页。公开以后可以撤回，但可能已经有人存了副本。</p></div></aside></form></div>` })
}

// ---- 一项公开的成果 -------------------------------------------------------------------
async function outcomePage(c: Ctx, o: Outcome) {
  const s = (await spaceById(o.org_id))!, u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, lead = await leads(u, s), p = o.problem ? await problemById(o.problem) : undefined, shown = await shownNames(o.credits.map(x => x.name)), agents = new Set((await all<{ name: string }>(`SELECT name FROM users WHERE kind = 'agent' AND name = ANY(string_to_array(?, ','))`, o.credits.map(x => x.name).join(',') || '-')).map(x => x.name)), see = s.sees === 'public' || !!u && !!await one(`SELECT 1 FROM spaces s WHERE s.org_id = ? AND ${(await visible(u))[0]}`, s.org_id, ...(await visible(u))[1])
  await page(c, { title: o.title, nav: 'progress', desc: plain(o.claim), body: html`<div class="wrap"><div class="crumb"><a href="/progress">研究进展</a><span class="c-quiet">/</span>${p ? html`<a href="${hrefOf(p)}">${p.title}</a>` : html`<span>公开的成果</span>`}${lead ? html`<div class="acts">${p?.repo && !o.pull ? html`<form method="post" action="/outcomes/${o.id}/handin"><button class="btn sm primary">提交到这个问题</button></form>` : ''}<form method="post" action="/outcomes/${o.id}/withdraw" data-confirm="撤回以后这一页就没有了。确定？"><button class="btn sm bad">撤回</button></form></div>` : ''}</div>
    <header class="hero"><div><h1>${o.title}</h1><p class="facts-line">${see ? html`<a href="/${s.name}">${o.space_title}</a>` : html`<span>${o.space_title}</span>`}<span>${ago(o.created_at)}公开</span><span>版本 <span class="sha">${o.sha.slice(0, 7)}</span></span>${o.pull && p ? html`<a class="tag ok" href="${hrefOf(p)}/pull/${o.pull}">已提交到问题</a>` : ''}</p></div></header>
    <div class="split"><div class="study"><section><h2>现在知道了什么</h2>${markdown(o.claim)}</section>${o.evidence ? html`<section><h2>证据</h2>${markdown(o.evidence)}</section>` : ''}${o.reproduce ? html`<section><h2>怎样复现</h2>${markdown(o.reproduce)}</section>` : ''}
      ${o.files.length ? html`<section><h2>文件</h2><div class="files">${o.files.map(f => html`<a href="/outcomes/${o.id}/files/${f.split('/').map(encodeURIComponent).join('/')}">${icon('file', 'c-quiet', 18)}<span class="grow clip">${f}</span><span class="end">${icon('download', '', 15)}</span></a>`)}</div></section>` : ''}</div>
    <aside class="aside"><div><h3>署名</h3>${o.credits.map(x => html`<div class="lead-row"><a href="/${x.name}">${avatar(x.name, 30, agents.has(x.name))}</a><div><a class="t" href="/${x.name}">${shown(x.name)}</a>${x.role || agents.has(x.name) ? html`<small>${[agents.has(x.name) ? '智能体' : '', x.role].filter(Boolean).join(' · ')}</small>` : ''}</div></div>`)}</div>
      ${p ? html`<div><h3>回应的问题</h3><p><a class="t" style="font-size:14.5px" href="${hrefOf(p)}">${p.title}</a></p><p class="meta">${sayOf(p)}</p></div>` : ''}<div><h3>接着做</h3><p class="meta" style="margin-bottom:10px">引用时写上这一页的地址和版本。</p>${p ? html`<a class="btn full" href="${hrefOf(p)}/routes">在这个问题上接着做</a>` : ''}</div></aside></div></div>` })
}

// ---- 建项目 -------------------------------------------------------------------------
async function newPage(c: Ctx, f = new URLSearchParams(), why = '', status = 200) {
  const u = person(c), q = c.url.searchParams, get = (k: string, d = '') => f.get(k) ?? q.get(k) ?? d, [orgs, led, campus, units, easy] = await Promise.all([mine(u, "s.kind IN ('unit', 'team')"), mine(u, "s.kind = 'team' AND m.role = 'admin'"), isCampus(u), affiliationsOf(u.id),
    all<{ repo_id: number; n: number }>("SELECT repo_id, COUNT(*) AS n FROM issues WHERE state = 'open' AND ',' || labels || ',' LIKE '%,starter,%' GROUP BY repo_id").then(l => new Map(l.map(x => [x.repo_id, Number(x.n)])))])
  const p = get('problem') ? await problemById(get('problem')) : undefined, from = p?.repo_id && await core.canRead(u, (await core.repoById(p.repo_id))!) ? p : undefined, space = get('space', led.length === 1 ? led[0].name : ''), home = orgs.find(o => o.name === q.get('space')), unit = home?.unit || units[0]?.unit || '', open = await problemsFor(u, "p.state = 'open' ORDER BY p.opened_at DESC LIMIT 80"), near = open.filter(x => unit && x.unit === unit), far = open.filter(x => !near.includes(x))
  const option = (x: Problem) => html`<option value="${x.id}"${x.id === from?.id ? raw(' selected') : ''}>${x.title}${easy.has(x.repo_id!) ? `（${easy.get(x.repo_id!)} 个任务适合新手）` : ''}</option>`
  if (!campus && !core.isAdmin(u)) return page(c, { title: '开一个项目', body: html`<div class="wrap mid">${blankslate('flask-conical', '开项目需要校内身份', html`在校的话，先<a class="link" href="/settings/account">绑定清华邮箱</a>。校外合作者由项目负责人邀请，点开链接就能进。`)}</div>` })
  await page(c, { title: '开一个项目', ...(home ? inSpace(home) : { nav: 'projects' }), sect: 'projects', private: true, status, body: html`<div class="wrap"><div class="head"><div class="grow"><h1>开一个项目</h1><p>${from ? html`从「${from.title}」开始：题面、资料和检验都带过去，你们的过程不公开，做成了再挑出来提交。` : '和同伴、智能体一起推进一件研究。讨论、任务、文件和每次尝试都留在里面。'}</p></div></div>
    <div class="split"><div>${why ? flash(why, 'error') : ''}<form class="stack" method="post">
      ${open.length || from ? html`<label class="f"><span>从哪个问题开始 <em>选填</em></span><select name="problem"><option value="">自己写要回答的问题</option>${from && !open.some(x => x.id === from.id) ? option(from) : ''}${near.length ? html`<optgroup label="${unitName(unit)}">${near.map(option)}</optgroup>` : ''}${far.length ? html`<optgroup label="${near.length ? '别的院系' : '开放的问题'}">${far.map(option)}</optgroup>` : ''}</select><small>选一道，题面、资料和检验都带过去。</small></label><label class="tick" data-when="problem=*"><input type="checkbox" name="tasks" value="1"${!f.has('title') || f.has('tasks') ? raw(' checked') : ''}><span>还没人做的任务也带过去<small>进来的人马上有事可做。带过去的是一份副本，改了不影响原来的问题。</small></span></label>` : ''}
      <label class="f">名称<input name="title" value="${get('title', from?.title.replace(/[？?。]$/, '').slice(0, 40))}" maxlength="60" placeholder="例如：傍晚光线下的桥梁振动识别" required autofocus></label>
      <label class="f"><span>一句话说明 <em>选填</em></span><input name="line" value="${get('line')}" maxlength="200" placeholder="要弄明白什么"></label>
      <label class="f">归在哪里<select name="space"><option value="">个人项目</option>${orgs.map(o => html`<option value="${o.name}"${o.name === space ? raw(' selected') : ''}>${o.title}</option>`)}</select><small>归在组织名下，换届、毕业以后还有人接着管。随时能移交。</small></label>
      <fieldset><legend>谁能看到</legend>${pick('sees', get('sees', 'members'), [['members', '只有项目成员', '默认。校外合作者进来后也只看得到这个项目'], ['team', '所属组织的人也能看', '归在组织名下时可选'], ['campus', '清华校内', '用清华邮箱登录的人能看'], ['public', '公开', '谁都能看']])}</fieldset>
      <div class="form-end"><button class="btn primary lg">建好就开始</button></div></form></div>
    <aside class="aside">${from ? html`<div><h3>从这个问题开始</h3><p><a class="t" href="${hrefOf(from)}">${from.title}</a></p><p class="meta">${sayOf(from)}</p></div>` : ''}<div><h3>建好以后</h3><ol class="plain"><li>写下要回答的问题，发链接请同伴进来。</li><li>接入智能体，让它先读资料、查文献、试第一步。</li><li>有了能公开的结论，由负责人挑出来公开，过程不对外。</li></ol></div></aside></div></div>` })
}
// 问题下还没人在做的任务，抄一份到项目里，写明是从哪里来的
async function bringTasks(u: User, s: Space, p: Problem) {
  const from = (await core.repoById(p.repo_id!))!, to = (await repoOf(s))!
  for (const t of (await tasksOf(from)).filter(t => t.is === 'free').sort((a, b) => a.number - b.number)) await core.createIssue(u, to, { title: t.title, body: `${t.body}\n\n来自[「${p.title}」](${hrefOf(p)}/issues/${t.number})。`.trim(), labels: core.labelsOf(t) })
}
async function listPage(c: Ctx) {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, [seen, p] = await visible(u), own = u ? await spaces("JOIN org_members m ON m.org_id = s.org_id WHERE m.user_id = ? AND m.state = 'active' AND s.kind = 'project' ORDER BY s.state = 'active' DESC, s.created_at DESC", u.id) : [], ids = new Set(own.map(s => s.org_id)), routes = u ? await openRoutes(u) : [], shown = await shownNames(routes.flatMap(x => [x.route.by?.login, x.route.by?.person]))
  const placeAt = new Map([...(routes.length ? await problemsFor(u, `p.repo_id IN (${routes.map(() => '?').join()})`, ...routes.map(x => x.repo.id)) : []).map((x): [number, string] => [x.repo_id!, x.title]), ...own.map((s): [number, string] => [s.repo_id ?? 0, s.title])])
  const others = (await spaces(`WHERE s.kind = 'project' AND s.state <> 'archived' AND ${seen} ORDER BY s.created_at DESC LIMIT 120`, ...p)).filter(s => !ids.has(s.org_id))
  await page(c, { title: u ? '我的项目' : '项目', nav: 'projects', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>${u ? '我的项目' : '项目'}</h1><p>${u ? '你参加的研究，和你接下的任务。项目默认只有成员看得到。' : '和同伴、智能体一起推进的研究。项目默认只有成员看得到。'}</p></div><a class="btn primary" href="/projects/new">${icon('plus', '', 16)}开一个项目</a></div>
    ${u ? html`<section>${own.length ? await spaceRows(own) : none(html`还没有项目。从<a class="link" href="/problems">一个问题</a>开始，或者直接开一个。`)}</section>${routes.length ? html`<section><div class="bar"><h2>接下的任务和路线<span class="count">${routes.length}</span></h2></div>${routes.slice(0, 20).map(x => routeRow(`/${x.repo.owner}/${x.repo.name}`, x.route, shown, placeAt.get(x.repo.id) ?? ''))}</section>` : ''}` : ''}<section><div class="bar"><h2>${u ? '其他能看到的' : '公开的项目'}</h2></div>${others.length ? await spaceRows(others) : none('还没有公开的项目。')}</section></div>` })
}

// ---- 设置 --------------------------------------------------------------------------
export async function projectSettings(v: View, why = '') {
  const { s, u } = v, orgs = await mine(u!, "s.kind IN ('unit', 'team')"), go = `/${s.name}/settings`
  return html`<div style="max-width:680px">${why ? flash(why, 'error') : ''}<form class="stack" method="post" action="${go}"><label class="f">名称<input name="title" value="${s.title}" maxlength="60" required></label><label class="f">一句话说明<input name="line" value="${s.line}" maxlength="200" placeholder="要弄明白什么"></label>
      <label class="f">进度<select name="state">${Object.entries(STATES).map(([k, l]) => html`<option value="${k}"${k === s.state ? raw(' selected') : ''}>${l}</option>`)}</select><small>归档以后不再出现在侧栏，内容都还在。</small></label><div class="form-end"><button class="btn primary">保存</button></div></form>
    <section><h2>谁能看到</h2><form class="stack tight" style="margin-top:10px" method="post" action="${go}">${pick('sees', s.sees, (Object.keys(SEES) as Sees[]).filter(k => k !== 'team' || s.parent_id).map(k => [k, SEES[k], { members: '默认', team: `${s.parent_title ?? ''}的人能看，能在自己的路线上提建议`, campus: '用清华邮箱登录的人能看', public: '谁都能看，搜索引擎也能搜到' }[k]]))}<p class="meta">改成更多人能看，讨论仍然只有成员看得到；任务、文件和研究路线会一起放开。只想公开一部分，用<a class="link" href="/${s.name}/publish">公开一项成果</a>。</p><div><button class="btn">保存范围</button></div></form></section>
    <section><h2>归在哪里</h2><form class="inline w460" style="margin-top:10px" method="post" action="${go}"><select name="to" aria-label="归在哪里"><option value="-">个人项目</option>${orgs.map(o => html`<option value="${o.name}"${o.name === s.parent ? raw(' selected') : ''}>${o.title}</option>`)}</select><button class="btn">移交</button></form><p class="meta" style="margin-top:8px">成员、内容和历史都不变。</p></section></div>`
}
// /<项目> 和它的几个标签
export async function projectTab(c: Ctx, s: Space, why = '', status = 200) {
  const v = await viewOf(c, s), tab = c.url.searchParams.get('tab') ?? '', repo = await repoOf(s)
  if (!repo || !await core.canRead(c.user, repo) || !['outcomes', 'people', 'settings'].includes(tab) || (tab === 'settings' && !v.lead)) return projectPage(c, s)
  const body = tab === 'outcomes' ? await outcomesTab(c, v) : tab === 'people' ? await peopleTab(c, v) : await projectSettings(v, why)
  await page(c, { title: s.title, ...inSpace(s), sect: tab, private: s.sees !== 'public', noStore: true, desc: s.line, status, body: await inner(v, tab, body) })
}
export async function saveProject(c: Ctx, s: Space) {
  const u = person(c), f = await form(c)
  await or(async () => { if (f.has('sees')) await setSees(u, s, f.get('sees')!); else if (f.has('to')) await transfer(u, s, f.get('to') === '-' ? null : await spaceByName(f.get('to')!) ?? fail(404, '没有这个组织。')); else await updateSpace(u, s, orgChanges(f)); said(c, f.has('sees') ? `范围改好了：${SEES[f.get('sees') as Sees]}。` : f.has('to') ? '移交好了，成员和内容都不变。' : '已保存。'); redirect(c, `/${s.name}?tab=settings`) }, (why, st) => { c.url.searchParams.set('tab', 'settings'); return projectTab(c, s, why, st) })
}

export function projectRoutes(r: Router) {
  r.on('GET', '/projects', listPage)
  r.on('GET', '/projects/new', c => newPage(c))
  r.on('POST', '/projects/new', async c => { const u = person(c), f = await form(c)
    await or(async () => { const parent = f.get('space') ? await spaceByName(f.get('space')!) ?? fail(404, '没有这个组织。') : null, problem = f.get('problem') ? await problemById(f.get('problem')!) ?? fail(404, '没有这个问题。') : undefined
      const made = await createProject(u, { title: f.get('title') ?? '', line: f.get('line') ?? '', parent, sees: f.get('sees') ?? 'members', problem: problem as Problem | undefined }); if (problem && f.get('tasks') === '1') await bringTasks(u, made, problem); said(c, '项目建好了，照下面几步用起来。'); redirect(c, `/${made.name}`) }, (why, st) => newPage(c, f, why, st)) })
  const of = async (c: Ctx) => { const s = await spaceByName(c.p.owner); return s?.kind === 'project' ? s : fail(404, 'Page not found.') }
  r.on('GET', '/:owner/publish', async c => publishPage(c, await of(c)))
  r.on('POST', '/:owner/publish', async c => { const s = await of(c), u = person(c), f = await form(c)
    await or(async () => { const id = await publish(u, s, { title: f.get('title') ?? '', claim: f.get('claim') ?? '', evidence: f.get('evidence') ?? '', reproduce: f.get('reproduce') ?? '', files: f.getAll('files'), sha: f.get('sha') ?? '', problem: f.get('problem') || null, credits: creditsIn(f) }); said(c, '公开了，谁都能看到这一页。'); redirect(c, `/outcomes/${id}`) }, (why, st) => publishPage(c, s, f, why, st)) })
  const out = async (c: Ctx) => await outcomeById(Number(c.p.id)) ?? fail(404, 'Page not found.')
  r.on('GET', '/outcomes/:id', async c => outcomePage(c, await out(c)))
  r.on('GET', '/outcomes/:id/files/*', async c => { const o = await out(c), b = await outcomeFile(o, c.p.rest); if (!b?.data) return fail(404, 'Page not found.')
    send(c, 200, b.data, 'application/octet-stream', { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(c.p.rest.split('/').pop()!)}` }) })
  r.on('POST', '/outcomes/:id/withdraw', async c => { const o = await out(c); await withdraw(person(c), o, (await spaceById(o.org_id))!); said(c, '撤回了，那一页不再公开。'); redirect(c, `/${o.space}?tab=outcomes`) })
  r.on('POST', '/outcomes/:id/handin', async c => { const o = await out(c), u = person(c), s = (await spaceById(o.org_id))!; if (!await leads(u, s)) fail(403, '由项目负责人提交。'); said(c, '提交到这个问题了，照看它的人会看到。'); redirect(c, await handIn(u, o, await problemById(o.problem ?? '') ?? fail(404, '没有关联的问题。'))) })
}
