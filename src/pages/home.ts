// 首页。每种身份先看到自己手上的那一件：校级管理员看院系接手到哪了，系管理员看本系的征集，其余的人看最近在做的研究，刚来的人看第一步。
// 往下是等他点头的、手上别的事、别处的进展；右边是日子、智能体和可能有关的问题。
// 没登录：一句话说清这是哪里，按来的人是谁指一条路，下面就是真实在研究的问题。
import * as core from '../core.ts'
import type { User } from '../core.ts'
import { ownedAgents, waitingFor } from '../agents.ts'
import { answersHere, openLeaves } from '../asks.ts'
import { all, one } from '../db.ts'
import { callEnds, contests, dates, SENT, stageIs } from '../contests.ts'
import { sastOf, SCHOOL } from '../house.ts'
import { isNew } from '../help.ts'
import { invitation } from './edition.ts'
import { cookies, seg, type Ctx } from '../http.ts'
import { hrefOf, namesWaiting, openRoutes, picture, problemsFor, rungsOf, sayOf, type Problem } from '../library.ts'
import { coming, meetsWhere, NEXT, when } from '../meets.ts'
import { coverOf, dated, fortnight, ladder, mark, meter, type Step } from '../parts.ts'
import { affiliationsOf, isCampus, shownNames, unitName, type Shown } from '../people.ts'
import { profileOf } from '../profile.ts'
import { waitingOnMe } from '../recruit.ts'
import { ago, avatar, DAY, html, icon, type Html } from '../render.ts'
import { page } from '../shell.ts'
import { askedBy, coverSrc, dutyAsks, leadsOf, LIVE, mine, SCHOOL_DUTIES, SCHOOL_TEAMS, spaceByName, spaces, uncheckedTeams, type Asked, type Space } from '../spaces.ts'
import { around, community, ofRepo, ofSpace, hands, leadFirst, stepLine, stories, storyPage, streamRows, type Story } from '../stream.ts'
import { handover } from './admin.ts'
import { callOf, LINK, type LinkState } from './call.ts'
import { adminBy, checks, guideSteps, inviteRow, probRows, waitFor } from './orgs.ts'
import { labelled, tasksOf, type Card } from './repo.ts'

