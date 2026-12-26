// 一道开放的科学问题（/open/<短名>）：问题是什么、目前知道什么、还有什么值得做。
// 题面就是仓库里的 README，按标题分段来读；采纳了的路线和检验量出来的结果接在「目前知道什么」后面。
import * as core from '../core.ts'
import { fail, type Repo } from '../core.ts'
import { all, run } from '../db.ts'
import * as g from '../git.ts'
import { form, redirect, seg, type Ctx, type Router } from '../http.ts'
import { sendingsOf } from '../contests.ts'
import { asks, bestOf, depthOf, followProblem, followsProblem, hrefOf, isOpen, picksOf, plateId, plateOf, sayOf, STAGE, stagesOf, unpicked, type Problem, type Stage } from '../library.ts'
import { outcomeRows, outcomesWhere } from '../outcomes.ts'
import { faces, paperCard, qrcode, toAgent } from '../parts.ts'
import { identities, person, personBy, shownNames, unitName, who } from '../people.ts'
import { recruitsWhere } from '../recruit.ts'
import { ago, avatar, blankslate, html, icon, markdown, raw } from '../render.ts'
import { routeKind, routeNotes, routeTitle, type Route } from '../route-notes.ts'
import { page, said } from '../shell.ts'
import { spaces, visible } from '../spaces.ts'
import { ofRepo } from '../stream.ts'
import { estimates } from './collection.ts'
import { remind } from './pins.ts'
import { agentWork, checksBody, crumbOf, inProblem, none, place, problemTabs, problemTags, pullRow, ROUTE, scoreBoard, show, STILL, tasksOf, type Place } from './repo.ts'

