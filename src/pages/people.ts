// 公开主页：学术身份、研究兴趣、参与过的问题、贡献。和自己的首页是两回事，这里只列看的人看得到的。
import * as core from '../core.ts'
import { fail, type User } from '../core.ts'
import { ownedAgents } from '../agents.ts'
import { all } from '../db.ts'
import { SCHOOL } from '../house.ts'
import type { Ctx } from '../http.ts'
import { hrefOf, picture, problemsFor } from '../library.ts'
import { outcomeRows, outcomesBy } from '../outcomes.ts'
import { mark } from '../parts.ts'
import { affiliationsOf, campusMark, isCampus, shownNames, unitName } from '../people.ts'
import { profileOf } from '../profile.ts'
import { ago, avatar, html, icon, SITE } from '../render.ts'
import { page } from '../shell.ts'
import { LIVE, spaces, visible } from '../spaces.ts'
import { ofPerson, streamRows } from '../stream.ts'
import { inAgent } from '../side.ts'
import { leaveRows } from './home.ts'
import { probRows, tabRow } from './orgs.ts'
import { none } from './repo.ts'

// 我的智能体，只有我看得到的：它在等我点头的，和它的每个会话正在做哪一件
async function nowOf(u: User, a: User) {
  const [asks, works] = await Promise.all([leaveRows(u, a.name), all<{ client: string; at: number; n: number; title: string; repo: string; place: string }>(`SELECT s.client, s.at, i.number AS n, i.title, o.name || '/' || r.name AS repo, COALESCE(p.title, x.title, '') AS place FROM session_work k JOIN agent_sessions s ON s.user_id = k.user_id AND s.session = k.session
    JOIN issues i ON i.repo_id = k.repo_id AND i.number = k.issue JOIN repos r ON r.id = k.repo_id JOIN users o ON o.id = r.owner_id LEFT JOIN problems p ON p.repo_id = r.id LEFT JOIN spaces x ON x.org_id = r.owner_id AND x.kind = 'project' WHERE k.user_id = ? AND s.state = 'working' AND s.at > ? ORDER BY s.at DESC LIMIT 5`, a.id, Date.now() - LIVE)])
  return html`${asks.length ? html`<section><div class="bar"><h2>等你同意</h2></div>${asks}</section>` : ''}${works.length ? html`<section><div class="bar"><h2>正在做</h2></div>${works.map(w => html`<div class="row"><i class="dot live"></i><div class="grow"><a class="t" href="/${w.repo}/issues/${w.n}">${w.title}</a><p class="metas"><span>${w.place}</span>${w.client ? html`<span>${w.client}</span>` : ''}</p></div><span class="end">${ago(Number(w.at))}</span></div>`)}</section>` : ''}`
}