// ---- 等我处理的 ---------------------------------------------------------------------
// 每一条都能在这里直接办完，或一步走到该去的地方。首页和收件箱用同一份。
const line = (pic: unknown, title: unknown, sub: unknown, acts: unknown) => html`<div class="row todo">${pic}<div class="grow"><p>${title}</p>${sub ? html`<p class="meta">${sub}</p>` : ''}</div><div class="acts">${acts}</div></div>`
const two = (action: string, yes: string, no: string, extra: unknown = '') => html`<form class="acts" method="post" action="${action}">${extra}${raw2(yes, no)}</form>`
const raw2 = (yes: string, no: string) => html`<button class="btn sm primary" name="yes" value="1">${yes}</button><button class="btn sm" name="yes" value="0">${no}</button>`
// 智能体在等人点头的事，十分钟内有效。打开了网页提问的人，页面每隔几秒看一次有没有新的。
export const leaveRows = async (u: User, of = '') => (await openLeaves(u)).filter(q => !of || q.agent === of).map(q => line(avatar(q.agent, 34, true), html`<b>${q.agent}</b> 想请你同意这一步`, html`<code class="ask-text">${q.text}</code>`, html`<form class="acts" method="post" action="/agents/${q.agent}/answer"><input type="hidden" name="id" value="${q.id}"><button class="btn sm primary" name="answer" value="allow">允许</button><button class="btn sm" name="answer" value="deny">不允许</button></form>`))
export const watching = async (u: User) => (await answersHere(u) ? html` data-poll="/agents/asking?seen=${(await openLeaves(u)).map(q => q.id).join()}" data-every="4000"` : '')
export async function todo(u: User): Promise<Html[]> {
  const lead = "org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND role = 'admin' AND state = 'active')"
  const [invited, names, duties, teams, joins, agents, back, pulls, recruits, reviews] = await Promise.all([
    spaces("WHERE s.org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND state = 'invited')", u.id), namesWaiting(u),
    // 归学校答复的只有还没有负责人的那些，其余由各院系自己处理
    dutyAsks(`(a.name IN (SELECT x.name FROM users x JOIN spaces s ON s.org_id = x.id WHERE s.${lead})${core.isAdmin(u) ? ` OR ${SCHOOL_DUTIES}` : ''})`, u.id),
    spaces(`WHERE (${uncheckedTeams('s')} AND s.unit IN (SELECT h.unit FROM spaces h WHERE h.kind = 'unit' AND h.${lead}))${core.isAdmin(u) ? ` OR (${SCHOOL_TEAMS})` : ''} ORDER BY s.created_at LIMIT 10`, u.id),
    all<{ login: string; note: string; space: string; title: string }>(`SELECT p.name AS login, m.note, o.name AS space, s.title FROM org_members m JOIN users p ON p.id = m.user_id JOIN users o ON o.id = m.org_id JOIN spaces s ON s.org_id = m.org_id WHERE m.state = 'asked' AND m.${lead} ORDER BY m.at LIMIT 10`, u.id),
    waitingFor(u), all<{ id: string; title: string; note: string; contest: string }>("SELECT p.id, p.title, cp.note, c.title AS contest FROM contest_problems cp JOIN problems p ON p.id = cp.problem JOIN contests c ON c.id = cp.contest WHERE cp.state = 'returned' AND p.asker_id = ?", u.id),
    // 我照看的问题和项目里，别人交来还没人回应的成果
    all<{ number: number; title: string; author: string; agent: boolean; owner: string; repo: string; place: string; at: number }>(`SELECT i.number, i.title, a.name AS author, a.kind = 'agent' AS agent, o.name AS owner, r.name AS repo, COALESCE(q.title, s.title) AS place, i.created_at AS at
      FROM issues i JOIN users a ON a.id = i.author_id JOIN repos r ON r.id = i.repo_id JOIN users o ON o.id = r.owner_id LEFT JOIN problems q ON q.repo_id = r.id LEFT JOIN spaces s ON s.org_id = r.owner_id AND s.kind = 'project'
      WHERE i.head IS NOT NULL AND i.state = 'open' AND i.author_id <> ? AND COALESCE(a.owner_id, 0) <> ? AND COALESCE(q.title, s.title) IS NOT NULL AND (r.id IN (SELECT repo_id FROM maintainers WHERE user_id = ?) OR r.owner_id IN (SELECT m.org_id FROM org_members m JOIN spaces x ON x.org_id = m.org_id WHERE m.user_id = ? AND m.state = 'active' AND (m.role = 'admin' OR x.kind = 'project')))
        AND NOT EXISTS (SELECT 1 FROM timeline t WHERE t.issue_id = i.id AND t.actor_id = ?) ORDER BY i.id DESC LIMIT 8`, u.id, u.id, u.id, u.id, u.id),
    waitingOnMe(u), all<{ contest: string; title: string; n: number }>(`SELECT c.id AS contest, c.title, COUNT(*) AS n FROM contest_entries e JOIN contests c ON c.id = e.contest JOIN contest_staff s ON s.contest = c.id AND s.user_id = ? WHERE e.sha IS NOT NULL AND e.award = '' AND NOT EXISTS (SELECT 1 FROM contest_reviews r WHERE r.entry_id = e.id AND r.reviewer_id = ?) GROUP BY c.id, c.title`, u.id, u.id)])
  const shown = await shownNames([...names.map(n => n.asker), ...duties.map(d => d.login), ...joins.map(j => j.login), ...pulls.map(p => p.author)]), at = new Map((duties.length ? await all<{ name: string; title: string }>('SELECT u.name, s.title FROM spaces s JOIN users u ON u.id = s.org_id') : []).map(r => [r.name, r.title]))
  return [
    ...await leaveRows(u),
    ...invited.map(inviteRow),
    ...agents.map(x => line(icon('agent', '', 22), html`${x.agents ? `${x.device} 上的 ${x.agents.length} 个智能体` : x.name} 请求接入`, x.agents ? x.agents.map(a => a.client).join('、') : x.client, html`<a class="btn sm primary" href="/connect/${x.code}">查看并同意</a>`)),
    ...names.map(n => line(avatar(n.asker!, 34), html`<b>${shown(n.asker)}</b> 想用「${n.org_title}」的名义提出 <a class="t" href="${hrefOf(n)}">${n.title}</a>`, '只确认署名，不用审题。不同意时问题照常开放，署本人的名字。', two(`/problems/${n.id}/name`, '同意署名', '不同意'))),
    ...duties.map(d => line(avatar(d.login, 34), html`<b>${shown(d.login)}</b> 申请负责 <a class="t" href="/${d.name}">${at.get(d.name) ?? unitName(d.name) ?? d.name}</a>`, `${d.duty}${d.note ? `：${d.note}` : ''}`, two(`/${d.name}/duty/${d.user_id}`, '同意', '不同意'))),
    ...(await checks(teams)).map(x => line(mark(x.s, 34), x.what, x.why, x.acts)),
    ...joins.map(j => line(avatar(j.login, 34), html`<b>${shown(j.login)}</b> 申请加入 <a class="t" href="/${j.space}">${j.title}</a>`, j.note || '没有留言', html`<form class="acts" method="post" action="/${j.space}/members"><input type="hidden" name="login" value="${j.login}"><button class="btn sm primary" name="act" value="accept">同意</button><button class="btn sm" name="act" value="refuse">不同意</button></form>`)),
    ...recruits.map(r => line(icon('person-add', '', 22), html`<b>${r.n} 人</b>申请了 <a class="t" href="/recruits/${r.id}">${r.title}</a>`, '', html`<a class="btn sm" href="/recruits/${r.id}">去看看</a>`)),
    ...back.map(b => line(icon('pencil', '', 22), html`<a class="t" href="/problems/${b.id}">${b.title}</a> 请再改改`, `${b.contest}：${b.note}`, html`<a class="btn sm" href="/problems/${b.id}/edit">去修改</a>`)),
    ...pulls.map(p => line(avatar(p.author, 34, p.agent), html`<b>${shown(p.author)}</b> 提交了成果 <a class="t" href="/${p.owner}/${p.repo}/pull/${p.number}">${p.title}</a>`, html`${p.place} · ${ago(p.at)}`, html`<a class="btn sm" href="/${p.owner}/${p.repo}/pull/${p.number}">去看看</a>`)),
    ...reviews.map(r => line(icon('scale', '', 22), html`<b>${Number(r.n)} 份</b>成果等你评审`, r.title, html`<a class="btn sm" href="/activities/${r.contest}?tab=review">去评审</a>`))]
}