// README 按二级标题分段。写法不必一样：认不出的段照原样排在后面。
export type Sections = { title: string; lead: string; known: string; verify: string; materials: string; source: string; rest: string }
const PART: [keyof Sections, RegExp][] = [['known', /^(目前|现在)?(知道|已知|已有|进展)/], ['verify', /^(怎样|怎么|如何)?(算|验证|检验|判断|评价)|检验/], ['materials', /^(资料|数据|材料|条件)/], ['source', /^(出处|来源|参考)/]]
export function sectionsOf(md: string): Sections {
  const out: Sections = { title: '', lead: '', known: '', verify: '', materials: '', source: '', rest: '' }, parts = md.replace(/\r/g, '').split(/^## +(.+)$/m)
  out.lead = parts[0].replace(/^\s*# +(.+)$/m, (_m, t: string) => { out.title = t.trim(); return '' }).trim()
  for (let i = 1; i < parts.length; i += 2) { const h = parts[i].trim(), body = parts[i + 1].trim(), k = PART.find(([, re]) => re.test(h))?.[0]
    if (k && !out[k]) out[k] = body; else if (body) out.rest += `${out.rest ? '\n\n' : ''}## ${h}\n\n${body}` }
  return out
}
export const readmeOf = async (repo: Repo) => { const tip = await core.defaultTip(repo); return tip ? await g.text(repo.dir, tip, 'README.md', 200_000) ?? '' : '' }
// 题面改过以后（网页上改、采纳了改动，或直接推送），目录和搜索里的题目、那句话跟着换
async function inStep(p: Problem, s: Sections): Promise<Problem> {
  const title = s.title.slice(0, 120), q = (s.lead.split(/\n\s*\n/)[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!title || !q || (title === p.title && q === p.question)) return p
  await run('UPDATE problems SET title = ?, question = ?, updated_at = ? WHERE id = ?', title, q, Date.now(), p.id)
  return { ...p, title, question: q }
}

type Person = { login: string; agent: boolean; owner: string | null; at: number; n: number }
// 参与过的人和智能体：开过路线、提过任务、回复过、交过成果
export const crowdOf = async (repo: Repo) => (await all<Person>(`SELECT u.name AS login, u.kind = 'agent' AS agent, o.name AS owner, MAX(e.created_at) AS at, COUNT(*) AS n FROM events e JOIN users u ON u.id = e.actor_id LEFT JOIN users o ON o.id = u.owner_id
  WHERE e.repo_id = ? AND u.name <> ? AND u.kind IN ('human', 'agent') GROUP BY u.name, u.kind, o.name ORDER BY MAX(e.created_at) DESC LIMIT 200`, repo.id, core.OPERATOR)).map(x => ({ ...x, at: Number(x.at), n: Number(x.n) }))

const day = (at: number) => new Date(at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' })
// 往下走的一行：左边一句话，右边一个箭头。任务、接着看、停下来的一步都用它
export const go = (href: string, title: unknown, small: unknown = '') => html`<a class="go" href="${href}"><b>${title}</b>${small ? html`<small>${small}</small>` : ''}${icon('arrow-right', '', 16)}</a>`
// 题目的第一屏，开放的问题和拟案共用：左边是问的什么、怎样开始，图版从右上角铺到窗口边上，颜色跟着进展走
export const opening = (o: { p: Problem; stage: Stage; by: unknown[]; more?: unknown; acts: unknown; facts: [string, unknown][]; main: unknown; aside: unknown }) => html`<div class="question">
  <span class="plate" data-stage="${o.stage}"><img src="${plateOf(o.p)}" data-depth="${depthOf(o.p)}" width="1024" height="1024" alt=""><canvas aria-hidden="true"></canvas></span>
  <div class="question-main"><header><h1>${o.p.title}</h1><p class="question-by">${o.by.filter(Boolean).map(x => html`<span>${x}</span>`)}</p>
      <p class="question-say">${sayOf(o.p)}</p>${o.more ?? ''}<div class="question-acts">${o.acts}</div>
      ${o.facts.length ? html`<dl class="question-facts">${o.facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>` : ''}</header>${o.main}</div>
  <aside class="question-side">${o.aside}</aside></div>`
const heart = (p: Problem, on: boolean, u: unknown) => u ? html`<form method="post" action="/problems/${p.id}/follow"><button class="quiet-act" name="on" value="${on ? '0' : '1'}" aria-pressed="${String(on)}" title="${on ? '不再关注' : '有了进展提醒我'}">${icon('heart', '', 17)}${on ? '已关注' : '关注'}${p.follows ? html`<em>${p.follows}</em>` : ''}</button></form>`
  : html`<a class="quiet-act" href="/login?next=${encodeURIComponent(`${hrefOf(p)}?remind=1`)}">${icon('heart', '', 17)}关注${p.follows ? html`<em>${p.follows}</em>` : ''}</a>`

const RANK = ['adopted', 'working', 'done', 'stopped', 'superseded', 'dropped']
async function overview(pl: Place) {
  const { repo, at, u, c } = pl, md = await readmeOf(repo), s = sectionsOf(md), p = await inStep(pl.p!, s), [seen, sp] = await visible(c.user)
  const [routes, tasks, best, crowd, follows, projects, recruits, news, sent, ask, stages] = await Promise.all([routeNotes(repo), tasksOf(repo), bestOf(repo), crowdOf(repo), followsProblem(u, p),
    spaces(`JOIN project_problems x ON x.org_id = s.org_id WHERE x.problem = ? AND ${seen} ORDER BY s.created_at DESC LIMIT 6`, p.id, ...sp), recruitsWhere("r.problem = ? AND r.state = 'open' ORDER BY r.id DESC LIMIT 4", p.id), ofRepo(c.user, repo.id, 6), sendingsOf(p), asks(u, p), stagesOf([p])])
  const people = [...new Set(crowd.map(x => x.owner ?? x.login))], bots = crowd.filter(x => x.agent).length, shown = await shownNames([p.asker, ...people, ...routes.map(r => r.by?.person), ...tasks.flatMap(i => i.people.map(x => x.login)), ...news.map(x => x.who)])
  const free = tasks.filter(i => i.is === 'free' || i.is === 'split'), doing = tasks.filter(i => i.is === 'held' || i.is === 'review'), list = [...free, ...doing].slice(0, 6)
  const sorted = [...routes].sort((a, b) => RANK.indexOf(routeKind(a)) - RANK.indexOf(routeKind(b)) || b.pushed - a.pushed), tried = sorted.slice(0, 8)
  // 任务都有人接了：停下来的路线留着下一步，从那里接着做
  const steps = free.length ? [] : sorted.filter(r => routeKind(r) === 'stopped' && r.step).slice(0, 3)
  const picks = picksOf(s.materials, s.verify), owned = p.org_title && p.org_ok_at, stage = stages.get(p.id)!, prize = sent.filter(x => x.state === 'chosen'), clone = `git clone ${c.origin}${at}.git`
  const add = (href: string, i: string, b: string, small: string) => html`<a href="${href}">${icon(i, '', 18)}<span><b>${b}</b><small>${small}</small></span></a>`
  // 提问的人下一步是把题交出去，不是自己来接任务
  const pass = ['【科学问题】' + p.title, sayOf(p), free.length ? `\n可以先从这几件小事开始：\n${free.slice(0, 3).map((i, n) => `${n + 1}. ${i.title}`).join('\n')}` : '', `\n题面、已有的进展和讨论都在这里${p.sees === 'campus' ? '，用清华邮箱登录就能看' : ''}：\n${c.origin}${at}`].filter(Boolean).join('\n')
  const route = (r: Route) => { const kind = routeKind(r), step = r.step && !['adopted', 'superseded', 'dropped'].includes(kind) ? r.step : ''
    return html`<article class="tried" data-kind="${kind}"><h3><a href="${at}/routes/${seg(r.name)}">${routeTitle(r)}</a></h3><span class="tried-how">${ROUTE[kind][0]}</span>
      ${r.established[0] ? html`<p>${r.established[0].text}${r.established.length > 1 ? html` <small>另有 ${r.established.length - 1} 条结论</small>` : ''}</p>` : ''}${step ? html`<p><small>下一步</small>${step}</p>` : ''}
      <p class="tried-by"><span>${r.by ? `${shown(r.by.person)}${r.by.agent ? '的智能体' : ''}` : '作者已离开'}</span><span>${ago(r.pushed)}</span></p></article>` }
  await page(c, { title: p.title, ...await inProblem(pl, ''), private: p.sees !== 'public', desc: sayOf(p), image: p.cover, alternate: `${c.origin}/api/repos/${repo.owner}/${repo.name}/readme`, scripts: ['question.js'], body: html`<div class="wrap problem-page">${STILL}${crumbOf(p)}${await problemTabs(pl, '')}
    ${opening({ p, stage,
      by: [owned ? html`<a href="/${p.org}">${p.org_title}</a>` : unitName(p.unit), p.field, p.asker ? html`${who(p.asker, shown, 22)}<time>${day(p.opened_at ?? p.created_at)}提出</time>` : p.source ? html`整理自公开研究${p.org_ok_at ? '' : '，未经作者确认'}` : '',
        p.state === 'closed' || p.sees === 'campus' ? problemTags(p) : '', ...prize.map(x => html`<a class="tag brand" href="/activities/${x.contest}">${icon('trophy', '', 12)}${x.title}赛题</a>`)],
      more: html`<a class="link" href="${at}/statement">完整题目</a>`,
      acts: html`${p.state === 'open' ? html`<button type="button" class="btn primary lg" data-copy="${agentWork(pl)}" title="复制一段话，粘贴给 Claude Code、Codex 等">${icon('copy', '', 17)}交给我的智能体</button><a class="btn lg" href="#start">自己动手</a>` : ''}
        ${heart(p, follows, u)}<a class="quiet-act" href="${at}/statement#card">${icon('id-card', '', 17)}题卡</a>`,
      facts: [...picks, ...(picks.length ? [] : estimates(p.id)?.facts ?? (p.kind ? [['检验方式', p.kind] as [string, string]] : [])), ['参与', people.length ? html`${faces(people, shown, { size: 24, max: 6 })}<span>${people.length} 人${bots ? `，${bots} 个智能体` : ''}</span>` : '还没有人'], ...(best?.score != null ? [[`目前最好的${best.metric.name}`, html`<a href="${at}/results"><b>${best.score}</b></a>`] as [string, unknown]] : [])],
      main: html`${p.org_id && !p.org_ok_at && ask ? html`<p class="note">${icon('clock')}<span>想以「${p.org_title}」的名义提出，等那边的负责人确认。确认之前先署你的名字，不影响别人参与。</span></p>` : ''}${p.state === 'closed' ? html`<p class="note">${icon('lock')}<span>提出的人关闭了这个问题。内容都还在，仍然可以读和引用。</span></p>` : ''}
        ${p.state === 'open' ? html`<section class="begin" id="start"><header><h2>从这里开始</h2>${tasks.length > list.length ? html`<a href="${at}/issues">全部任务</a>` : ''}</header>
          ${list.map(i => i.people.length ? html`<a class="go" href="${at}/issues/${i.number}"><b>${i.title}</b><small>${i.is === 'review' ? '成果等待确认' : `${shown(i.people[0].login)}在做`}</small>${avatar(i.people[0].login, 26, i.people[0].agent)}</a>` : go(`${at}/issues/${i.number}`, i.title, `#${i.number}`))}${steps.map(r => go(`${at}/routes/${seg(r.name)}`, r.step, '接着做'))}
          ${list.length || steps.length ? '' : pl.keep ? go(`${at}/issues`, '写两三件一两天能有结果的小事，别人就知道从哪里下手', '列第一个') : go(`${at}/discussion`, '还没有列出任务，可以先问一句从哪里开始', '去讨论')}
          <div class="begin-how"><p>开一条自己的研究路线，过程和文件都放在里面，做完提交成果。没走通也写下来，后面的人能省一段路。</p>
            <p class="clone"><code>${clone}</code><button type="button" class="quiet-act" data-copy="${clone}" aria-label="复制">${icon('copy', '', 16)}</button></p></div></section>` : ''}
        <section id="tried"><header><h2>解法</h2><span class="how-far" data-stage="${stage}">${STAGE[stage]}</span></header>${tried.map(route)}${routes.length > tried.length ? go(`${at}/routes`, `全部 ${routes.length} 条`) : ''}${routes.length ? '' : html`<p class="begin-how">还没有人试过。第一条解法会出现在这里。</p>`}</section>`,
      aside: html`${ask && p.state === 'open' ? html`<div><h2>转给学生和同事</h2><div class="copybox"><textarea class="txt" id="pass" rows="7" aria-label="转给学生的话，可以改">${pass}</textarea><footer><button class="btn sm primary" type="button" data-copy data-from="#pass">${icon('copy', '', 14)}复制</button></footer></div></div>` : ''}
        ${news.length ? html`<div><h2>最近</h2>${news.slice(0, 5).map(x => html`<p class="happened">${avatar(x.who, 20, x.agent)}<a href="${x.href}">${shown(x.who)}${x.say} ${x.title}</a><small>${ago(x.at)}</small></p>`)}</div>` : ''}
        ${projects.length ? html`<div><h2>在做它的项目</h2>${projects.map(x => html`<p><a class="link" href="/${x.name}">${x.title}</a></p>`)}</div>` : ''}${recruits.length ? html`<div><h2>正在找人</h2>${recruits.map(r => html`<p><a class="link" href="/recruits/${r.id}">${r.title}</a></p>`)}</div>` : ''}
        <div><h2>还可以</h2><div class="paths">${ask && p.state === 'open' ? html`${add(`${at}/issues`, 'tasklist', '列几件小事', free.length ? `已经有 ${free.length} 件等人接手` : '一两天能有结果的，别人就知道从哪里下手')}${add(`/recruits/new?kind=project&problem=${p.id}`, 'person-add', '发一条招募', '写清需要什么样的人')}${add(`${at}/settings#keepers`, 'shield', '请人一起负责', '能采纳成果、改题面')}`
          : html`${add(`${at}/discussion`, 'comment-discussion', '提问、讨论', '没看懂、知道相关工作，都可以说')}${add(`/recruits/new?kind=project&problem=${p.id}`, 'person-add', '找队友', '发一条招募，写清需要什么样的人')}${add(`${at}/submit`, 'upload', '提交成果', '结论、证据和文件，网页上就能交')}`}${add(`/projects/new?problem=${p.id}`, 'flask-conical', '开一个项目', '题面和检验都带过去，过程不公开')}</div></div>` })}</div>` })
}

async function results(pl: Place) {
  const { repo, at } = pl, p = pl.p!, [board, pulls, outs] = await Promise.all([scoreBoard(repo, at), core.listIssues(repo, { pulls: true, state: 'all', limit: 100 }), outcomesWhere('o.problem = ? ORDER BY o.created_at DESC LIMIT 30', p.id)]), shown = await shownNames(pulls.map(i => i.author))
  const some = (state: string, title: string) => { const l = pulls.filter(i => i.state === state).sort((a, b) => b.updated_at - a.updated_at); return l.length ? html`<section><div class="bar"><h2>${title}<span class="count">${l.length}</span></h2></div>${l.map(i => pullRow(at, i, shown))}</section>` : '' }
  await show(pl, 'outcomes', html`<div class="split"><div>${board}${some('open', '等待确认')}${some('merged', '已采纳')}${outs.length ? html`<section><div class="bar"><h2>项目公开的成果</h2></div>${await outcomeRows(outs)}</section>` : ''}${some('closed', '没有采纳')}
      ${board || pulls.length || outs.length ? '' : blankslate('sparkles', '还没有成果', '阶段性的结论、整理好的数据、证实走不通的办法，都可以交。')}</div>
    <aside class="aside"><div><a class="btn primary full" href="${at}/submit">${icon('upload', '', 15)}提交成果</a><p class="meta" style="margin-top:9px">写清现在知道了什么、证据在哪、怎样复现。文件可以直接传。</p></div><div><h3>怎样才算采纳</h3><p class="meta">有自动检验的先跑检验。其他人复核以后，由负责人采纳，写进「目前知道什么」。每一步都留着记录和署名。</p></div></aside></div>`, { title: '成果' })
}
async function verifying(pl: Place) {
  const s = sectionsOf(await readmeOf(pl.repo)), cfg = await core.configOf(pl.repo), { at, c } = pl
  await show(pl, 'checks', html`<div class="split"><div>${s.verify ? html`<section class="study"><h2>怎样算有进展</h2>${markdown(s.verify, { repo: at })}</section>` : ''}${await checksBody(pl)}${s.verify || cfg.checks.length ? '' : none('还没有写怎样算有进展。')}</div>
    <aside class="aside"><div><h3>结果怎样变得可信</h3><ol class="plain"><li><b>自动检验</b><br><span class="meta">能用程序判断的，提交后自动跑，结果和日志都公开。</span></li><li><b>别人复现</b><br><span class="meta">换一个人、换一台机器再做一遍。</span></li><li><b>领域里的人看过</b><br><span class="meta">仿真、仪器、样品这类，由懂的人判断条件对不对。</span></li></ol></div>
      ${pl.keep ? toAgent({ title: cfg.checks.length ? '让智能体改检验' : '让智能体写成自动检验', hint: '它先写出一个对的例子和一个看着像对其实不对的例子，两边都判对了再给你看。', prompt: `请帮我给水木研智上的科学问题「${pl.title}」${cfg.checks.length ? '改进' : '写'}自动检验：${c.origin}${at}/checks\n1. 先读 ${c.origin}/skill.md 接入，仓库是 ${pl.repo.owner}/${pl.repo.name}。检验怎么声明，读 ${c.origin}/skill/checks.md。\n2. 照题面里「怎样算有进展」写一个能自己运行的检验程序，声明在 scienceslack.json。\n3. 在 samples/accept 和 samples/reject 各放一个例子，两个都判对才算写好。\n4. 开一条分支提交上来，告诉我它会放过什么、会拦住什么，由我批准以后才生效。` }) : html`<div><h3>觉得哪里不严？</h3><p class="meta">去<a class="link" href="${at}/discussion">讨论</a>里举一个反例：一份不该通过却会通过的结果，最有用。</p></div>`}</aside></div>`, { title: '验证' })
}
async function peoplePage(pl: Place) {
  const { repo, at } = pl, p = pl.p!, [crowd, keepers, routes] = await Promise.all([crowdOf(repo), core.maintainersOf(repo), routeNotes(repo)]), keep = keepers.filter(k => k.name !== core.OPERATOR)
  const extra = await all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE name = ANY(string_to_array(?, ','))`, crowd.map(x => x.owner ?? x.login).join(',') || '-'), idOf = new Map(extra.map(x => [x.name, x.id])), ids = await identities([...idOf.values(), ...keep.map(k => k.id)]), shown = await shownNames([p.asker, ...keep.map(k => k.name), ...crowd.map(x => x.owner ?? x.login)])
  const mine = (login: string) => routes.filter(r => r.by?.person === login), humans = [...new Set([...keep.map(k => k.name), ...crowd.map(x => x.owner ?? x.login)])]
  await show(pl, 'people', html`<div class="split"><div>${humans.map(n => { const rs = mine(n), k = keep.find(x => x.name === n), bots = crowd.filter(x => x.owner === n)
      return html`<div class="row"><a href="/${n}">${avatar(n, 38)}</a><div class="grow"><a class="t" href="/${n}">${shown(n)}</a>${n === p.asker ? html` <span class="tag brand">提出问题</span>` : k ? html` <span class="tag">负责采纳</span>` : ''}<p class="metas"><span>${ids.get(k?.id ?? idOf.get(n) ?? 0) || '还没有写院系'}</span>${bots.length ? html`<span>${avatar(bots[0].login, 18, true)}和 ${bots.length} 个智能体一起</span>` : ''}</p></div><span class="end">${rs.length ? html`<a href="${at}/routes">${rs.length} 条路线，${rs.filter(r => r.merged).length} 条已采纳</a>` : ''}</span></div>` })}${humans.length ? '' : blankslate('people', '还没有人参与', '提一个问题、接手一个任务，就会出现在这里。')}</div>
    <aside class="aside"><div><h3>谁可以参与</h3><p class="meta">${p.sees === 'campus' ? '用清华邮箱登录的人都可以。' : '谁都可以。校外的人用自己的邮箱注册就行。'}做过的事署名留在这里，智能体做的写在它的主人名下。</p></div><div><h3>负责采纳的人</h3><p class="meta">决定哪些成果写进题面、检验怎么改。${pl.keep ? html`<a class="link" href="${at}/settings">请人一起负责</a>` : ''}</p></div></aside></div>`, { title: '参与者' })
}
async function settings(pl: Place) {
  const p = pl.p!, { u, repo, at } = pl
  if (!u || !await asks(u, p)) return fail(403, '由提出问题的人决定。')
  const keep = (await core.maintainersOf(repo)).filter(k => k.name !== core.OPERATOR), shown = await shownNames(keep.map(k => k.name)), opt = (v: string, l: string, small: string) => html`<label><input type="radio" name="sees" value="${v}"${p.sees === v ? raw(' checked') : ''}><span>${l}<small>${small}</small></span></label>`
  await show(pl, 'settings', html`<div style="max-width:680px"><section><h2>谁能看到</h2><form class="stack tight" style="margin-top:10px" method="post" action="/problems/${p.id}/scope"><div class="opts">${opt('public', '公开', '校外的人也能看、能一起研究')}${opt('campus', '清华校内', '只有用清华邮箱登录的人看得到')}</div><div><button class="btn">保存</button></div></form><p class="meta" style="margin-top:8px">公开过的内容可能已经有人存了副本，改回校内只影响以后。</p></section>
    <section id="keepers"><h2>负责采纳的人</h2><p class="meta">能采纳成果、改题面、批准检验。提出问题的人可以请学生、同事或合作者一起。</p>${keep.map(k => html`<div class="row"><a href="/${k.name}">${avatar(k.name, 34)}</a><div class="grow"><a class="t" href="/${k.name}">${shown(k.name)}</a>${k.name === p.asker ? html` <span class="tag brand">提出问题</span>` : ''}</div>${k.name === p.asker ? '' : html`<form method="post" action="${at}/keepers"><input type="hidden" name="on" value="0"><button class="act" name="login" value="${k.name}">不再负责</button></form>`}</div>`)}<form class="inline w460" style="margin-top:12px" method="post" action="${at}/keepers"><input name="login" placeholder="姓名、邮箱或用户名" aria-label="姓名、邮箱或用户名" required><button class="btn" name="on" value="1">请来一起负责</button></form></section>
    <section><h2>状态</h2><p class="meta" style="margin:4px 0 10px">${p.state === 'open' ? '有了满意的答案，或者不想继续时可以关闭。内容和署名都会留着，随时能重新打开。' : '现在是关闭的，别人还能读到全部内容。'}</p><form method="post" action="/problems/${p.id}/scope"><button class="btn" name="state" value="${p.state === 'open' ? 'closed' : 'open'}">${p.state === 'open' ? '关闭这个问题' : '重新打开'}</button></form></section></div>`, { title: '设置', noStore: true })
}

export function problemPages(r: Router) {
  const B = '/open/:repo', at = async (c: Ctx) => { c.p.owner = 'open'; const pl = await place(c); return pl.p && isOpen(pl.p) ? pl : fail(404, 'Page not found.') }
  r.on('GET', B, async c => { const pl = await at(c); if (!await remind(c, pl.at, async u => { await followProblem(u, pl.p!, true); return '关注了，有了进展会提醒你。' })) await overview(pl) })
  r.on('GET', `${B}/statement`, async c => statementPage(await at(c)))
  r.on('GET', `${B}/results`, async c => results(await at(c)))
  r.on('GET', `${B}/checks`, async c => verifying(await at(c)))
  r.on('GET', `${B}/people`, async c => peoplePage(await at(c)))
  r.on('GET', `${B}/settings`, async c => settings(await at(c)))
  r.on('POST', `${B}/keepers`, async c => { const pl = await at(c), u = person(c), f = await form(c); if (!await asks(u, pl.p!)) fail(403, '由提出问题的人决定。'); const x = await personBy(f.get('login') ?? '')
    if (f.get('on') === '0' && x.name === pl.p!.asker) fail(422, '提出问题的人一直负责。'); if (f.get('on') === '1' && !await core.canRead(x, pl.repo)) fail(422, '对方还看不到这个问题：校内可见的，要用清华邮箱登录过。')
    await core.setMaintainer((await core.userByName(core.OPERATOR))!, pl.repo, x.name, f.get('on') === '1'); const name = (await shownNames([x.name]))(x.name); said(c, f.get('on') === '1' ? `${name}和你一起负责了，已经告诉 TA。` : `${name}不再负责。`); redirect(c, `${pl.at}/settings`) })
}

// 题目：题面、现场、检验各占一页，旁边是它的题卡。三份都在页面里，question.js 就地翻，不开 JS 时照样是三个地址。
// 从当前版本的题面取内容。可见范围跟随原问题，校内题不提供公开分享卡。
async function statementPage(pl: Place) {
  const { at, repo, c } = pl, s = sectionsOf(await readmeOf(repo)), p = await inStep(pl.p!, s), tip = await core.defaultTip(repo)
  const [stages, tasks, dirs, names] = await Promise.all([stagesOf([p]), tasksOf(repo), tip ? g.tree(repo.dir, tip, '') : null, shownNames([p.asker])])
  const md = (text: string) => markdown(text, { repo: at, blob: at + '/blob/main/', raw: at + '/raw/main/' }), dl = (l: [string, string][]) => l.length ? html`<dl class="question-facts">${l.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>` : ''
  const has = (...l: string[]) => (dirs ?? []).filter(e => l.includes(e.name)), files = (l: { name: string; type: string }[]) => l.map(e => html`<a href="${at}/${e.type === 'tree' ? 'tree' : 'blob'}/main/${seg(e.name)}">${icon(e.type === 'tree' ? 'folder' : 'file', '', 16)}${e.name}</a>`)
  const source = s.source || (p.source_url ? `[${p.source}](${p.source_url})` : p.source)
  const parts = [
    { key: 'question', name: '题面', text: [s.lead || p.question, s.known && `## 目前知道什么\n\n${s.known}`, s.rest, source && `## 出处\n\n${source}`], facts: [], beside: html`${files(has('README.md', '01_problem'))}${pl.keep ? html`<a href="${at}/edit/main/README.md">${icon('pencil', '', 16)}修改题面</a>` : ''}<a href="${at}/commits/main/README.md">${icon('history', '', 16)}题面改过什么</a>` },
    { key: 'scene', name: '现场', text: [unpicked(s.materials || p.materials)], facts: picksOf(s.materials || p.materials), beside: files(has('02_context', 'data', 'notebooks', 'papers', 'src', 'env')) },
    { key: 'verify', name: '检验', text: [unpicked(s.verify || p.verify)], facts: picksOf(s.verify || p.verify), beside: html`${files(has('03_verify', 'checks', 'samples', 'scienceslack.json'))}<a href="${at}/checks">${icon('shield-check', '', 16)}检验记录</a>` },
  ]
  if (p.kind && !parts[2].facts.some(x => x[0] === '检验方式')) parts[2].facts.unshift(['检验方式', p.kind])
  const on = parts.find(x => x.key === c.url.searchParams.get('part')) ?? parts[0], first = tasks.find(i => i.is === 'free')
  const next = (i: number): [string, string, string] => parts[i + 1] ? ['接着看', parts[i + 1].name, `?part=${parts[i + 1].key}`] : first ? ['第一个任务', first.title, `${at}/issues/${first.number}`] : ['接着看', '已经有的解法', `${at}/routes`]
  const url = c.origin + at + '/statement', publicCard = p.sees === 'public' && !repo.private, unit = p.org_ok_at && p.org_title || unitName(p.unit), by = p.asker ? names(p.asker) : ''
  const invite = `一起来研究「${p.title}」\n${sayOf(p)}\n题面和检验方式：${url}`
  await show(pl, on.key, html`<div class="leaf"><div>${parts.map((x, i) => { const [how, what, href] = next(i)
      return html`<section class="leaf-text" id="${x.key}" aria-label="${x.name}"${x === on ? '' : raw(' hidden="until-found"')}>${x.text.some(Boolean) ? md(x.text.filter(Boolean).join('\n\n')) : html`<p class="empty slim">暂未单独说明。可以<a class="link" href="${at}/discussion">在讨论中提问</a>。</p>`}
        ${dl(x.facts)}<p class="beside">${x.beside}</p><a class="go" href="${href}"><small>${how}</small><b>${what}</b>${icon('arrow-right', '', 16)}</a></section>` })}</div>
    <aside id="card" class="leaf-side">${paperCard({ art: plateOf(p), depth: depthOf(p), stage: stages.get(p.id), no: plateId(p) ? `0${plateId(p)}` : '', field: p.field, title: p.title, by: [by, unit].filter(Boolean).join('  ·  ') || '根据公开研究整理', code: publicCard && Buffer.byteLength(url) <= 213 ? qrcode(url, 178) : '' })}
      ${publicCard ? html`<div class="leaf-acts"><button class="quiet-act" data-poster type="button" hidden>${icon('download', '', 16)}保存题卡</button><button class="quiet-act" data-copy="${url}" type="button">${icon('link', '', 16)}复制链接</button><button class="quiet-act" data-copy="${invite}" type="button">${icon('share', '', 16)}复制邀请语</button></div><p role="status" class="meta" data-poster-note></p>` : html`<p class="meta">只对校内开放，不生成公开题卡。</p>`}</aside></div>`, { title: '题目', scripts: ['question.js'] })
}