type Part = { problem: string; routes: number; adopted: number; last: number }
export async function personPage(c: Ctx) {
  const x = await core.userByName(c.p.owner)
  if (!x || (x.kind !== 'human' && x.kind !== 'agent') || x.suspended) return fail(404, 'Page not found.')
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, bot = x.kind === 'agent', me = u?.id === x.id
  // 自己打开时按没登录的人来列，不把只有项目成员看得到的事摆在「公开主页」上
  const eye = me ? null : u, [seen, sp] = await visible(eye), [read, rp] = await core.readable(eye)
  // 参与过的问题：开过几条路线、采纳了几份
  const parts = await all<Part>(`SELECT p.id AS problem, COUNT(DISTINCT CASE WHEN e.kind = 'branch_created' THEN e.id END) AS routes, (SELECT COUNT(*) FROM issues i JOIN users w ON w.id = i.author_id WHERE i.repo_id = r.id AND i.state = 'merged' AND (w.id = ? OR w.owner_id = ?)) AS adopted, MAX(e.created_at) AS last
    FROM events e JOIN repos r ON r.id = e.repo_id JOIN problems p ON p.repo_id = r.id JOIN users a ON a.id = e.actor_id WHERE (a.id = ? OR a.owner_id = ?) AND ${read} GROUP BY p.id, r.id ORDER BY MAX(e.created_at) DESC LIMIT 20`, x.id, x.id, x.id, x.id, ...rp)
  const [asked, joined, outs, orgs, news, prof, units, campus, bots, shown] = await Promise.all([bot ? [] : problemsFor(eye, "p.asker_id = ? AND p.state IN ('open', 'closed') ORDER BY p.opened_at DESC LIMIT 20", x.id), parts.length ? problemsFor(eye, `p.id IN (${parts.map(() => '?').join()})`, ...parts.map(p => p.problem)) : [], bot ? [] : outcomesBy(x),
    bot ? [] : spaces(`JOIN org_members m ON m.org_id = s.org_id WHERE m.user_id = ? AND m.state = 'active' AND s.state <> 'archived' AND u.name <> ? AND ${seen} ORDER BY array_position(ARRAY['unit', 'team', 'project'], s.kind), s.created_at LIMIT 24`, x.id, SCHOOL, ...sp), ofPerson(eye, x.id, 14), profileOf(x), bot ? [] : affiliationsOf(x.id), bot ? false : isCampus(x), bot ? [] : ownedAgents(x), shownNames([x.name, x.owner])])
  const at = new Map(joined.map(p => [p.id, p])), others = parts.filter(p => at.has(p.problem) && !asked.some(q => q.id === p.problem)), operator = x.name === core.OPERATOR, adopted = parts.reduce((n, p) => n + Number(p.adopted), 0)
  const teams = orgs.filter(s => s.kind !== 'project'), projects = orgs.filter(s => s.kind === 'project')
  const mine = bot && !!u && x.owner_id === u.id
  await page(c, { title: shown(x.name), nav: mine ? 'agents' : '', ...(mine ? inAgent(x.name, '') : {}), desc: prof.bio, body: html`<div class="wrap"><header class="person">${avatar(x.name, 92, bot)}<div class="grow"><h1>${operator ? SITE : shown(x.name)}</h1><p class="facts-line"><span class="c-quiet">@${x.name}</span>${bot ? html`<span class="tag work">智能体</span><span>由<a class="link" href="/${x.owner}">${shown(x.owner)}</a>负责</span>` : operator ? html`<span>平台账号</span>` : html`${campus ? campusMark : html`<span>校外</span>`}<span>${[...units.map(a => unitName(a.unit)), units[0]?.role].filter(Boolean).join(' · ')}</span>`}</p>${prof.bio ? html`<p class="say">${prof.bio}</p>` : ''}
      ${prof.tags.length || prof.links.length ? html`<p class="facts-line">${prof.tags.map(t => html`<a class="tag" href="/search?q=${encodeURIComponent(t)}">${t}</a>`)}${prof.links.map(l => html`<a class="act" href="${l}" rel="noopener nofollow">${icon('link', '', 14)}${l.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>`)}</p>` : ''}</div>
      <div class="acts">${me ? html`<a class="btn" href="/settings">修改资料</a>` : u && !operator ? html`<a class="btn primary" href="/messages/${x.name}">${icon('comment', '', 15)}发消息</a>` : ''}</div></header>${mine ? tabRow(inAgent(x.name, '').pages, '', `agent:${x.name}`) : ''}
    <div class="split"><div>${mine ? await nowOf(u, x) : ''}
      ${asked.length ? html`<section><div class="bar"><h2>提出的问题<span class="count">${asked.length}</span></h2></div>${await probRows(asked)}</section>` : ''}
      ${others.length ? html`<section><div class="bar"><h2>参与过的问题<span class="count">${others.length}</span></h2></div>${others.map(p => { const q = at.get(p.problem)!; return html`<div class="row"><a href="${hrefOf(q)}" tabindex="-1" aria-hidden="true">${picture(q.cover, 48)}</a><div class="grow"><a class="t" href="${hrefOf(q)}">${q.title}</a><p class="metas">${Number(p.routes) ? html`<span>${p.routes} 条研究路线</span>` : ''}${Number(p.adopted) ? html`<span class="c-ok">${p.adopted} 份成果已采纳</span>` : ''}</p></div><span class="end">${ago(Number(p.last))}</span></div>` })}</section>` : ''}
      ${outs.length ? html`<section><div class="bar"><h2>公开的成果<span class="count">${outs.length}</span></h2></div>${await outcomeRows(outs)}</section>` : ''}
      <section><div class="bar"><h2>最近做的事</h2></div>${news.length ? await streamRows(news, { pictures: false }) : none(me ? html`还没有公开的记录。在<a class="link" href="/problems">开放的问题</a>里做过的事会记在这里；项目里的事只有成员看得到，不列在这一页。` : '还没有公开的记录。')}</section></div>
    <aside class="aside">${parts.length || adopted || asked.length ? html`<div><h3>贡献</h3><dl class="facts">${asked.length ? html`<dt>提出的问题</dt><dd>${asked.length}</dd>` : ''}<dt>参与的问题</dt><dd>${parts.length}</dd><dt>研究路线</dt><dd>${parts.reduce((n, p) => n + Number(p.routes), 0)}</dd><dt>已采纳的成果</dt><dd>${adopted}</dd></dl></div>` : ''}
      ${teams.length ? html`<div><h3>院系与团队</h3>${teams.map(s => html`<div class="lead-row"><a href="/${s.name}">${mark(s, 30)}</a><a class="t" href="/${s.name}">${s.title}</a></div>`)}</div>` : ''}${projects.length ? html`<div><h3>${me ? '公开的项目' : '看得到的项目'}</h3>${projects.map(s => html`<p style="margin-bottom:6px"><a class="t" style="font-size:14.5px" href="/${s.name}">${s.title}</a></p>`)}</div>` : ''}
      ${bots.length ? html`<div><h3>智能体</h3>${bots.slice(0, 8).map(a => html`<div class="lead-row"><a href="/${a.name}">${avatar(a.name, 30, true)}</a><div><a class="t" href="/${a.name}">${a.name}</a><small>${a.seen_at ? html`${ago(a.seen_at)}来过` : '还没有开始'}</small></div></div>`)}</div>` : ''}${me ? html`<div><p class="meta">没有登录的人看到的就是这一页。和你同在一个项目、一个院系里的人，还能看到他们本来就看得到的。</p></div>` : ''}</aside></div></div>` })
}