// ---- 手上的事 -----------------------------------------------------------------------
type Work = Story & { at: number; from: string; go: [href: string, label: string][]; repo?: number; own?: number; mine?: boolean }
// 自己的项目、问题和开着的路线，排在只是参与、关注的前面，除非两周没有动静
const rank = (w: Work) => w.at + (w.mine ? 14 * DAY : 0)
async function going(u: User): Promise<Work[]> {
  const [projects, drafts, problems, meets, routes] = await Promise.all([mine(u, "s.kind = 'project' AND s.state = 'active'").then(l => l.slice(0, 6)),
    problemsFor(u, "p.state = 'draft' AND (p.asker_id = ? OR EXISTS (SELECT 1 FROM problem_writers w WHERE w.problem = p.id AND w.user_id = ?)) ORDER BY p.updated_at DESC LIMIT 4", u.id, u.id),
    problemsFor(u, "p.state = 'open' AND (p.asker_id = ? OR EXISTS (SELECT 1 FROM problem_follows f WHERE f.problem = p.id AND f.user_id = ?) OR EXISTS (SELECT 1 FROM events e JOIN users x ON x.id = e.actor_id WHERE e.repo_id = p.repo_id AND (x.id = ? OR x.owner_id = ?))) ORDER BY (SELECT MAX(e.id) FROM events e WHERE e.repo_id = p.repo_id) DESC NULLS LAST LIMIT 6", u.id, u.id, u.id, u.id),
    meetsWhere(`${NEXT} AND m.org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND role = 'admin' AND state = 'active') ORDER BY m.starts_at LIMIT 3`, Date.now(), u.id), openRoutes(u)])
  const acted = new Set(problems.length ? (await all<{ id: number }>(`SELECT DISTINCT e.repo_id AS id FROM events e JOIN users x ON x.id = e.actor_id WHERE e.repo_id IN (${problems.map(() => '?').join()}) AND (x.id = ? OR x.owner_id = ?)`, ...problems.map(p => p.repo_id!), u.id, u.id)).map(r => r.id) : [])
  const sent = new Map((drafts.length ? await all<{ problem: string; state: keyof typeof SENT }>(`SELECT problem, state FROM contest_problems WHERE problem IN (${drafts.map(() => '?').join()})`, ...drafts.map(d => d.id)) : []).map(r => [r.problem, SENT[r.state]]))
  return (await Promise.all([
    ...projects.map(async (s): Promise<Work> => { const steps = await ofSpace(u, s.org_id, '', 5); const from = await one<{ problem: number; own: number }>("SELECT p.repo_id AS problem, r.id AS own FROM project_problems x JOIN problems p ON p.id = x.problem JOIN repos r ON r.owner_id = x.org_id AND r.name = 'research' WHERE x.org_id = ? ORDER BY x.created_at LIMIT 1", s.org_id)
      return { title: s.title, href: `/${s.name}`, cover: s.cover, pic: mark(s, 44), steps, repo: from?.problem, own: from?.own, mine: true, line: s.line || '还没有动静，先写下要回答的问题。', from: s.parent_title ?? '个人项目', at: steps[0]?.at ?? Number(s.created_at), go: [[`/${s.name}`, '继续研究'], [`/spaces/${s.name}/chat`, '讨论']] } }),
    // 自己开着路线的，直接回到那条路线上去写
    ...problems.map(async (p): Promise<Work> => { const steps = await ofRepo(u, p.repo_id!, 5), my = routes.find(x => x.repo.id === p.repo_id && !x.route.by?.agent)?.route; return { title: p.title, href: hrefOf(p), cover: p.cover, steps, repo: p.repo_id!, mine: p.asker_id === u.id || !!my, line: sayOf(p), from: p.asker_id === u.id ? '我提出的问题' : acted.has(p.repo_id!) ? '我参与的问题' : '我关注的问题', at: steps[0]?.at ?? Number(p.opened_at), go: my ? [[`${hrefOf(p)}/routes/${seg(my.name)}`, '接着做'], [hrefOf(p), '看问题']] : [[hrefOf(p), '打开问题'], [`${hrefOf(p)}/discussion`, '讨论']] } }),
    ...drafts.map(async (p): Promise<Work> => ({ title: p.title || '还没有标题的问题', href: `/problems/${p.id}`, cover: p.cover, steps: [], line: sayOf(p) || '还没写要弄明白什么。', from: sent.has(p.id) ? `参赛的问题 · ${sent.get(p.id)}` : '草稿', at: p.updated_at, go: [[`/problems/${p.id}/edit`, '接着写']] })),
    // 我办的活动：离开始还有几天，就当作几天前的事来排
    ...meets.map(async (m): Promise<Work> => ({ title: m.title, href: `/meets/${m.id}`, cover: '', steps: [], line: `${when(m)}${m.place ? ` · ${m.place}` : ''}，${m.coming ? `${m.coming} 人报名` : '还没有人报名'}`, from: m.space_title, at: 2 * Date.now() - m.starts_at, go: [[`/meets/${m.id}`, '看报名'], [`/meets/${m.id}/poster`, '海报']] }))])).sort((a, b) => rank(b) - rank(a))
}

// ---- 刚来的人：按身份给不同的几步 --------------------------------------------------------
async function firstSteps(u: User, role: string, unit: string, placed: boolean, campus: boolean, orgs: Space[], duty: Asked | undefined, shown: Shown, ready: string): Promise<Step[]> {
  const n = (await one<Record<'asked' | 'follows' | 'agents' | 'projects' | 'leads' | 'teams', number>>(`SELECT (SELECT COUNT(*) FROM problems WHERE asker_id = ?) AS asked, (SELECT COUNT(*) FROM problem_follows f JOIN problems p ON p.id = f.problem WHERE f.user_id = ? AND COALESCE(p.asker_id, 0) <> ?) AS follows, (SELECT COUNT(*) FROM users WHERE owner_id = ? AND kind = 'agent') AS agents,
    (SELECT COUNT(*) FROM org_members m JOIN spaces s ON s.org_id = m.org_id AND s.kind = 'project' WHERE m.user_id = ? AND m.state = 'active') AS projects, (SELECT COUNT(*) FROM org_members m JOIN spaces s ON s.org_id = m.org_id AND s.kind = 'unit' WHERE m.user_id = ? AND m.role = 'admin') AS leads,
    (SELECT COUNT(*) FROM org_members m JOIN spaces s ON s.org_id = m.org_id AND s.kind = 'team' WHERE m.user_id = ? AND m.state = 'active') AS teams`, u.id, u.id, u.id, u.id, u.id, u.id, u.id))!
  const has = (k: keyof typeof n) => Number(n[k]) > 0, go = (href: string, l: string) => html`<a class="btn primary" href="${href}">${l}</a>`
  // 校外合作者是被请进某个项目的，不催他绑清华邮箱
  const id: Step | '' = campus ? { done: placed, title: '写上你的院系', text: '本院系的问题、活动和团队会直接出现在这里。', act: go('/welcome', '去填写') } : has('projects') ? '' : { done: false, title: '绑定清华邮箱', text: '在校的话，绑定以后能看到校内的问题，也能提出问题、建项目。校外合作者不用，等项目负责人邀请就行。', act: go('/settings/account', '去绑定') }
  const agent: Step = { done: has('agents'), title: '接入你的智能体', text: '让它先读问题、查已有的研究、跑一次别人的结果。', act: go('/connect', '接入') }
  const list = (role === '教务与行政' && !unit ? [{ done: has('follows') || has('teams') || has('projects'), title: '看看全校在研究什么', text: `各院系公开的问题和进展都能看，感兴趣的可以关注。${await adminBy()}`, act: html`${go('/progress', '看研究进展')}<a class="btn" href="/orgs">院系与团队</a>` }]
    : role === '教务与行政' ? [id, { done: has('leads'), ...(duty ? { title: waitFor(duty, shown), text: html`你申请负责${duty.title}（${duty.duty}），${ago(duty.at)}递交。答复会发到你的邮箱，在这里也看得到。`, act: html`<a class="btn primary" href="/guide/office">先看看要做哪几件事</a><a class="btn" href="/${duty.name}">${duty.title}的主页</a>` }
      : { title: '负责本院系的主页', text: '主页已经在了。确认职责后，可以邀请同事、转发征集通知、看本系参与情况。', act: go(`/${unit}`, '去看看') }) }]
    : /教师|研究人员|博士后|工程/.test(role) ? [id, { done: has('asked'), title: '提出一个科学问题', text: '写清要弄明白什么、知道什么、怎样算有进展，大约十分钟。公开还是只给校内看由你定。', act: go('/problems/new', '开始写') },
        { done: has('teams') || has('projects'), title: '给课题组建主页', text: '讨论、资料和成果都留在里面，学生毕业了也不丢。', act: go('/orgs/new', '建课题组') }, agent]
      : [id, { done: has('follows') || has('asked'), title: ready ? '挑一件小事动手' : '找一个感兴趣的问题', text: ready ? '下面几件都写好了从哪里开始，挑一件接下来。想先看看的，读一道问题，关注以后有进展会告诉你。' : '先读目前知道什么、还有什么值得做，关注以后有进展会告诉你。', act: ready ? html`${go(ready, '从第一件开始')}<a class="btn" href="/problems">看全部问题</a>` : go('/problems', '看全部问题') }, agent,
        { done: has('projects') || has('teams'), title: '找同伴，一起开始', text: '看看谁在找人，也可以自己发一条。', act: html`${go('/recruits', '看招募')}${unit && !orgs.some(o => o.form === '学生科协') ? html`<a class="btn" href="/${sastOf(unit)}">本院系的科协</a>` : ''}` }]).filter(x => x !== '')
  // 做成了第一件正事，这几步就收起来
  return list.every(x => x.done) || ((!id || id.done) && (has('projects') || has('asked') || has('leads'))) ? [] : list
}

// 刚来的同学现在就能接手的：开放的问题里每道挑一件没人在做的，标了「适合新手」的在前
async function readyTasks(u: User, unit: string): Promise<{ p: Problem; t: Card }[]> {
  const list = await problemsFor(u, "p.state = 'open' ORDER BY (p.unit = ?)::int DESC, p.opened_at DESC LIMIT 10", unit), easy = (t: Card) => Number(labelled(t, 'starter'))
  const found = await Promise.all(list.map(async p => { const repo = await core.repoById(p.repo_id!), [t] = repo ? (await tasksOf(repo)).filter(i => i.is === 'free').sort((a, b) => easy(b) - easy(a)) : []; return t ? [{ p, t }] : [] }))
  return found.flat().sort((a, b) => easy(b.t) - easy(a.t)).slice(0, 3)
}

// ---- 首屏的那一件 --------------------------------------------------------------------
// photo 是校园照片，铺在远处；art 是问题的图，完整地放在右边
type Lead = { from: unknown; title: unknown; href?: string; text?: unknown; more?: unknown; acts: unknown; photo?: string; art?: string }
// 院系都接手以后这一件就过去了，首屏让给别的
async function schoolLead(): Promise<Lead | undefined> {
  const [{ done, none, fresh, late, title, graph }, s] = await Promise.all([handover(), spaceByName(SCHOOL)])
  return done ? undefined : { from: html`${s ? mark(s, 26) : ''}<a href="/orgs">全校</a>`, photo: s ? coverOf(s) : coverSrc('library'), title,
    more: graph, acts: html`${none ? html`<a class="btn primary" href="/admin/units?state=none">请院系负责人</a>` : ''}${fresh ? html`<a class="btn${none ? '' : ' primary'}" href="/admin">把写好的 ${fresh} 条发出去</a>` : ''}${late ? html`<a class="btn${none || fresh ? '' : ' primary'}" href="/admin/units?state=late">提醒还没来的 ${late} 个</a>` : ''}<a class="btn" href="/admin">全校管理</a>` }
}
async function unitLead(c: Ctx, u: User, s: Space): Promise<Lead> {
  // 谁还没写，只有单独发过链接的才说得出；从群里来的只数交上来的
  const k = await callOf(c, u, s), got = k.links.count('got'), named = k.links.named.length, late = k.links.named.filter(l => l.state !== 'got').length, sent = `/${s.name}?tab=call#sent`, from = html`${mark(s, 26)}<a href="/${s.name}">${s.title}</a>`, photo = coverOf(s)
  if (!k.x) return { from, photo, title: '本系在研究什么', text: s.line, acts: html`<a class="btn primary" href="/${s.name}">看主页</a><a class="btn" href="/${s.name}?tab=manage">管理</a>` }
  const due = callEnds(k.left)
  return { from, photo, title: got ? `收到 ${got} 个问题` : due, href: got ? sent : undefined, text: html`<a href="${k.x.id === 'ai4s-2027' ? invitation(s.unit) : `/activities/${k.x.id}`}">${k.x.title}</a>${got ? `，${due}` : ''}`, more: named ? meter((Object.keys(LINK) as LinkState[]).map(x => [LINK[x], k.links.count(x), sent])) : '',
    acts: html`<button class="btn primary" type="button" data-copy="${k.text()}">${icon('copy', '', 15)}复制征集通知</button><a class="btn" href="${sent}">${late ? `提醒还没写完的 ${late} 位` : '单独发给老师'}</a>` }
}
async function workLead(u: User, w: Work): Promise<Lead> {
  const rungs = w.repo ? await rungsOf(u, { repo_id: w.repo }, w.own) : null, shown = await shownNames([...w.steps.map(x => x.who), ...rungs?.list.map(x => x.who) ?? []])
  const [now] = w.steps, who = hands(w), [main, ...rest] = w.go
  return { from: w.from, title: w.title, href: w.href, art: w.cover, text: now ? stepLine(now, w, shown) : w.line, more: now ? html`${now.text ? html`<p class="desk-words clip3">${now.text}</p>` : ''}${rungs ? ladder(rungs.metric, rungs.list.map(x => ({ who: x.start ? '起步做法' : shown(x.who), score: x.score }))) : ''}<p class="metas"><span class="avs">${who.map(x => html`<a href="/${x.who}">${avatar(x.who, 26, x.agent)}</a>`)}</span><span class="c-quiet">${ago(now.at)}</span></p>` : '',
    acts: html`<a class="btn primary" href="${main[0]}">${main[1]}</a>${rest.map(([href, l]) => html`<a class="btn" href="${href}">${l}</a>`)}` }
}
const stepLead = (list: Step[], photo: string, from: unknown = '从这里开始'): Lead => { const now = list.find(x => !x.done)!
  return { from, photo, title: now.title, text: now.text, acts: now.act, more: list.length > 1 ? html`<ol class="desk-steps">${list.map((x, i) => html`<li${x === now ? html` aria-current="step"` : ''}><span>${x.done ? icon('check', '', 13) : i + 1}</span>${x.title}</li>`)}</ol>` : '' }
}
const pickLead = (p: Problem): Lead => ({ from: unitName(p.unit) || '科学问题', title: p.title, href: hrefOf(p), art: p.cover, text: sayOf(p), acts: html`<a class="btn primary" href="${hrefOf(p)}">看看这个问题</a><a class="btn" href="/problems">别的问题</a>` })
const top = (hello: unknown, l: Lead) => html`<header class="desk-top${l.photo ? ' far' : ''}">${l.photo ? html`<img class="desk-photo" src="${l.photo}" alt="">` : ''}<div class="desk-in"><p class="desk-hello">${hello}${!l.photo ? html`<a class="desk-edition" href="/chronicle">科学发现年表 ↗</a>` : ''}</p>
  <div class="desk-say"><p class="desk-from">${l.from}</p><h1>${l.href ? html`<a href="${l.href}">${l.title}</a>` : l.title}</h1>${l.text ? html`<p class="desk-text">${l.text}</p>` : ''}${l.more ?? ''}<div class="acts">${l.acts}</div></div>${l.art && !l.photo ? html`<a class="desk-art" href="${l.href}" tabindex="-1" aria-hidden="true"><img src="${l.art}" alt=""></a>` : ''}</div></header>`

const hello = () => { const h = new Date(Date.now() + 8 * 3_600_000).getUTCHours(); return h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好' }
async function home(c: Ctx, u: User) {
  const admin = core.isAdmin(u), [units, campus, waiting, work, near, orgs, heads, agents, meets, open, p, asks] = await Promise.all([affiliationsOf(u.id), isCampus(u), todo(u), going(u), around(u, 24), mine(u, "s.kind IN ('unit', 'team')"), mine(u, "s.kind = 'unit' AND m.role = 'admin'"), ownedAgents(u), coming(u, 'TRUE', [], 4), contests(), profileOf(u), askedBy(u)])
  // 手上已经有事的人，首屏就是那件事；新手的几步只给刚来的。带着一个团队来的，先把团队用起来
  const unit = units[0]?.unit ?? '', role = units[0]?.role ?? '', shown = await shownNames([u.name, ...asks.flatMap(a => a.by)]), bid = asks.find(a => a.duty), anew = !admin && !heads.length && !work.length
  const [led] = anew ? await mine(u, "s.kind = 'team' AND m.role = 'admin'") : [], use = led ? await guideSteps(led, (await leadsOf(led)).length) : [], mineFirst = use.some(x => !x.done)
  const ready = anew && !mineFirst && !/教师|研究人员|博士后|教务/.test(role) ? await readyTasks(u, unit) : []
  const first = mineFirst ? use : anew ? await firstSteps(u, role, unit, units.length > 0, campus, orgs, bid, shown, ready[0] ? `${hrefOf(ready[0].p)}/issues/${ready[0].t.number}` : '') : [], words = p.tags.filter(t => t.length > 1).slice(0, 6)
  const picks = await problemsFor(u, `p.state = 'open' AND COALESCE(p.asker_id, 0) <> ? AND NOT EXISTS (SELECT 1 FROM problem_follows f WHERE f.problem = p.id AND f.user_id = ?) ORDER BY (p.unit = ?)::int${words.map(() => ' + 2 * (p.title || p.question || p.field ILIKE ?)::int').join('')} DESC, p.opened_at DESC LIMIT 6`, u.id, u.id, unit, ...words.map(w => `%${w}%`))
  // 手上已经有的不在「最近」里再出现一遍；和我有关的在前，不够就用全站的补
  const held = new Set(work.map(w => w.href)), fresh = (l: Story[]) => l.filter(s => !held.has(s.href) && !!held.add(s.href)), others = [...fresh(stories(near)), ...fresh(stories(await community(u, 30)))].slice(0, 6)
  const busy = new Map((agents.length ? await all<{ id: number; doing: string | null; at: number | null; title: string | null; last: number | null }>(`SELECT u.id, w.doing, w.at, l.title, l.last FROM users u
    LEFT JOIN LATERAL (SELECT i.title AS doing, a.at FROM session_work k JOIN agent_sessions a ON a.user_id = k.user_id AND a.session = k.session AND a.state = 'working' AND a.at > ? JOIN issues i ON i.repo_id = k.repo_id AND i.number = k.issue WHERE k.user_id = u.id ORDER BY a.at DESC LIMIT 1) w ON TRUE
    LEFT JOIN LATERAL (SELECT COALESCE(q.title, s.title) AS title, e.created_at AS last FROM events e JOIN repos r ON r.id = e.repo_id AND r.owner_id <> u.id LEFT JOIN problems q ON q.repo_id = r.id LEFT JOIN spaces s ON s.org_id = r.owner_id AND s.kind = 'project' WHERE e.actor_id = u.id ORDER BY e.id DESC LIMIT 1) l ON TRUE
    WHERE u.id IN (${agents.map(() => '?').join()})`, Date.now() - LIVE, ...agents.map(a => a.id)) : []).map(r => [r.id, r]))
  const duty = admin ? await schoolLead() : heads[0] && await unitLead(c, u, heads[0]), lead = duty ?? (first.length ? mineFirst ? stepLead(first, coverOf(led), html`${mark(led, 26)}<a href="/${led.name}">${led.title}</a>`) : stepLead(first, coverOf({ name: unit || u.name, kind: 'unit', cover: '' })) : work[0] ? await workLead(u, work[0]) : picks[0] ? pickLead(picks[0]) : stepLead([{ done: false, title: '提出一个科学问题', text: '写清要弄明白什么、知道什么、怎样算有进展。', act: html`<a class="btn primary" href="/problems/new">开始写</a>` }], coverSrc('gate')))
  const more = !duty && !first.length ? work.slice(1) : work
  // 一张图在一页里只出现一次，再来就只写字
  const seen = new Set([lead.art]), bare = <T extends Story>(l: T[]) => l.map(s => (s.cover && seen.has(s.cover) ? { ...s, cover: '' } : (seen.add(s.cover), s)))
  const mineToo = bare(more.slice(0, 6)), { lead: head, list: news } = leadFirst(bare(others))
  const days = [...open.flatMap(x => x.stages.filter(s => stageIs(s) === 'now' && s.to).map(s => ({ on: Date.parse(`${s.to}T12:00:00+08:00`), href: `/activities/${x.id}`, title: `${s.name}截止`, sub: x.title, note: x.notice }))), ...meets.map(m => ({ on: m.starts_at, href: `/meets/${m.id}`, title: m.title, sub: `${when(m).split(' ').slice(4).join(' ')} · ${m.place || '地点待定'}` }))].sort((a, b) => a.on - b.on).slice(0, 4)
  const ask = !admin && !heads.length && role !== '教务与行政' ? picks.filter(x => (!held.has(hrefOf(x)) || first.length) && !ready.some(r => r.p.id === x.id)).slice(0, 3) : []
  const journal = (c.url.searchParams.get('desk') ?? cookies(c.req).sm_desk) === 'journal' && !duty && !first.length
  const welcome = html`${hello()}，${shown(u.name)}${isNew(u, cookies(c.req)) ? html`<a class="act" href="/?tour=1" data-tour>${icon('compass', '', 15)}认识一下界面</a>` : ''}`
  await page(c, { title: '首页', nav: 'home', noStore: true, body: html`<div class="org desk${journal?' journal':''}"${await watching(u)}>${journal ? html`<header class="journal-head">
      <div><p class="plate-meta">${new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'})}　 /　个人工作台</p>
      <h1>${welcome}</h1><p>${waiting.length ? `有 ${waiting.length} 件事等你处理` : '暂时没有待处理的事'}　<a class="more" href="/inbox">打开收件箱 →</a></p></div>
      <a class="front-plate" href="/chronicle"><img src="/static/edition/current.jpg" alt="圆柱后的涡街"><span>图版 XV　·　科学发现年表 ↗</span></a></header>` : top(welcome, lead)}
    <div class="split"><div>
      ${waiting.length ? html`<section><div class="bar"><h2>等你处理<span class="count">${waiting.length}</span></h2>${waiting.length > 4 ? html`<a class="more" href="/inbox">全部</a>` : ''}</div>${waiting.slice(0, 4)}</section>` : ''}
      ${ready.length ? html`<section><div class="bar"><h2>现在就能接手的</h2></div>${ready.map(({ p, t }) => html`<div class="row"><a href="${hrefOf(p)}/issues/${t.number}" tabindex="-1" aria-hidden="true">${picture(p.cover, 46)}</a><div class="grow"><a class="t" href="${hrefOf(p)}/issues/${t.number}">${t.title}</a>${labelled(t, 'starter') ? html` <span class="tag ok">适合新手</span>` : ''}<p class="sub clip">${p.title}</p></div><a class="btn sm" href="${hrefOf(p)}/issues/${t.number}">看看要做什么</a></div>`)}</section>` : ''}
      ${more.length ? html`<section><div class="bar"><h2>手上的事</h2><a class="more" href="/projects">我的项目</a></div>${await storyPage(mineToo.map(w => ({ ...w, tag: w.from })), { big: false })}</section>` : ''}
      ${news.length ? html`<section><div class="bar"><h2>研究进展</h2><a class="more" href="/progress">全部</a></div>${await storyPage(news, { big: !!head, u })}</section>` : ''}</div>
    <aside class="aside">${journal ? html`<div class="resume-work"><h3>继续研究</h3>
      ${lead.art ? picture(lead.art, 280) : ''}<h2>${lead.title}</h2>${lead.text ? html`<p class="meta">${lead.text}</p>` : ''}${lead.more ?? ''}<div class="acts">${lead.acts}</div></div>` : ''}${asks.length && !(bid && first.length && !mineFirst) ? html`<div><h3>等对方答复</h3><div class="lines">${asks.map(a => html`<div><a class="t" href="/${a.name}">${a.title}</a><small>${a.duty ? '申请负责' : '申请加入'}，${waitFor(a, shown)} · ${ago(a.at)}</small></div>`)}</div></div>` : ''}${days.length ? html`<div><h3>日程</h3>${fortnight(days.map(d => d.on))}${days.map(d => dated(d.on, d.href, d.title, d.sub))}${[...new Set(days.map(d => 'note' in d && d.note))].filter(Boolean).map(t => html`<p class="meta" style="margin-top:10px">${t}</p>`)}</div>` : ''}
      ${open.some(x => x.id === 'ai4s-2027' && x.stages.some(s => stageIs(s) === 'now')) ? html`<div class="desk-event"><h3>科学智能开放挑战赛</h3><a href="/activities/ai4s-2027">比赛首页</a><a href="/challenge/">挑战赛征题</a><a href="/challenge/questions">问题广场</a><a href="/activities/ai4s-2027?tab=call">征题邀请</a><a href="/activities/ai4s-2027?tab=work">参赛工作台 →</a></div>` : ''}
      ${agents.length ? html`<div><h3>我的智能体</h3>${agents.slice(0, 4).map(a => { const b = busy.get(a.id); return html`<div class="lead-row"><a href="/${a.name}">${avatar(a.name, 32, true)}</a><div><a class="t" href="/${a.name}">${a.name}</a>${b?.doing ? html`<i class="dot live" title="正在工作"></i>` : ''}<small>${b?.doing ? html`正在做「${b.doing}」` : b?.title ? html`${b.title} · ${ago(Number(b.last))}` : '还没有开始工作'}</small></div></div>` })}</div>` : ''}
      ${ask.length ? html`<div><h3>可能和你有关</h3>${ask.map(x => html`<a class="pick" href="${hrefOf(x)}">${x.cover ? picture(x.cover, 46) : ''}<span><b>${x.title}</b><small>${unitName(x.unit)}</small></span></a>`)}</div>` : ''}</aside></div></div>` })
}

// ---- 没登录 -------------------------------------------------------------------------
const PATHS: [string, string, string, string][] = [
  ['/guide/office', 'landmark', '我是院系老师', '接手本院系的主页，把征集转给老师，看本系参与情况'],
  ['/guide/ask', 'planet', '我有一个科学问题', '十分钟写清楚，请人一起研究，进展会告诉你'],
  ['/guide/research', 'flask-conical', '我想参与研究', '找一个问题，读已有的进展，带着智能体接着做'],
  ['/guide/sast', 'users', '我在学生科协', '认领本系科协的主页，办活动，帮同学找问题和队友'],
  ['/guide/lab', 'microscope', '我在课题组或实验室', '给组里一个长期的地方，日常研究也放在这里']]
async function landing(c: Ctx) {
  const [problems, news, open, n] = await Promise.all([problemsFor(null, "p.state = 'open' ORDER BY (SELECT MAX(e.id) FROM events e WHERE e.repo_id = p.repo_id) DESC NULLS LAST LIMIT 5"), community(null, 6), contests(), one<{ ideas: number }>("SELECT COUNT(*) AS ideas FROM problems WHERE state = 'idea'")])
  const on = open.flatMap(x => x.stages.filter(s => stageIs(s) === 'now').map(s => ({ x, s })))
  await page(c, { title: '首页', desc: '清华大学科学智能平台：师生在这里提出科学问题，和同伴、智能体一起研究，把经得起验证的进展留下来。', body: html`<div class="wrap"><header class="open frontispiece"><div><p class="plate-meta">清华大学 · 科学智能平台</p>
      <h1>清华的科学问题，<br>大家一起研究</h1><p class="lead">从一个实验里的疑问开始。找到同伴，带上智能体，留下别人能复现的研究进展。</p>
      <div class="acts"><a class="btn primary lg" href="/problems">浏览科学问题</a><a class="btn lg" href="/problems/new">提出一个问题</a></div>
      <nav class="edition-links" aria-label="挑战赛征题"><a href="/challenge/">挑战赛征题</a><a href="/challenge/questions">问题广场</a><a href="/challenge/#board">点赞榜</a></nav></div>
      <a class="front-plate" href="/chronicle?plate=15"><img src="/static/edition/current.jpg" alt="圆柱后的涡街"><span>图版 XV　圆柱后的涡街　·　科学发现年表 ↗</span></a></header>
    ${on.map(({ x, s }) => html`<a class="note callout" href="${x.id === 'ai4s-2027' ? '/challenge/' : '/activities/'+x.id}">${icon('trophy', '', 18)}<span class="grow"><b>${x.title}</b>　${s.name} ${dates(s)}${x.notice ? `，${x.notice}` : ''}</span>${icon('arrow-right', '', 16)}</a>`)}
    <div class="split"><div><section><div class="bar"><h2>正在研究的问题</h2><a class="more" href="/problems">全部</a></div>${await probRows(problems)}${Number(n!.ideas) ? html`<p class="meta" style="margin-top:12px">另有 ${Number(n!.ideas)} 道从各院系公开工作里整理的<a class="link" href="/problems?show=idea">拟案</a>，等熟悉的老师同学来接手。</p>` : ''}</section>
      ${news.length ? html`<section><div class="bar"><h2>最近的进展</h2><a class="more" href="/progress">全部</a></div>${await streamRows(news)}</section>` : ''}</div>
    <aside class="aside"><div><h3>你是哪一位</h3><div class="paths">${PATHS.map(([href, i, b, small]) => html`<a href="${href}">${icon(i, '', 19)}<span><b>${b}</b><small>${small}</small></span></a>`)}</div></div></aside></div></div>` })
}
export const homePage = (c: Ctx) => { const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null; return u ? home(c, u) : landing(c) }
