// 一道科学问题（/open/<短名>）和一个项目（/<项目>/research）里共用的几页：讨论、任务、研究路线、成果提交、检验、资料。
// 两边是同一个仓库、同一套说法，只有页头不同。谁能写由内核判断（core.pushDenial 等），页面上的按钮只是提示。
import { standings } from '#forge/issues.ts'
import * as core from '../core.ts'
import { fail, type Issue, type Repo, type User } from '../core.ts'
import { commitFiles, type File } from '../commit.ts'
import { one } from '../db.ts'
import * as g from '../git.ts'
import { body as readBody, form, MIME, redirect, seg, send, type Ctx, type Router } from '../http.ts'
import { asks, bestOf, followProblem, picture, problemOf, sayOf, type Problem } from '../library.ts'
import { filesAt } from '../outcomes.ts'
import { toAgent } from '../parts.ts'
import { person, shownNames, unitName, who, type Shown } from '../people.ts'
import { ago, avatar, blankslate, codeLines, diffView, flash, html, icon, markdown, plain, raw, statusIcon } from '../render.ts'
import { routeKind, routeNotes, routeTitle, type Route, type RouteKind } from '../route-notes.ts'
import { page, said } from '../shell.ts'
import { inSpace, viewOf, type Tab, type View } from '../side.ts'
import { peopleOf, slugFor, spaceByName } from '../spaces.ts'
import { or } from './account.ts'
import { inner, tabRow } from './orgs.ts'

// ---- 在哪里 -------------------------------------------------------------------------
export type Place = { c: Ctx; u: User | null; repo: Repo; at: string; title: string; p?: Problem; v?: View; write: boolean; keep: boolean; pages?: Promise<Tab[]> }
export async function place(c: Ctx): Promise<Place> {
  const repo = await core.repoByName(c.p.owner, c.p.repo)
  if (!repo || !await core.canRead(c.user, repo)) return fail(404, 'Page not found.')
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, p = await problemOf(repo), s = p ? undefined : await spaceByName(repo.owner)
  if (!p && !(s?.kind === 'project' && s.repo_id === repo.id)) return fail(404, 'Page not found.')
  const [write, keep] = await Promise.all([core.canWrite(u, repo), core.isMaintainer(u, repo)])
  return { c, u, repo, at: `/${repo.owner}/${repo.name}`, title: p?.title ?? s!.title, p, v: s && await viewOf(c, s), write, keep }
}
// 文件和历史登录后才看：和内核对接口、git 的规矩一致
const code = (pl: Place) => { if (core.codeDenial(pl.c.user)) fail(401, 'Sign in first.') }
type Tally = Record<'talks' | 'tasks' | 'waiting' | 'adopted', number>
export const tally = async (repo: Repo): Promise<Tally> => Object.fromEntries(Object.entries((await one<Tally>(`SELECT COUNT(*) FILTER (WHERE head IS NULL AND ',' || labels || ',' LIKE '%,question,%') AS talks, COUNT(*) FILTER (WHERE head IS NULL AND state = 'open' AND ',' || labels || ',' NOT LIKE '%,question,%') AS tasks,
  COUNT(*) FILTER (WHERE head IS NOT NULL AND state = 'open') AS waiting, COUNT(*) FILTER (WHERE state = 'merged') AS adopted FROM issues WHERE repo_id = ?`, repo.id))!).map(([k, v]) => [k, Number(v)])) as Tally
// 一个问题的几页。固定在左边的，侧栏里列的也是这几页
const pagesOf = (pl: Place) => pl.pages ??= (async (): Promise<Tab[]> => {
  const [n, routes, own] = await Promise.all([tally(pl.repo), routeNotes(pl.repo), asks(pl.u, pl.p!)]), { at } = pl
  return [['', at, '概览'], ['statement', `${at}/statement`, '题目', undefined, false, 'book'], ['tasks', `${at}/issues`, '任务', n.tasks], ['routes', `${at}/routes`, '解法', routes.length], ['files', `${at}/tree`, '材料'], ['chat', `${at}/discussion`, '讨论', n.talks],
    ...(own ? [['settings', `${at}/settings`, '设置', undefined, true] as Tab] : [])]
})()
// 一栏里有好几页的，页名排在栏目下面。哪一栏都在同一个位置上，换页时只换下面的内容
const UNDER: Record<string, [tab: string, path: string, label: string][]> = {
  statement: [['question', 'statement', '题面'], ['scene', 'statement?part=scene', '现场'], ['verify', 'statement?part=verify', '检验']],
  routes: [['routes', 'routes', '研究路线'], ['outcomes', 'results', '成果'], ['checks', 'checks', '验证']],
  chat: [['chat', 'discussion', '讨论'], ['people', 'people', '参与者']] }
const groupOf = (tab: string) => Object.keys(UNDER).find(k => UNDER[k].some(x => x[0] === tab)) ?? tab
export const problemTabs = async (pl: Place, on: string) => {
  const { at } = pl, p = pl.p!, group = groupOf(on), under = UNDER[group]
  // 标题滚过去以后，题名和小图站到这一行的末尾
  return html`${tabRow(await pagesOf(pl), group, `problem:${p.id}`, html`<a class="again" href="#main" tabindex="-1" aria-hidden="true">${picture(p.cover, 30)}<span>${p.title}</span></a>`)}
    ${under ? html`<nav class="problem-parts" aria-label="${{ statement: '题目', routes: '解法', chat: '讨论' }[group]}">${under.map(([key, to, label]) => html`<a href="${at}/${to}"${key === on ? raw(' aria-current="page"') : ''}>${label}</a>`)}</nav>` : ''}`
}
export const inProblem = async (pl: Place, on: string) => ({ nav: 'problems', at: `problem:${pl.p!.id}`, sect: groupOf(on), pages: await pagesOf(pl) })
export const problemTags = (p: Problem) => html`${p.state === 'closed' ? html`<span class="tag">已关闭</span>` : ''}${p.sees === 'campus' ? html`<span class="tag">${icon('lock', '', 12)}清华校内</span>` : ''}`
// at：题目自己的页面，写着是哪道题。概览的标题就在下面，这里只写它来自哪个院系
export const crumbOf = (p: Problem, acts?: unknown, at = '') => html`<div class="crumb"><a href="/problems${p.state === 'idea' ? '?show=idea' : ''}">科学问题</a>${at ? html`<a class="crumb-name" href="${at}">${picture(p.cover, 30)}<h1>${p.title}</h1></a>${problemTags(p)}` : p.unit ? html`<a href="/${p.unit}?tab=problems">${unitName(p.unit)}</a>` : ''}${acts ? html`<div class="acts">${acts}</div>` : ''}</div>`
// 换页时外框不动、图版接着走：浏览器自己的跨页过渡，只在目录和题目的几页上开
export const STILL = raw('<style>@media(prefers-reduced-motion:no-preference){@view-transition{navigation:auto}}</style>')
type Shape = { title?: string; acts?: unknown; status?: number; scripts?: string[]; noStore?: boolean }
export async function show(pl: Place, tab: string, body: unknown, o: Shape = {}) {
  const { p, v } = pl
  await page(pl.c, { title: o.title ? `${o.title} · ${pl.title}` : pl.title, ...(v ? { ...inSpace(v.s), sect: tab } : await inProblem(pl, tab)), private: !!pl.repo.private, desc: p ? sayOf(p) : v?.s.line, image: p?.cover ?? v?.s.cover, status: o.status, scripts: o.scripts, noStore: o.noStore,
    body: v ? await inner(v, tab, body, o.acts, o.title) : html`<div class="wrap problem-page">${STILL}${crumbOf(p!, o.acts, pl.at)}${await problemTabs(pl, tab)}${body}</div>` })
}
// 一个任务、一条路线、一份成果自己的标题。项目里它就是这一页的大标题；问题页上面已经有问题的标题
const ownTitle = (pl: Place, t: string) => (pl.v ? html`<h1>${t}</h1>` : html`<h2>${t}</h2>`)
const signin = (pl: Place, l: string) => html`<p class="note">${icon('person')}<span><a class="link" href="/login?next=${encodeURIComponent(pl.c.url.pathname)}">登录</a>以后${l}。</span></p>`
const none = (text: unknown) => html`<p class="empty slim">${text}</p>`
// 写东西的地方都写明谁会看到，不用自己去猜
const audience = ({ p, v }: Place) => { const to = p?.sees ?? v!.s.sees; return to === 'public' ? '公开，不登录也看得到，署你的名字。' : to === 'campus' ? '清华校内的人看得到，署你的名字。' : to === 'team' ? `项目成员和${v!.s.parent_title}的人看得到。` : '只有项目成员看得到。' }
// 说明里用反引号写的文件名，仓库里真有这个文件，就能点开
async function linked(pl: Place, text: string) {
  const sha = text.includes('`') && !core.codeDenial(pl.c.user) ? await core.defaultTip(pl.repo) : null, have = new Set(sha ? (await filesAt(pl.repo, sha)).map(f => f.path) : [])
  return !have.size ? text : text.split(/(```[\s\S]*?```)/).map((part, i) => i % 2 ? part : part.replace(/(?<![`[])`([^`\n]+)`(?!`)/g, (m, f: string) => have.has(f) ? `[${m}](${pl.at}/blob/main/${seg(f)})` : m)).join('')
}
export const labelled = (i: Pick<Issue, 'labels'>, l: string) => core.labelsOf(i).includes(l)
const isTalk = (i: Pick<Issue, 'labels'>) => labelled(i, 'question')
// 谁：人写姓名，智能体写它的名字并标出来
export const by = (login: string | null, agent: unknown, shown: Shown, size = 0) => html`<span class="metas" style="display:inline-flex;gap:5px">${who(login, shown, size, !!agent)}${agent ? html`<span class="tag work">智能体</span>` : ''}</span>`

// ---- 交给智能体的话：写清在哪、做哪一件、做到哪停 ------------------------------------------
export function agentWork(pl: Pick<Place, 'c' | 'at' | 'title' | 'p' | 'repo'>, o: { task?: Pick<Issue, 'number' | 'title'>; route?: Route; read?: boolean } = {}) {
  const { c, at, title, p } = pl, url = c.origin + at
  return `请帮我研究水木研智上的${p ? '科学问题' : '项目'}「${title}」：${p ? url : `${c.origin}/${pl.repo.owner}`}
1. 先读 ${c.origin}/skill.md，用我的账号接入。仓库是 ${pl.repo.owner}/${pl.repo.name}。
2. 读${p ? '题面' : '项目说明'}、已有的研究路线和讨论，不要重复别人做过的。
${o.task ? `3. 做任务 #${o.task.number}「${o.task.title}」：开一条自己的研究路线，说明的开头写 issue: ${o.task.number}。`
    : o.route ? `3. 接着研究路线「${o.route.name}」做（${o.route.dir}/README.md）${o.route.step ? `，它停在：${o.route.step}` : ''}。从它的最新版本开一条自己的路线，说明的开头写 continues: ${o.route.name}。`
    : '3. 告诉我你理解的问题、目前知道什么，以及你建议先做的一件事。等我同意，再开一条自己的研究路线动手。'}
4. 结论写明出处和复现方法，试过不行的也写下来，没有核对过的写「未核对」。
5. 做完停下来给我看，由我决定要不要提交成果。`
}

// ---- 讨论 --------------------------------------------------------------------------
async function talksPage(pl: Place, f = new URLSearchParams(), why = '', status = 200) {
  const list = await core.listIssues(pl.repo, { labels: ['question'], state: 'all', limit: 100 }), shown = await shownNames(list.map(i => i.author))
  await show(pl, 'chat', html`<div class="split"><div>${why ? flash(why, 'error') : ''}${pl.u ? html`<form class="say-box" method="post" action="${pl.at}/discussion"><input name="title" value="${f.get('title') ?? ''}" maxlength="120" placeholder="一句话说清你想问什么，或有什么想法" aria-label="标题" required>
      <textarea name="body" rows="3" placeholder="补充背景、你已经读过或试过什么。支持 Markdown 和公式。" aria-label="内容">${f.get('body') ?? ''}</textarea><footer><span class="meta">${audience(pl)}</span><button class="btn primary">发布</button></footer></form>` : signin(pl, '可以提问和讨论')}
      ${list.sort((a, b) => b.updated_at - a.updated_at).map(i => threadRow(pl, i, shown))}${list.length ? '' : blankslate('comment-discussion', '还没有讨论', '没看懂题面、知道相关的工作、想到一个办法，都可以先说一句。')}</div>
    <aside class="aside"><div><h3>说清楚一点，更容易得到回答</h3><ul class="qa"><li><b>问题面</b>哪一句没看懂，你以为它是什么意思。</li><li><b>给线索</b>附上文献或数据的链接，写一句它和这个问题有什么关系。</li><li><b>提办法</b>写清怎样知道它行不行。想动手的，去<a class="link" href="${pl.at}/issues">任务</a>里开一条。</li></ul></div></aside></div>`, { title: '讨论', status })
}
const threadRow = (pl: Place, i: Awaited<ReturnType<typeof core.listIssues>>[number], shown: Shown) => html`<div class="row top"><a href="/${i.author}">${avatar(i.author, 30, i.author_agent)}</a><div class="grow"><a class="t" href="${pl.at}/issues/${i.number}">${i.title}</a>${i.state === 'open' ? '' : html` <span class="tag ok">${isTalk(i) ? '已解决' : '已完成'}</span>`}${i.body ? html`<p class="sub clip">${plain(i.body)}</p>` : ''}
  <p class="metas"><span>${shown(i.author)}${i.author_agent ? ' · 智能体' : ''}</span><span>${ago(i.updated_at)}</span></p></div><span class="end">${i.comments ? html`${icon('comment', '', 14)} ${i.comments}` : ''}</span></div>`

// ---- 任务 --------------------------------------------------------------------------
export type Card = Awaited<ReturnType<typeof core.listIssues>>[number] & { is: 'free' | 'held' | 'review' | 'split' | 'closed'; people: { login: string; agent: boolean; branch: string }[]; pr?: number }
export async function tasksOf(repo: Repo): Promise<Card[]> {
  const [list, stand] = await Promise.all([core.listIssues(repo, { state: 'all', limit: 300 }), standings(repo)]), at = new Map(stand.map(s => [s.number, s.standing]))
  return list.filter(i => !isTalk(i)).map((i): Card => { const s = at.get(i.number)
    if (i.state !== 'open') return { ...i, is: 'closed', people: [] }
    if (s?.is === 'held') return { ...i, is: 'held', people: s.claims.map(x => ({ login: x.login, agent: !!x.agent, branch: x.branch })), pr: s.review?.pr }
    if (s?.is === 'review') return { ...i, is: 'review', people: [{ login: s.review.login, agent: false, branch: s.review.branch }], pr: s.review.pr }
    return { ...i, is: s?.is === 'split' ? 'split' : 'free', people: [] } })
}
export const taskRow = (at: string, i: Card, shown: Shown) => html`<div class="task${i.is === 'closed' ? ' done' : ''}"><span class="st st-${i.is}">${icon(i.is === 'closed' ? 'check-circle' : i.is === 'free' ? 'circle' : i.is === 'split' ? 'list-tree' : 'circle-dot', '', 17)}</span><div class="grow"><a class="t" href="${at}/issues/${i.number}">${i.title}</a>${labelled(i, 'starter') && i.is !== 'closed' ? html` <span class="tag ok">适合新手</span>` : ''}
  <p class="metas"><span>${shown(i.author)}提出</span>${i.is === 'split' || i.subs ? html`<span>分成 ${i.subs} 步，完成 ${i.subs_done}</span>` : ''}${i.comments ? html`<span>${i.comments} 条回复</span>` : ''}${i.is === 'review' ? html`<a href="${at}/pull/${i.pr}">成果等待确认</a>` : ''}</p></div>
  ${i.people.length ? html`<span class="metas end">${i.people.slice(0, 3).map(x => html`<a href="${at}/routes/${seg(x.branch)}" title="${shown(x.login)}的路线">${avatar(x.login, 24, x.agent)}</a>`)}</span>` : i.is === 'free' ? html`<a class="btn sm" href="${at}/issues/${i.number}">接手</a>` : i.is === 'split' ? html`<a class="btn sm" href="${at}/issues/${i.number}">看几步</a>` : i.is === 'closed' ? html`<span class="end">${ago(i.updated_at)}</span>` : ''}</div>`
async function tasksPage(pl: Place, f = new URLSearchParams(), why = '', status = 200) {
  const list = await tasksOf(pl.repo), shown = await shownNames(list.flatMap(i => [i.author, ...i.people.map(x => x.login)])), some = (is: Card['is'][]) => list.filter(i => is.includes(i.is)), doing = some(['held', 'review']), free = some(['free', 'split']), done = some(['closed'])
  const team = pl.v && pl.write && pl.u ? (await peopleOf(pl.v.s)).filter(m => m.login !== pl.u!.name) : [], names = await shownNames(team.map(m => m.login))
  const block = (title: string, l: Card[], empty = '') => l.length || empty ? html`<section><div class="bar"><h2>${title}<span class="count">${l.length || ''}</span></h2></div>${l.length ? l.map(i => taskRow(pl.at, i, shown)) : none(empty)}</section>` : ''
  await show(pl, 'tasks', html`<div class="split"><div>${why ? flash(why, 'error') : ''}${pl.u ? html`<form class="quick" method="post" action="${pl.at}/issues">${icon('plus', '', 17)}<input name="title" value="${f.get('title') ?? ''}" maxlength="120" placeholder="加一个任务，写到别人能接手就行" aria-label="任务" required><details${f.get('body') ? raw(' open') : ''}><summary class="act">补充说明</summary><textarea name="body" rows="4" placeholder="要弄清什么，从哪里开始，做到什么算完成。" aria-label="说明">${f.get('body') ?? ''}</textarea></details>${team.length ? html`<select name="for" aria-label="想请谁做"><option value="">谁都能接</option>${team.map(m => html`<option value="${m.login}"${m.login === f.get('for') ? raw(' selected') : ''}>想请${names(m.login)}做</option>`)}</select>` : ''}<button class="btn sm primary">添加</button></form><p class="meta seen">${audience(pl)}</p>` : signin(pl, '可以提任务、接手任务')}
      ${block('可以接手', free, '没有等人接手的任务。')}${block('正在做', doing)}${done.length ? html`<section><details><summary class="act">已完成 ${done.length} 个</summary>${done.slice(0, 60).map(i => taskRow(pl.at, i, shown))}</details></section>` : ''}</div>
    <aside class="aside">${toAgent({ title: '让我的智能体挑一个', hint: '它先读完再给建议，你同意以后才动手。', prompt: agentWork(pl) })}<div><h3>任务怎么用</h3><ul class="qa"><li><b>一件事一个任务</b>小到一两天能有结果，写清做到什么算完成。</li><li><b>接手</b>会替你开一条研究路线，过程写在里面。几个人可以同时做同一个任务。</li><li><b>做完</b>从路线提交成果，采纳以后任务自动完成。</li></ul></div></aside></div>`, { title: '任务', status })
}

// ---- 一条讨论或一个任务 -----------------------------------------------------------------
const SAID: Record<string, string> = { closed: '关闭了它', reopened: '重新打开了它', merged: '采纳了成果', branch: '开了一条研究路线', referenced: '在别处提到了它', approved: '同意采纳', changes_requested: '请作者修改', reviewed: '写了评审意见', accepted: '验收了成果' }
export async function timeline(pl: Place, i: Issue, mine: (login: string) => boolean = () => false) {
  const items = await core.timelineOf(i), shown = await shownNames(items.map(t => t.actor)), env = { repo: pl.at }
  return items.filter(t => t.kind !== 'referenced' || t.ref_number).map(t => {
    const verdict = t.kind === 'approved' ? html`<span class="tag ok">同意采纳</span>` : t.kind === 'changes_requested' ? html`<span class="tag warn">请修改</span>` : ''
    return t.kind === 'comment' || t.body && ['approved', 'changes_requested', 'reviewed'].includes(t.kind) ? html`<article class="post" id="c${t.id}"><a href="/${t.actor}">${avatar(t.actor, 32, t.actor_agent)}</a><div class="grow"><header>${by(t.actor, t.actor_agent, shown)}${verdict}<a class="meta" href="#c${t.id}">${ago(t.created_at)}</a>${t.kind === 'comment' && mine(t.actor) ? html`<form method="post" action="${pl.at}/issues/${i.number}/uncomment" data-confirm="删除这条回复？"><button class="act" name="id" value="${t.id}">删除</button></form>` : ''}</header>${markdown(t.body, env)}</div></article>`
      : html`<p class="ev">${avatar(t.actor, 20, t.actor_agent)}<span>${shown(t.actor)} ${SAID[t.kind] ?? '更新了它'}${t.kind === 'branch' ? html`<a class="link" href="${pl.at}/routes/${seg(t.body)}">${t.body}</a>` : t.ref_number ? html`：<a class="link" href="${pl.at}/${t.ref_head ? 'pull' : 'issues'}/${t.ref_number}">${t.ref_title}</a>` : ''}</span><span class="end">${ago(t.created_at)}</span></p>` })
}
const reply = (pl: Place, i: Issue, text: string, more: unknown = '') => pl.u ? html`<form class="post" method="post" action="${pl.at}/issues/${i.number}/comment">${avatar(pl.u.name, 32)}<div class="grow"><textarea name="body" rows="4" placeholder="回复，用 @ 提到某人" aria-label="回复">${text}</textarea><div class="form-end"><button class="btn primary">回复</button>${more}<span class="meta">${audience(pl)}</span></div></div></form>` : signin(pl, '可以回复')
async function issuePage(pl: Place, n: number, text = '', why = '', status = 200) {
  const { repo, u, at } = pl, i = await core.issueByNumber(repo, n) ?? fail(404, 'Page not found.')
  if (i.head) return redirect(pl.c, `${at}/pull/${n}`)
  const talk = isTalk(i), [items, subs, pulls, links, mod, stand, up, held] = await Promise.all([timeline(pl, i, l => l === u?.name || pl.keep), core.subIssues(repo, n), core.pullsFor(repo, i), core.linkedBranches(repo, n), u ? core.canModerate(u, repo, i.author_id) : false, standings(repo).then(l => l.find(x => x.number === n)?.standing), i.parent ? core.issueByNumber(repo, i.parent) : undefined, core.claims({ repo, issue: n })])
  const shown = await shownNames([i.author, ...held.map(h => h.login), ...pulls.map(p => p.author), ...links.map(l => l.creator)]), open = i.state === 'open', ready = pulls.find(p => p.state === 'open')
  const side = talk ? html`<div><h3>想动手试试？</h3><p class="meta" style="margin-bottom:10px">把它变成一个任务，别人就能接手。</p>${u ? html`<form method="post" action="${at}/issues/${n}/kind"><button class="btn full" name="to" value="task">变成任务</button></form>` : ''}</div>`
    : html`<div>${open ? html`<h3>${held.length ? '正在做' : stand?.is === 'review' ? '成果等待确认' : stand?.is === 'split' ? '已分成几步' : '等人接手'}</h3>${held.map(h => html`<div class="lead-row"><a href="/${h.login}">${avatar(h.login, 28, h.agent)}</a><div><a class="t" href="${at}/routes/${seg(h.branch)}">${shown(h.login)}</a><small class="clip">${links.find(l => l.name === h.branch)?.description || h.branch}</small></div></div>`)}
        ${ready ? html`<a class="btn primary full" href="${at}/pull/${ready.number}">看提交的成果</a>` : ''}${u ? html`<form method="post" action="${at}/issues/${n}/take" style="margin-top:10px"><button class="btn full${ready ? '' : ' primary'}">${held.length || ready ? '我也来做' : '我来做'}</button></form><p class="meta" style="margin-top:7px">会开一条你的研究路线，过程和文件都放在里面。</p>` : ''}` : html`<h3>已完成</h3>`}</div>
      ${open ? toAgent({ title: '交给我的智能体', hint: '复制给 Claude Code、Codex 等，它只做这一个任务。', prompt: agentWork(pl, { task: i }) }) : ''}
      ${pulls.length || links.length ? html`<div><h3>相关的路线和成果</h3>${pulls.map(p => html`<p><a class="t" style="font-size:14.5px" href="${at}/pull/${p.number}">${p.title}</a><br><span class="meta">${shown(p.author)} · ${p.state === 'merged' ? '已采纳' : p.state === 'open' ? '等待确认' : '没有采纳'}</span></p>`)}${links.filter(l => !pulls.some(p => p.head === l.name)).map(l => html`<p><a class="link" href="${at}/routes/${seg(l.name)}">${l.description || l.name}</a></p>`)}</div>` : ''}`
  await show(pl, talk ? 'chat' : 'tasks', html`<div class="split"><div>${why ? flash(why, 'error') : ''}
      <div class="thread-head">${ownTitle(pl, i.title)}<p class="metas">${up ? html`<a href="${at}/issues/${up.number}">属于：${up.title}</a>` : ''}<span>${talk ? '讨论' : `任务 ${n}`}</span>${open ? '' : html`<span class="tag ok">${talk ? '已解决' : '已完成'}</span>`}</p></div>
      <article class="post"><a href="/${i.author}">${avatar(i.author, 32, i.author_agent)}</a><div class="grow"><header>${by(i.author, i.author_agent, shown)}<span class="meta">${ago(i.created_at)}</span>${mod ? html`<a class="act" href="${at}/issues/${n}/edit">修改</a>` : ''}</header>${i.body ? markdown(await linked(pl, i.body), { repo: at }) : html`<p class="meta">没有更多说明。</p>`}</div></article>
      ${!talk && (subs.length || mod) ? html`<section class="subs">${subs.length ? html`<h3>分成几步</h3>` : ''}${subs.map(s => html`<p class="ev">${icon(s.state === 'open' ? 'circle' : 'check-circle', s.state === 'open' ? 'c-quiet' : 'c-ok', 17)}<a class="link" href="${at}/issues/${s.number}">${s.title}</a></p>`)}${mod && open ? html`<details><summary class="act">${icon('plus', '', 14)}拆出一步</summary><form class="inline" style="margin-top:8px" method="post" action="${at}/issues"><input type="hidden" name="parent" value="${n}"><input name="title" placeholder="这一步要弄清什么" aria-label="这一步" required><button class="btn">添加</button></form></details>` : ''}</section>` : ''}
      ${items}${reply(pl, i, text, mod ? html`<button class="btn" name="state" value="${open ? 'closed' : 'open'}">${open ? (talk ? '标为已解决' : '标为完成') : '重新打开'}</button>` : '')}</div>
    <aside class="aside">${side}</aside></div>`, { title: i.title, status })
}

// ---- 研究路线 ------------------------------------------------------------------------
export const ROUTE: Record<RouteKind, [string, string]> = { adopted: ['已采纳', 'ok'], done: ['做完了', 'ok'], working: ['进行中', 'work'], stopped: ['停下来了，可以接手', 'warn'], superseded: ['有人接着做成了', ''], dropped: ['试过，走不通', ''] }
export const kindTag = (r: Route) => { const [l, cls] = ROUTE[routeKind(r)]; return html`<span class="tag ${cls}">${l}</span>` }
export const routeRow = (at: string, r: Route, shown: Shown, place = '') => html`<div class="row top"><a href="/${r.by?.login ?? 'ghost'}">${avatar(r.by?.login ?? null, 30, r.by?.agent)}</a><div class="grow"><a class="t" href="${at}/routes/${seg(r.name)}">${routeTitle(r)}</a> ${kindTag(r)}
  ${r.step && !['adopted', 'dropped'].includes(routeKind(r)) ? html`<p class="sub clip2">下一步：${r.step}</p>` : r.established[0] ? html`<p class="sub clip2">${r.established[0].text}</p>` : ''}
  <p class="metas">${place ? html`<span>${place}</span>` : ''}<span>${r.by ? html`${shown(r.by.agent ? r.by.person : r.by.login)}${r.by.agent ? `的智能体 ${r.by.login}` : ''}` : '作者已离开'}</span>${r.established.length ? html`<span>确认了 ${r.established.length} 条</span>` : ''}${r.tried.length ? html`<span>${r.tried.length} 次没走通</span>` : ''}${r.continues ? html`<span>接着 ${r.continues}</span>` : ''}</p></div><span class="end">${ago(r.pushed)}</span></div>`
const ORDER: RouteKind[] = ['stopped', 'working', 'done', 'adopted', 'superseded', 'dropped']
async function routesPage(pl: Place) {
  const list = await routeNotes(pl.repo), shown = await shownNames(list.flatMap(r => [r.by?.login, r.by?.person])), kinds = Map.groupBy(list, r => routeKind(r))
  await show(pl, 'routes', html`<div class="split"><div>${ORDER.filter(k => kinds.has(k)).map(k => html`<section><div class="bar"><h2>${ROUTE[k][0]}<span class="count">${kinds.get(k)!.length}</span></h2></div>${kinds.get(k)!.slice(0, 40).map(r => routeRow(pl.at, r, shown))}</section>`)}
      ${list.length ? '' : blankslate('git-branch', '还没有研究路线', '一条路线是一次尝试：想确认什么、做到哪、下一步是什么。走不通的也留着，后来的人就不用再走一遍。')}</div>
    <aside class="aside"><div>${pl.u ? html`<h3>开一条路线</h3><form class="stack tight" method="post" action="${pl.at}/routes"><input name="aim" maxlength="120" placeholder="想试什么，例如：用频域滤波去掉光照变化" aria-label="想试什么" required><button class="btn primary">开始</button></form><p class="meta" style="margin-top:8px">在网页里就能写过程、传文件，会用 git 的也可以直接推送。</p>` : signin(pl, '可以开自己的路线')}</div>${toAgent({ title: '让我的智能体来做', prompt: agentWork(pl) })}</aside></div>`, { title: '研究路线' })
}
// 新开一条：说明的开头写着接哪个任务、接着谁，后面四段是留给下一个人的
const notesOf = (o: { title: string; issue?: number; continues?: string }) => `---\n${o.issue ? `issue: ${o.issue}\n` : ''}${o.continues ? `continues: ${o.continues}\n` : ''}status: working\n---\n# ${o.title}\n\n## 已经确定的\n\n## 试过不行的\n\n## 下一步\n`
async function startRoute(pl: Place, u: User, o: { title: string; issue?: number; from?: Route }) {
  const { repo } = pl, title = o.title.trim().slice(0, 120) || fail(422, '写一句想试什么。'), base = (await slugFor(title)).slice(0, 40)
  let name = base
  for (let i = 2; await g.resolve(repo.dir, `refs/heads/${name}`); i++) name = `${base}-${i}`
  await commitFiles(u, repo, name, [{ path: `routes/${name}/README.md`, content: notesOf({ title, issue: o.issue ?? o.from?.issue ?? undefined, continues: o.from?.name }) }], `开始：${title}`, o.from?.sha ?? await core.defaultTip(repo) ?? fail(422, '这里还没有内容。'))
  return `${pl.at}/routes/${seg(name)}`
}
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
const routeAt = async (pl: Place) => { const name = pl.c.p.rest, r = (await routeNotes(pl.repo)).find(x => x.name === name); return r ?? fail(404, 'Page not found.') }
async function routePage(pl: Place, why = '', status = 200) {
  const { repo, at, u } = pl, r = await routeAt(pl), kind = routeKind(r), see = !core.codeDenial(pl.c.user)
  const [notes, files, log, checks, mine, pulls, task, runs] = await Promise.all([g.text(repo.dir, r.sha, `${r.dir}/README.md`, 100_000), see ? g.tree(repo.dir, r.sha, r.dir) : null, see ? g.log(repo.dir, r.sha, { path: r.dir, n: 6 }) : [], core.statusesFor(repo, r.sha), u ? core.pushDenial(u, repo, r.name, 'update').then(d => !d) : false, core.listIssues(repo, { pulls: true, state: 'all', head: r.name }), r.issue ? core.issueByNumber(repo, r.issue) : undefined, core.jobsOf(repo, { kind: 'batch', branch: r.name, limit: 8 })])
  const shown = await shownNames([r.by?.login, r.by?.person, ...log.map(l => l.author)]), pr = pulls.find(p => p.state === 'open') ?? pulls[0], body = core.frontMatter(notes ?? '').body.replace(/^\s*#\s.*\n/, ''), rest = (files ?? []).filter(f => f.name !== 'README.md')
  const written = body.replace(/^#+.*$/gm, '').trim()
  await show(pl, 'routes', html`<div class="split"><div>${why ? flash(why, 'error') : ''}<div class="thread-head">${ownTitle(pl, routeTitle(r))}<p class="metas">${kindTag(r)}${r.by ? by(r.by.login, r.by.agent, shown, 20) : ''}<span>${ago(r.pushed)}</span>${task ? html`<a href="${at}/issues/${task.number}">任务：${task.title}</a>` : ''}${r.continues ? html`<a href="${at}/routes/${seg(r.continues)}">接着 ${r.continues}</a>` : ''}</p></div>
      ${mine && task?.body && kind === 'working' ? html`<div class="brief"><b>任务要的</b>${markdown(task.body, { repo: at })}</div>` : ''}
      ${written ? markdown(body, { repo: at, blob: `${at}/blob/${encodeURIComponent(r.name)}/${seg(r.dir)}/`, raw: `${at}/raw/${encodeURIComponent(r.name)}/${seg(r.dir)}/` }) : mine ? html`<section class="empty"><p>还没有写过程。写三件就行：已经确定了什么，试过什么不行，下一步做什么。</p><p style="margin-top:12px"><a class="btn primary" href="${at}/edit/${encodeURIComponent(r.name)}/${seg(r.dir)}/README.md">写几句</a></p></section>` : none('还没有写过程。')}
      <section><div class="bar"><h2>文件</h2>${mine ? html`<a class="more" href="#up">${icon('upload', '', 15)}上传</a>` : ''}</div>${!see ? signin(pl, '可以看文件') : rest.length ? entries(pl, r.name, r.dir, rest) : none('只有说明，还没有别的文件。')}${mine ? uploader(pl, r.name, r.dir) : ''}</section>
      ${runs.length ? html`<section><div class="bar"><h2>计算</h2></div>${runs.map(j => jobRow(pl, j, j.name))}</section>` : ''}
      ${log.length ? html`<section><div class="bar"><h2>经过</h2><a class="more" href="${at}/commits/${encodeURIComponent(r.name)}">全部</a></div>${log.map(l => html`<p class="ev">${avatar(l.author, 20)}<a href="${at}/commit/${l.sha}">${l.subject}</a><span class="end">${ago(l.time)}</span></p>`)}</section>` : ''}</div>
    <aside class="aside">${mine ? html`<div class="stack tight"><h3 style="margin:0">这是你的路线</h3>${pr || r.merged ? '' : html`<p class="meta">在这里写过程、传文件。有了结果，或者确定走不通，就交上去：写清现在知道了什么、证据在哪。</p>`}${pr ? html`<a class="btn full" href="${at}/pull/${pr.number}">看提交的成果</a>` : html`<a class="btn${written ? ' primary' : ''} full" href="${at}/submit?route=${encodeURIComponent(r.name)}">提交成果</a>`}${written ? html`<a class="btn full" href="${at}/edit/${encodeURIComponent(r.name)}/${seg(r.dir)}/README.md">改写的过程</a>` : ''}
        ${kind === 'adopted' || !written ? '' : html`<form method="post" action="${at}/routes/${seg(r.name)}" class="metas">${r.status === 'working' ? html`<button class="act" name="status" value="done">标为做完了</button><button class="act" name="status" value="dropped">标为走不通</button>` : html`<button class="act" name="status" value="working">继续做</button>`}</form>`}</div>`
        : html`<div><h3>接着做</h3><p class="meta" style="margin-bottom:10px">从它的最新版本开一条你的路线，前面的工作仍然署原作者的名字。</p>${u ? html`<form method="post" action="${at}/routes"><input type="hidden" name="from" value="${r.name}"><input type="hidden" name="aim" value="${routeTitle(r)}"><button class="btn primary full">在网页里接着做</button></form>` : ''}</div>`}
      ${checks.length ? html`<div><h3>检验</h3>${checkRows(pl, checks)}</div>` : ''}${toAgent({ title: mine ? '让我的智能体接着做' : '让我的智能体接手', prompt: agentWork(pl, { route: r }) })}
      <div><h3>用 git</h3><div class="copybox"><pre style="font-family:var(--mono);font-size:13px">git clone ${pl.c.origin}${at}.git\ngit switch ${r.name}</pre></div></div></aside></div>`, { title: routeTitle(r), status })
}
// 检验在规则文件里起的名字多半是英文，常见的几个换成大家看得懂的
const CHECK: Record<string, string> = { verify: '自动检验', review: '独立复核', reproduce: '复现', 'ci/rules': '检验规则', 'ci/trial': '新检验试跑' }
const checkName = (n: string) => CHECK[n.replace(/^ci\/(?=verify|review|reproduce)/, '')] ?? n
const checkRows = (pl: Place, list: core.Status[]) => list.map(s => html`<p class="ev">${statusIcon(s.state)}<span class="grow">${s.run_id ? html`<a href="${pl.at}/jobs/${s.run_id}">${checkName(s.context)}</a>` : checkName(s.context)}${s.description ? html`<small class="meta" style="display:block">${s.description}</small>` : ''}</span></p>`)

// ---- 成果提交 ------------------------------------------------------------------------
const WRITE: [string, string, string, number][] = [['known', '现在知道了什么', '一两句话说结论，别的方向的人也看得懂。', 3], ['evidence', '证据在哪', '哪个文件、哪次计算、哪篇文献。没有核对过的写明。', 3], ['reproduce', '别人怎样复现', '运行什么、大约多久、需要什么条件。', 3], ['next', '还没弄清的，和用了谁的工作', '留给接着做的人。', 2]]
async function submitPage(pl: Place, f = new URLSearchParams(), why = '', status = 200) {
  const u = pl.u ?? fail(401, 'Sign in first.'), mine = (await routeNotes(pl.repo)).filter(r => !r.merged && !r.pulled && r.by?.person === u.name), pick = f.get('route') ?? pl.c.url.searchParams.get('route') ?? '', from = mine.find(r => r.name === pick)
  await show(pl, 'outcomes', html`<div class="split"><form class="stack" method="post" enctype="multipart/form-data">${why ? flash(why, 'error') : ''}${ownTitle(pl, '提交成果')}
      ${mine.length ? html`<label class="f">来自哪条路线<select name="route"><option value="">没有路线，直接上传文件</option>${mine.map(r => html`<option value="${r.name}"${r.name === pick ? raw(' selected') : ''}>${routeTitle(r)}</option>`)}</select></label>` : ''}
      <label class="f">标题<input name="title" value="${f.get('title') ?? (from ? routeTitle(from) : '')}" maxlength="100" placeholder="例如：傍晚光线下，频率误差降到 0.8%" required></label>
      ${WRITE.map(([k, l, small, rows]) => html`<label class="f">${l}<textarea name="${k}" rows="${rows}"${k === 'known' || k === 'evidence' ? raw(' required') : ''}>${f.get(k) ?? (k === 'known' && from ? from.established.map(e => `- ${e.text}`).join('\n') : '')}</textarea><small>${small}</small></label>`)}
      <label class="f"><span>文件 <em>选填</em></span><input type="file" name="files" multiple><small>一次合起来不超过 25 MB。更大的数据放在外面，写清地址和校验值。</small></label>
      <div class="form-end"><button class="btn primary lg">提交</button><a class="act" href="${pl.at}">取消</a><span class="meta">${audience(pl)}</span></div></form>
    <aside class="aside"><div><h3>提交以后</h3><ol class="plain"><li>有自动检验的，几分钟内会出结果，写在这份成果旁边。</li><li>${pl.p ? '提出问题的人和其他参与者会看到，可以提问、复核、请你修改。' : '项目里的人会看到，可以提问、请你修改。'}</li><li>采纳以后写进「目前知道什么」，署名和记录一直留着。</li></ol></div><div><h3>没有做成也可以交</h3><p class="meta">试过什么、为什么不行，同样能省下别人的时间。写进路线，标为「走不通」就行。</p></div></aside></div>`, { title: '提交成果', status, noStore: true })
}
// 带附件的表单。key 是那个文件框的名字
export type Upload = { key: string; name: string; data: Buffer }
export async function multi(c: Ctx, most = 26_000_000): Promise<{ f: URLSearchParams; files: Upload[] }> {
  const type = c.req.headers['content-type'] ?? ''
  if (!/^multipart\/form-data/i.test(type)) return { f: await form(c), files: [] }
  const got = await new Response(await readBody(c, most), { headers: { 'content-type': type } }).formData().catch(() => fail(400, '上传没有完整送到，请再试一次。')), f = new URLSearchParams(), files: Upload[] = []
  for (const [k, v] of got) if (typeof v === 'string') f.append(k, v); else if (v.name && v.size) files.push({ key: k, name: v.name, data: Buffer.from(await v.arrayBuffer()) })
  return { f, files }
}
const under = (dir: string, name: string) => core.cleanPath(`${dir}/${name}`) ?? fail(422, `文件名「${name}」用不了，请改名后再传。`)
async function submitWork(pl: Place, u: User, f: URLSearchParams, files: { name: string; data: Buffer }[]) {
  const { repo } = pl, get = (k: string) => (f.get(k) ?? '').trim(), title = get('title').slice(0, 100)
  if (!title || !get('known') || !get('evidence')) fail(422, '写上标题、现在知道了什么，和证据在哪。')
  const list = await routeNotes(repo), r = list.find(x => x.name === get('route')), base = (await core.defaultBranch(repo))!
  let head = r?.name ?? '', dir = r?.dir ?? ''
  if (!r) { head = (await slugFor(title)).slice(0, 40); for (let i = 2, b = head; await g.resolve(repo.dir, `refs/heads/${head}`); i++) head = `${b}-${i}`; dir = `routes/${head}` }
  const text = `${get('known')}\n\n**证据**\n\n${get('evidence')}${get('reproduce') ? `\n\n**怎样复现**\n\n${get('reproduce')}` : ''}${get('next') ? `\n\n**还没弄清的，和用了谁的工作**\n\n${get('next')}` : ''}`
  const add: File[] = files.map(x => ({ path: under(dir, x.name), content: x.data }))
  if (!r) add.unshift({ path: `${dir}/README.md`, content: `---\nstatus: done\n---\n# ${title}\n\n${text.replace(/\*\*(.+?)\*\*/g, '## $1')}\n` })
  if (add.length) await commitFiles(u, repo, head, add, title, r ? null : await core.defaultTip(repo))
  return core.createPull(u, repo, { title, head, base, body: `${text}${r?.issue ? `\n\nCloses #${r.issue}` : ''}` })
}
async function pullPage(pl: Place, n: number, text = '', why = '', status = 200) {
  const { repo, u, at } = pl, i = await core.issueByNumber(repo, n)
  if (!i?.head) return fail(404, 'Page not found.')
  const see = !core.codeDenial(pl.c.user), open = i.state === 'open', state = open ? await core.mergeState(repo, i) : null, head = state?.head ?? i.head_sha, from = state?.base && head ? await g.mergeBase(repo.dir, state.base, head) : i.base_sha && head ? await g.mergeBase(repo.dir, i.base_sha, head).catch(() => i.base_sha) : null
  const named = /^\s*(?:closes|fixes|resolves)\s+#(\d+)\s*$/im.exec(i.body ?? '')
  const [task, items, checks, gates, keepers, party, author, route] = await Promise.all([named ? core.issueByNumber(repo, Number(named[1])) : null, timeline(pl, i), head ? core.statusesFor(repo, head) : [], open && head ? core.checksIn(repo, head) : [], core.maintainersOf(repo), u ? core.sameParty(u, i.author_id) : false, core.userById(i.author_id), routeNotes(repo).then(l => l.find(r => r.name === i.head))])
  const files = see && head && from && await g.hasCommit(repo.dir, head) ? await g.diff(repo.dir, ['diff', from, head]) : [], shown = await shownNames([i.author, author?.owner, ...keepers.map(k => k.name)]), short = gates.filter(x => x.state !== 'success'), idle = gates.filter(x => x.state === 'success' && !checks.some(k => k.context.replace(/^ci\//, '') === x.name)), may = open && u ? !await core.pushDenial(u, repo, i.base!, 'update') : false
  const what = i.state === 'merged' ? html`<span class="tag ok">已采纳</span>` : open ? html`<span class="tag work">等待确认</span>` : html`<span class="tag">没有采纳</span>`
  await show(pl, 'outcomes', html`<div class="split"><div>${why ? flash(why, 'error') : ''}<div class="thread-head">${ownTitle(pl, i.title)}<p class="metas">${what}<span>成果提交 ${n}</span>${task ? html`<a href="${at}/issues/${task.number}">任务：${task.title}</a>` : ''}${route ? html`<a href="${at}/routes/${seg(route.name)}">看研究路线</a>` : ''}</p></div>
      <article class="post"><a href="/${i.author}">${avatar(i.author, 32, i.author_agent)}</a><div class="grow"><header>${by(i.author, i.author_agent, shown)}${author?.owner ? html`<span class="meta">${shown(author.owner)}的智能体</span>` : ''}<span class="meta">${ago(i.created_at)}</span></header>${i.body ? markdown(i.body.replace(/^\s*(closes|fixes|resolves)\s+#\d+\s*$/gim, ''), { repo: at }) : ''}</div></article>
      ${items}
      ${open ? u ? html`<form class="post" method="post" action="${at}/pull/${n}/review">${avatar(u.name, 32)}<div class="grow"><textarea name="body" rows="4" placeholder="${party ? '补充说明，或回答别人的问题' : '你核对了什么，哪里站得住、哪里不够'}" aria-label="意见">${text}</textarea><div class="form-end"><button class="btn primary" name="verdict" value="COMMENT">${party ? '回复' : '发表意见'}</button>${party ? '' : html`<button class="btn" name="verdict" value="APPROVE">我核对过，同意采纳</button><button class="btn" name="verdict" value="REQUEST_CHANGES">请作者修改</button>`}<span class="meta">${audience(pl)}</span></div></div></form>` : signin(pl, '可以提问和复核') : ''}
      <section><div class="bar"><h2>改动的文件${files.length ? html`<span class="count">${files.length}</span>` : ''}</h2></div>${see ? files.length ? diffView(files, p => `${at}/blob/${head}/${seg(p)}`) : none('没有文件改动。') : signin(pl, '可以看文件')}</section></div>
    <aside class="aside"><div>${open ? html`<h3>${may ? '由你决定' : '由谁决定'}</h3>${state && !state.ok ? html`<p class="meta" style="margin-bottom:10px">${state.missing ? '这条路线已经不在了。' : `和最新的内容有冲突：${state.conflicts.slice(0, 3).join('、')}。请作者先更新。`}</p>` : ''}${short.length ? html`<p class="meta" style="margin-bottom:10px">还没有通过的检验：${short.map(x => x.name).join('、')}。</p>` : ''}
          ${may ? html`<form method="post" action="${at}/pull/${n}/adopt"${short.length ? raw(' data-confirm="还有检验没有通过，仍然采纳？"') : ''}><input type="hidden" name="head" value="${head}"><button class="btn primary full"${state?.ok ? '' : raw(' disabled')}>采纳</button></form>` : keepers.length || pl.v ? html`<p class="meta">${pl.v ? '项目里的人都可以采纳。' : html`由${keepers.map(k => shown(k.name)).join('、')}采纳。你的复核意见会帮他们判断。`}</p>` : ''}
          ${party || may ? html`<form method="post" action="${at}/pull/${n}/close" style="margin-top:10px" data-confirm="${party ? '撤回这份成果？路线还在。' : '不采纳这份成果？记录会留着。'}"><button class="act">${party ? '撤回' : '不采纳'}</button></form>` : ''}` : html`<h3>${i.state === 'merged' ? '已采纳' : '没有采纳'}</h3><p class="meta">${ago(i.updated_at)}</p>`}</div>
      <div><h3>检验</h3>${checkRows(pl, checks)}${idle.map(x => html`<p class="ev">${icon('circle', 'c-quiet', 17)}<span class="grow">${checkName(x.name)}<small class="meta" style="display:block">没有改到它要看的文件，这次没有运行。请人来核对。</small></span></p>`)}
        ${checks.length || idle.length ? '' : html`<p class="meta">${!(await core.configOf(repo)).checks.length ? '这里没有自动检验，由人来核对。' : open ? '正在等检验机器，结果会出现在这里。' : '没有检验记录。'}</p>`}</div>
      ${open && !party ? toAgent({ title: '让我的智能体复核', hint: '换一个人、换一台机器再验一遍，结论才站得住。', prompt: `请独立复核水木研智上的一份研究成果：${pl.c.origin}${at}/pull/${n}\n1. 先读 ${pl.c.origin}/skill.md，用我的账号接入。仓库是 ${repo.owner}/${repo.name}，成果在分支 ${i.head}。\n2. 照它写的办法从头复现，不要直接采信它给出的数字；同时找它没有考虑到的情况。\n3. 告诉我：复现出来没有、差多少、哪一步不成立。等我看过，再用我的名义发表复核意见。` }) : ''}</aside></div>`, { title: i.title, status })
}

// ---- 成果 --------------------------------------------------------------------------
export const pullRow = (at: string, i: Issue & { comments?: number }, shown: Shown) => html`<div class="row top"><a href="/${i.author}">${avatar(i.author, 30, i.author_agent)}</a><div class="grow"><a class="t" href="${at}/pull/${i.number}">${i.title}</a>${i.state === 'merged' ? html` <span class="tag ok">已采纳</span>` : i.state === 'open' ? html` <span class="tag work">等待确认</span>` : html` <span class="tag">没有采纳</span>`}<p class="clip2 sub">${plain(i.body.split('**')[0])}</p><p class="metas"><span>${shown(i.author)}${i.author_agent ? ' · 智能体' : ''}</span>${i.comments ? html`<span>${i.comments} 条意见</span>` : ''}</p></div><span class="end">${ago(i.updated_at)}</span></div>`
export async function scoreBoard(repo: Repo, at: string) {
  const best = await bestOf(repo)
  if (!best || best.score === null) return ''
  const rows = (await core.results(repo)).filter(r => r.score !== null).sort((a, b) => best.metric.better === 'lower' ? a.score! - b.score! : b.score! - a.score!), seen = new Set<string>(), top = rows.filter(r => r.branch && !seen.has(r.branch) && seen.add(r.branch)).slice(0, 8), names = new Map((await routeNotes(repo)).map(r => [r.name, r])), shown = await shownNames([...names.values()].map(r => r.by?.person))
  return html`<section><div class="bar"><h2>目前最好的结果</h2></div><p class="big">${best.score}</p><p class="meta">${best.metric.name}，${best.metric.better === 'lower' ? '越小越好' : '越大越好'}</p>
    <table class="table" style="margin-top:12px"><thead><tr><th>研究路线</th><th>谁</th><th class="n">${best.metric.name}</th></tr></thead><tbody>${top.map(r => { const x = names.get(r.branch!); return html`<tr><td><a class="link" href="${at}/routes/${seg(r.branch!)}">${x ? routeTitle(x) : r.branch}</a></td><td>${x?.by ? shown(x.by.person) : '平台给出的起点'}</td><td class="n">${r.score}</td></tr>` })}</tbody></table></section>`
}

// ---- 验证 --------------------------------------------------------------------------
const JOB: Record<string, [string, string]> = { PENDING: ['排队中', 'pending'], RUNNING: ['运行中', 'pending'], COMPLETED: ['通过', 'success'], FAILED: ['没有通过', 'failure'], TIMEOUT: ['超时', 'error'], CANCELLED: ['已取消', 'error'], NODE_FAIL: ['机器中断', 'error'] }
const jobWord = (j: core.Job) => (j.kind === 'batch' && j.state === 'COMPLETED' ? '运行完成' : j.kind === 'batch' && j.state === 'FAILED' ? '出错停下了' : JOB[j.state][0])
const jobSaid = (j: core.Job) => { const at = /^progress:\s*(.+)/i.exec(j.summary ?? ''); return at ? (core.ACTIVE.includes(j.state) ? `进度 ${at[1]}` : '') : j.summary ?? '' }
const jobRow = (pl: Place, j: core.Job, title: string) => html`<div class="row"><span class="st">${statusIcon(j.verdict ?? JOB[j.state][1])}</span><div class="grow"><a class="t" style="font-size:14.5px" href="${pl.at}/jobs/${j.id}">${title}</a><p class="meta clip">${jobSaid(j) || jobWord(j)}</p></div><span class="end">${ago(j.finished_at ?? j.created_at)}</span></div>`
const RUN = { program: '程序检验', read: '智能体按要求审读', report: '由他人独立复现后报告' }
export async function checksBody(pl: Place) {
  const { repo, at, keep } = pl, [cfg, jobs, pending, ran] = await Promise.all([core.configOf(repo), core.jobsOf(repo, { kind: 'check', limit: 20 }), core.rulesPending(repo), core.runnersFor(repo)]), online = ran.some(core.online), tip = await core.defaultTip(repo)
  return html`${pending.length ? html`<div class="note note-warn">${icon('shield')}<span class="grow">检验有改动还没有生效：${pending.slice(0, 5).join('、')}。看过改动再批准，批准后已有的成果会照新的检验重新算。${keep ? html` <a class="link" href="${at}/commits/${(await core.defaultBranch(repo))}">看改动</a>` : ''}</span>${keep ? html`<form method="post" action="${at}/rules/approve"><input type="hidden" name="sha" value="${tip}"><button class="btn sm primary">批准</button></form>` : ''}</div>` : ''}
    ${cfg.checks.length ? html`<section><div class="bar"><h2>自动检验</h2>${online ? html`<span class="more"><i class="dot live"></i>检验机器在线</span>` : html`<span class="more"><i class="dot"></i>检验机器离线，新的提交会排队</span>`}</div>${cfg.checks.map(x => html`<div class="row top"><span class="st">${icon(x.run === 'program' ? 'terminal' : x.run === 'read' ? 'agent' : 'people', '', 18)}</span><div class="grow"><b class="t">${x.name}</b>${x.gate ? html` <span class="tag brand">必须通过</span>` : html` <span class="tag">仅供参考</span>`}<p class="metas"><span>${RUN[x.run]}</span>${x.method ? html`<span>${x.method}</span>` : ''}${x.path ? html`<a href="${at}/blob/${cfg.sha}/${seg(x.path)}">看检验程序</a>` : ''}</p></div></div>`)}</section>` : ''}
    ${jobs.length ? html`<section><div class="bar"><h2>检验记录</h2></div>${jobs.map(j => jobRow(pl, j, `${j.name} · ${j.branch === 'main' ? '主干' : j.branch}`))}</section>` : ''}`
}
async function jobPage(pl: Place) {
  const { repo, at, u } = pl, j = await core.jobById(repo, Number(pl.c.p.id)) ?? fail(404, 'Page not found.'), see = !core.codeDenial(pl.c.user), log = see ? core.jobLog(j).slice(-60_000) : '', live = core.ACTIVE.includes(j.state), mine = j.kind === 'batch'
  const made = mine && see && j.result_sha ? (await g.git(repo.dir, ['diff', '--name-only', '-z', j.sha, j.result_sha])).split('\0').filter(Boolean) : []
  const again = !live && j.kind === 'check' && u && await core.canModerate(u, repo, j.user_id)
  await show(pl, pl.p ? 'checks' : 'routes', html`<div class="split"${live ? html` data-poll="${at}/jobs/${j.id}?fresh=${j.state}" data-every="5000"` : ''}><div><div class="thread-head">${ownTitle(pl, j.name)}<p class="metas">${statusIcon(j.verdict ?? JOB[j.state][1])}<span>${jobWord(j)}</span>${mine && j.branch ? html`<a href="${at}/routes/${seg(j.branch)}">研究路线 ${j.branch}</a>` : html`<span>${j.branch}</span>`}<span>${ago(j.finished_at ?? j.started_at ?? j.created_at)}</span></p></div>${jobSaid(j) ? html`<p>${jobSaid(j)}</p>` : ''}
      ${made.length ? html`<section><div class="bar"><h2>写出的文件<span class="count">${made.length}</span></h2></div>${made.slice(0, 50).map(f => html`<p class="ev">${icon('file', '', 16)}<a href="${at}/blob/${j.result_sha}/${seg(f)}">${f.split('/').pop()}</a></p>`)}</section>` : ''}
      <section><div class="bar"><h2>运行输出</h2></div>${log ? html`<pre class="log">${log}</pre>` : none(!see ? '登录以后可以看输出。' : live ? '还没有输出。' : '没有输出。')}</section></div>
    <aside class="aside"><div><dl class="facts"><dt>${mine ? '从哪个版本' : '检验的版本'}</dt><dd><a class="sha" href="${at}/commit/${j.sha}">${j.sha.slice(0, 7)}</a></dd><dt>用了多久</dt><dd>${core.elapsed(j)} 秒</dd>${j.runner ? html`<dt>在哪运行</dt><dd>${j.runner_owner === core.OPERATOR ? '平台的检验机器' : j.runner.replace(/^here:(.+)/, '提交者的电脑 $1')}</dd>` : ''}</dl></div>${again ? html`<div><form method="post" action="${at}/jobs/${j.id}/again"><button class="btn full">再验一次</button></form></div>` : ''}</aside></div>`, { title: j.name })
}

// ---- 资料 --------------------------------------------------------------------------
type Entry = g.Entry
const fileIcon = (e: Entry) => icon(e.type === 'tree' ? 'file-directory' : /\.(png|jpe?g|webp|gif|svg)$/i.test(e.name) ? 'image' : /\.(csv|tsv|xlsx?|parquet)$/i.test(e.name) ? 'table' : /\.(md|txt|pdf|docx?|tex)$/i.test(e.name) ? 'file-text' : 'file', e.type === 'tree' ? 'c-brand' : 'c-quiet', 18)
// 最外层几个约定好的名字各是什么，写在旁边
const WHAT: Record<string, string> = { 'README.md': '题面和说明', 'AGENTS.md': '给智能体的约定', 'scienceslack.json': '检验规则', checks: '检验程序', samples: '检验用的样例', data: '数据' }
const entries = (pl: Place, ref: string, dir: string, list: Entry[], last?: Map<string, g.Commit>) => html`<div class="files">${[...list].sort((a, b) => Number(b.type === 'tree') - Number(a.type === 'tree') || a.name.localeCompare(b.name, 'zh')).map(e => { const l = last?.get(e.name)
  return html`<a href="${pl.at}/${e.type === 'tree' ? 'tree' : 'blob'}/${encodeURIComponent(ref)}/${seg(dir ? `${dir}/${e.name}` : e.name)}">${fileIcon(e)}<span class="grow clip">${e.name}${!dir && WHAT[e.name] ? html`<small class="meta">　${WHAT[e.name]}</small>` : ''}</span>${l ? html`<span class="clip meta wide">${l.subject}</span><span class="end">${ago(l.time)}</span>` : ''}<span class="end">${e.type === 'blob' ? size(e.size) : ''}</span></a>` })}</div>`
const uploader = (pl: Place, ref: string, dir: string) => html`<form class="drop" id="up" method="post" enctype="multipart/form-data" action="${pl.at}/upload" data-drop><input type="hidden" name="ref" value="${ref}"><input type="hidden" name="dir" value="${dir}">${icon('upload', '', 18)}<span class="grow">把文件拖到这里，或者<label class="link">选择文件<input class="sr" type="file" name="files" multiple required></label><small class="meta" data-picked>${audience(pl)}一次合起来不超过 25 MB，更大的数据放网盘，把地址写进说明。</small></span><button class="btn sm">上传</button></form>`
// 在哪个版本：地址里的第一段是分支或提交，后面是路径
async function refAt(pl: Place) {
  const [first = '', ...rest] = pl.c.p.rest ? pl.c.url.pathname.slice(`${pl.at}/`.length).split('/').slice(1).map(decodeURIComponent) : [], head = (await core.defaultBranch(pl.repo))!, ref = first || head
  const sha = await g.resolve(pl.repo.dir, `refs/heads/${ref}`) ?? (core.COMMIT_ID.test(ref) ? await g.resolve(pl.repo.dir, ref) : null) ?? fail(404, 'Page not found.')
  return { ref, sha, path: rest.filter(Boolean).join('/'), head, moving: !core.COMMIT_ID.test(ref) || !!await g.resolve(pl.repo.dir, `refs/heads/${ref}`) }
}
const trail = (pl: Place, ref: string, path: string, head: string) => { const parts = path.split('/').filter(Boolean)
  return html`<div class="crumb files-at"><a href="${pl.at}/tree/${ref === head ? '' : encodeURIComponent(ref)}">${ref === head ? (pl.p ? '资料' : '文件') : ref.length === 40 ? `版本 ${ref.slice(0, 7)}` : ref}</a>${parts.map((x, i) => html`<span class="c-quiet">/</span>${i === parts.length - 1 ? html`<span>${x}</span>` : html`<a href="${pl.at}/tree/${encodeURIComponent(ref)}/${seg(parts.slice(0, i + 1).join('/'))}">${x}</a>`}`)}</div>` }
async function treePage(pl: Place) {
  code(pl)
  const { ref, sha, path, head, moving } = await refAt(pl), list = await g.tree(pl.repo.dir, sha, path) ?? fail(404, 'Page not found.'), may = moving && !!pl.u && !await core.pushDenial(pl.u, pl.repo, ref, 'update')
  const last = await g.lastCommits(pl.repo.dir, sha, list.map(e => e.name), path ? `${path}/` : ''), hide = path || ref !== head ? [] : ['routes'], routes = !path && ref === head && list.some(e => e.name === 'routes'), notes = path && list.some(e => e.name === 'README.md') ? await g.text(pl.repo.dir, sha, `${path}/README.md`, 200_000) : null
  await show(pl, 'files', html`${path || ref !== head ? html`<div class="files-head">${trail(pl, ref, path, head)}</div>` : ''}
    ${list.length ? entries(pl, ref, path, list.filter(e => !hide.includes(e.name)), last) : none('这里还是空的。')}${routes ? html`<p class="meta" style="margin-top:10px">已采纳的研究路线放在<a class="link" href="${pl.at}/tree/${encodeURIComponent(ref)}/routes">单独的文件夹</a>里，也可以在<a class="link" href="${pl.at}/routes">研究路线</a>里按状态看。</p>` : ''}
    ${may ? uploader(pl, ref, path) : pl.u && ref === head ? html`<p class="meta" style="margin-top:14px">${icon('lock', '', 14)} 主干由负责人维护。你可以<a class="link" href="${pl.at}/submit">提交成果</a>，文件会先放在你自己的路线里。</p>` : ''}
    ${notes ? html`<section class="reading">${markdown(notes, { repo: pl.at, blob: `${pl.at}/blob/${encodeURIComponent(ref)}/${seg(path)}/`, raw: `${pl.at}/raw/${encodeURIComponent(ref)}/${seg(path)}/` })}</section>` : ''}`, { title: path || (pl.p ? '资料' : '文件'), acts: may ? html`<a class="btn sm" href="${pl.at}/new/${encodeURIComponent(ref)}/${seg(path)}">${icon('plus', '', 15)}新建</a><a class="btn sm" href="#up">${icon('upload', '', 15)}上传</a>` : '' })
}
const csvRows = (text: string, sep: string) => { // 引号里的分隔符和换行算内容
  const rows: string[][] = [[]]; let cell = '', q = false
  for (let i = 0; i < text.length && rows.length <= 201; i++) { const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch }
    else if (ch === '"') q = true; else if (ch === sep) { rows.at(-1)!.push(cell); cell = '' } else if (ch === '\n') { rows.at(-1)!.push(cell.replace(/\r$/, '')); cell = ''; rows.push([]) } else cell += ch }
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell)
  return rows.filter(r => r.length)
}
async function blobPage(pl: Place) {
  code(pl)
  const { ref, sha, path, head, moving } = await refAt(pl), b = await g.blob(pl.repo.dir, sha, path, 2_000_000) ?? fail(404, 'Page not found.'), ext = path.split('.').pop()!.toLowerCase(), url = `${pl.at}/raw/${encodeURIComponent(ref)}/${seg(path)}`, may = moving && !!pl.u && !await core.pushDenial(pl.u, pl.repo, ref, 'update')
  const text = b.data && !b.data.subarray(0, 8000).includes(0) ? b.data.toString('utf8') : null, [last] = await g.log(pl.repo.dir, sha, { path, n: 1 }), shown = await shownNames([last?.author]), dir = path.split('/').slice(0, -1).join('/')
  const body = /^(png|jpe?g|gif|webp|svg)$/.test(ext) ? html`<p class="file-pic"><img src="${url}" alt="${path}"></p>` : /^(mp4|webm)$/.test(ext) ? html`<video controls src="${url}"></video>` : ext === 'pdf' ? html`<iframe class="pdf" src="${url}" title="${path}"></iframe>`
    : text === null ? blankslate('file', b.data ? '这种文件不能在网页里看' : '文件太大，网页里不显示', html`<a class="btn" href="${url}?download=1">${icon('download', '', 15)}下载</a>`)
    : /^(md|markdown)$/.test(ext) ? html`<div class="reading">${markdown(text, { repo: pl.at, blob: `${pl.at}/blob/${encodeURIComponent(ref)}/${dir ? `${seg(dir)}/` : ''}`, raw: `${pl.at}/raw/${encodeURIComponent(ref)}/${dir ? `${seg(dir)}/` : ''}` })}</div>`
    : /^(csv|tsv)$/.test(ext) ? (() => { const rows = csvRows(text, ext === 'tsv' ? '\t' : ','); return html`<div class="scroll"><table class="table data"><thead><tr>${rows[0]?.map(x => html`<th>${x}</th>`)}</tr></thead><tbody>${rows.slice(1, 201).map(r => html`<tr>${r.map(x => html`<td>${x}</td>`)}</tr>`)}</tbody></table></div>${rows.length > 200 ? html`<p class="meta">只显示前 200 行，下载看全部。</p>` : ''}` })()
    : html`<div class="box scroll"><table class="code-table"><tbody>${codeLines(text, path).map((l, i) => html`<tr id="L${i + 1}"><td class="num"><a href="#L${i + 1}">${i + 1}</a></td><td class="code">${raw(l)}</td></tr>`)}</tbody></table></div>`
  await show(pl, 'files', html`<div class="files-head">${trail(pl, ref, path, head)}<div class="acts"><a class="btn sm" href="${pl.at}/commits/${encodeURIComponent(ref)}/${seg(path)}">历史</a><a class="btn sm" href="${url}?download=1">${icon('download', '', 14)}下载</a>${may && text !== null && b.size < 500_000 ? html`<a class="btn sm" href="${pl.at}/edit/${encodeURIComponent(ref)}/${seg(path)}">${icon('pencil', '', 14)}修改</a>` : ''}${may ? html`<form method="post" action="${pl.at}/delete" data-confirm="删除 ${path}？历史里还能找回。"><input type="hidden" name="ref" value="${ref}"><button class="btn sm bad" name="path" value="${path}">删除</button></form>` : ''}</div></div>
    ${last ? html`<p class="metas" style="margin-bottom:14px">${avatar(last.author, 20)}<span>${shown(last.author)}</span><a href="${pl.at}/commit/${last.sha}">${last.subject}</a><span>${ago(last.time)}</span><span>${size(b.size)}</span></p>` : ''}${body}`, { title: path })
}
async function rawFile(pl: Place) {
  code(pl)
  const { sha, path } = await refAt(pl), b = await g.blob(pl.repo.dir, sha, path, 60_000_000), ext = path.split('.').pop()!.toLowerCase(), name = path.split('/').pop()!
  if (!b?.data) return fail(b ? 413 : 404, b ? '文件超过 60 MB，请用 git 取。' : 'Page not found.')
  // 别人传的文件：网页当文本给，图片放进沙箱，不能在本站的名下跑脚本
  const type = /^(html?|xhtml|xml|js|mjs|css)$/.test(ext) ? 'text/plain; charset=utf-8' : MIME[ext] ?? (b.data.subarray(0, 8000).includes(0) ? 'application/octet-stream' : 'text/plain; charset=utf-8')
  send(pl.c, 200, b.data, type, { 'cache-control': 'private, max-age=60', ...(ext === 'pdf' ? {} : { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox" }),
    ...(pl.c.url.searchParams.has('download') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } : {}) })
}
// 路线的说明：开头一段留给平台读，下面三段分开写。人自己改过标题的，就给整个文件
const PARTS: [string, string, number][] = [['已经确定的', '一行一条。会出现在题目的「目前知道什么」里，标着「还没有采纳」。', 5], ['试过不行的', '试了什么，为什么不行。后来的人就不用再走一遍。', 4], ['下一步', '你停下来的话，别人从这里接着做。', 3]]
const partsOf = (t: string) => { const m = /^([\s\S]*?)\n## 已经确定的\n([\s\S]*?)\n## 试过不行的\n([\s\S]*?)\n## 下一步\n?([\s\S]*)$/.exec(t.replace(/\r\n/g, '\n')); return m && !m.slice(1).some(x => /^## /m.test(x)) ? m.slice(1) : null }
const whole = (x: URLSearchParams) => { const p = x.getAll('part'); return p.length === PARTS.length ? `${x.get('head') ?? ''}${PARTS.map(([k], i) => `\n## ${k}\n\n${p[i].trim() ? `${p[i].trim()}\n` : ''}`).join('')}` : x.get('content') ?? '' }
async function editPage(pl: Place, fresh: boolean, f?: URLSearchParams, why = '', status = 200) {
  code(pl)
  const u = pl.u ?? fail(401, 'Sign in first.'), { ref, sha, path, head } = await refAt(pl), no = await core.pushDenial(u, pl.repo, ref, 'update')
  if (no) return fail(403, no)
  const was = fresh ? '' : await g.text(pl.repo.dir, sha, path, 500_000) ?? fail(404, 'Page not found.'), notes = /^routes\/.*README\.md$/.test(path), plainly = notes && !pl.c.url.searchParams.has('whole') ? partsOf(f?.get('content') ?? was) : null
  await show(pl, notes ? 'routes' : 'files', html`${why ? flash(why, 'error') : ''}<form class="stack" method="post" action="${pl.at}/save"><input type="hidden" name="ref" value="${ref}"><input type="hidden" name="base" value="${f?.get('base') ?? sha}">${fresh ? html`<label class="f">文件名<input name="path" value="${f?.get('path') ?? (path ? `${path}/` : '')}" placeholder="例如：实验记录/12-24.md" required autofocus></label>` : html`${plainly ? html`<h2>${/^# (.+)/m.exec(plainly[0])?.[1] ?? '写过程'}</h2>` : html`<div class="files-head">${trail(pl, ref, path, head)}</div>`}<input type="hidden" name="path" value="${path}">`}
    ${plainly ? html`<input type="hidden" name="head" value="${plainly[0]}">${PARTS.map(([k, small, rows], i) => html`<label class="f">${k}<textarea name="part" rows="${rows}">${plainly[i + 1].trim()}</textarea><small>${small}</small></label>`)}` : html`${notes ? html`<p class="meta">开头两道横线之间是给平台读的：接哪个任务、状态。下面几段是写给接着做的人看的，写到别人不用来问你就行。</p>` : ''}<textarea class="mono" name="content" rows="24" spellcheck="false" aria-label="内容">${f?.get('content') ?? was}</textarea>`}<label class="f"><span>改了什么 <em>选填</em></span><input name="message" maxlength="100" value="${f?.get('message') ?? ''}"></label><div class="form-end"><button class="btn primary">保存</button><a class="act" href="${notes ? `${pl.at}/routes/${seg(ref)}` : `${pl.at}/${fresh ? 'tree' : 'blob'}/${encodeURIComponent(ref)}/${seg(path)}`}">取消</a>${plainly ? html`<a class="act" href="?whole=1">改整个文件</a>` : ''}</div></form>`, { title: fresh ? '新建文件' : notes ? '写过程' : `修改 ${path}`, status, noStore: true })
}
async function commitsPage(pl: Place) {
  code(pl)
  const { ref, sha, path, head } = await refAt(pl), n = Math.max(0, Math.trunc(Number(pl.c.url.searchParams.get('skip')) || 0)), list = await g.log(pl.repo.dir, sha, { path: path || undefined, skip: n, n: 40 }), shown = await shownNames(list.map(l => l.author))
  await show(pl, 'files', html`<div class="files-head">${trail(pl, ref, path, head)}</div>${list.map(l => html`<div class="row">${avatar(l.author, 28)}<div class="grow"><a class="t" style="font-size:14.5px" href="${pl.at}/commit/${l.sha}">${l.subject}</a><p class="meta">${shown(l.author)}</p></div><span class="end">${ago(l.time)}</span></div>`)}${list.length === 40 ? html`<p style="margin-top:16px"><a class="btn" href="?skip=${n + 40}">更早的</a></p>` : ''}`, { title: '历史' })
}
async function commitPage(pl: Place) {
  code(pl)
  const sha = core.COMMIT_ID.test(pl.c.p.sha) ? await g.resolve(pl.repo.dir, pl.c.p.sha) : null, l = sha && await g.commit(pl.repo.dir, sha)
  if (!l) return fail(404, 'Page not found.')
  const files = await g.diff(pl.repo.dir, l.parents[0] ? ['diff', l.parents[0], l.sha] : ['show', '--format=', l.sha]), shown = await shownNames([l.author]), checks = await core.statusesFor(pl.repo, l.sha)
  await show(pl, 'files', html`<div class="thread-head"><h2>${l.subject}</h2><p class="metas">${avatar(l.author, 20)}<span>${shown(l.author)}</span><span>${ago(l.time)}</span><span class="sha">${l.sha.slice(0, 7)}</span><a href="${pl.at}/tree/${l.sha}">看这个版本的文件</a></p>${l.body ? html`<p style="white-space:pre-line">${l.body}</p>` : ''}</div>${checks.length ? checkRows(pl, checks) : ''}${diffView(files, p => `${pl.at}/blob/${l.sha}/${seg(p)}`)}`, { title: l.subject })
}

// ---- 登记 --------------------------------------------------------------------------
export function repoRoutes(r: Router) {
  const B = '/:owner/:repo', get = (path: string, f: (pl: Place) => unknown) => r.on('GET', B + path, async c => f(await place(c)))
  // 动作：要登录，参与过的问题自动关注；不成功时回到能接着改的那一页（again），没有给就由出错页说明
  const post = (path: string, f: (pl: Place, u: User, x: URLSearchParams, files: { name: string; data: Buffer }[]) => Promise<string>, again?: (pl: Place, x: URLSearchParams, why: string, status: number) => unknown) => r.on('POST', B + path, async c => {
    const u = person(c), pl = await place(c), { f: x, files } = await multi(c), run = async () => { const to = await f(pl, u, x, files); if (pl.p) await followProblem(u, pl.p, true); redirect(c, to) }
    await (again ? or(run, (why, s) => again(pl, x, why, s)) : run())
  })
  // 仓库自己的地址（接口和 git 里写的就是它）：开放问题的已经由 problemPages 接走，项目的主页是 /名字
  get('', pl => redirect(pl.c, `/${pl.repo.owner}`))
  get('/discussion', pl => talksPage(pl))
  post('/discussion', async (pl, u, x) => { const i = await core.createIssue(u, pl.repo, { title: x.get('title') ?? '', body: x.get('body') ?? '', labels: ['question'] }); said(pl.c, '发出去了，有人回答会提醒你。'); return `${pl.at}/issues/${i.number}` }, talksPage)
  get('/issues', pl => tasksPage(pl))
  get('/issues/new', pl => tasksPage(pl))
  post('/issues', async (pl, u, x) => { const to = pl.v && x.get('for') ? (await peopleOf(pl.v.s)).find(m => m.login === x.get('for')) : undefined, i = await core.createIssue(u, pl.repo, { title: x.get('title') ?? '', body: [x.get('body')?.trim(), to && `想请 @${to.login} 来做。`].filter(Boolean).join('\n\n'), parent: Number(x.get('parent')) || null }); said(pl.c, i.parent ? '拆出一步了，谁都能接。' : to ? `任务加好了，已经提醒${(await shownNames([to.login]))(to.login)}。` : '任务加好了，谁都能接。'); return `${pl.at}/issues/${i.parent ?? i.number}` }, tasksPage)
  const issue = async (pl: Place) => await core.issueByNumber(pl.repo, Number(pl.c.p.n)) ?? fail(404, 'Page not found.')
  get('/issues/:n', pl => issuePage(pl, Number(pl.c.p.n)))
  get('/issues/:n/edit', async pl => { const i = await issue(pl); if (!pl.u || !await core.canModerate(pl.u, pl.repo, i.author_id)) fail(403, '由提出的人或负责人修改。'); await show(pl, isTalk(i) ? 'chat' : 'tasks', html`<form class="stack" method="post" style="max-width:760px"><label class="f">标题<input name="title" value="${i.title}" maxlength="120" required></label><label class="f">说明<textarea name="body" rows="12">${i.body}</textarea></label><div class="form-end"><button class="btn primary">保存</button><a class="act" href="${pl.at}/issues/${i.number}">取消</a></div></form>`, { title: '修改' }) })
  post('/issues/:n/edit', async (pl, u, x) => { const i = await issue(pl); await core.updateIssue(u, pl.repo, i, { title: x.get('title') ?? i.title, body: x.get('body') ?? i.body }); return `${pl.at}/issues/${i.number}` })
  post('/issues/:n/comment', async (pl, u, x) => { const i = await issue(pl), text = (x.get('body') ?? '').trim(), to = x.get('state'); if (!text && !to) fail(422, '写点什么再发。'); if (text) await core.comment(u, pl.repo, i, text); if (to === 'closed' || to === 'open') await core.updateIssue(u, pl.repo, i, { state: to }); return `${pl.at}/${i.head ? 'pull' : 'issues'}/${i.number}` }, (pl, x, why, s) => issuePage(pl, Number(pl.c.p.n), x.get('body') ?? '', why, s))
  post('/issues/:n/uncomment', async (pl, u, x) => { await core.deleteComment(u, pl.repo, Number(x.get('id'))); return `${pl.at}/issues/${pl.c.p.n}` })
  post('/issues/:n/kind', async (pl, u) => { const i = await issue(pl); await core.updateIssue(u, pl.repo, i, { labels: core.labelsOf(i).filter(l => l !== 'question') }); return `${pl.at}/issues/${i.number}` })
  post('/issues/:n/take', async (pl, u) => { const i = await issue(pl), to = await startRoute(pl, u, { title: i.title, issue: i.number }); said(pl.c, '这个任务你接下了。过程写在这一页，做完点「提交成果」。'); return to }, (pl, _x, why, s) => issuePage(pl, Number(pl.c.p.n), '', why, s))

  get('/routes', routesPage)
  get('/routes/*', pl => (pl.c.p.rest ? routePage(pl) : routesPage(pl)))
  post('/routes', async (pl, u, x) => { const from = x.get('from') ? (await routeNotes(pl.repo)).find(y => y.name === x.get('from')) ?? fail(404, 'Page not found.') : undefined, to = await startRoute(pl, u, { title: x.get('aim') ?? '', from }); said(pl.c, from ? '接过来了，前面的工作都在，仍然署原作者的名字。' : '路线开好了。过程写在这一页，做完点「提交成果」。'); return to })
  // 换状态：改说明开头的那一行，和用 git 改是一回事
  post('/routes/*', async (pl, u, x) => { const y = await routeAt(pl), to = ['working', 'done', 'dropped'].find(s => s === x.get('status')) ?? fail(422, 'Unknown status.'), path = `${y.dir}/README.md`, was = await g.text(pl.repo.dir, y.sha, path, 100_000) ?? '', has = core.frontMatter(was).has
    const next = has ? was.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (_m, b: string) => `---\n${/^status:/m.test(b) ? b.replace(/^status:.*$/m, `status: ${to}`) : `${b}\nstatus: ${to}`}\n---`) : `---\nstatus: ${to}\n---\n${was}`
    await commitFiles(u, pl.repo, y.name, [{ path, content: next }], { working: '继续做', done: '标为做完了', dropped: '标为走不通' }[to]!); said(pl.c, { working: '又开始做了。', done: '标为做完了。要大家采纳，再点「提交成果」。', dropped: '标为走不通，留着给后来的人看。' }[to]!); return `${pl.at}/routes/${seg(y.name)}` })

  get('/submit', pl => submitPage(pl))
  // 推送以后 git 打印的地址（GitHub 的写法）：去提交这条路线的成果
  get('/compare/*', pl => redirect(pl.c, `${pl.at}/submit?route=${encodeURIComponent(decodeURIComponent(pl.c.p.rest ?? '').split('...').pop() ?? '')}`))
  post('/submit', async (pl, u, x, files) => { const { number } = await submitWork(pl, u, x, files); said(pl.c, `交上去了。${pl.p ? '照看这道题的人' : '项目里的人'}会看到，采纳或有疑问都会提醒你。`); return `${pl.at}/pull/${number}` }, submitPage)
  get('/pull/:n', pl => pullPage(pl, Number(pl.c.p.n)))
  get('/pulls', pl => redirect(pl.c, pl.p ? `${pl.at}/results` : `/${pl.repo.owner}?tab=outcomes`))
  const pull = async (pl: Place) => { const i = await issue(pl); return i.head ? i : fail(404, 'Page not found.') }
  post('/pull/:n/review', async (pl, u, x) => { const i = await pull(pl), text = x.get('body') ?? '', v = x.get('verdict') ?? 'COMMENT'; if (v === 'COMMENT') await core.comment(u, pl.repo, i, text); else await core.review(u, pl.repo, i, v, text); said(pl.c, v === 'APPROVE' ? '记下了：你核对过，同意采纳。' : v === 'REQUEST_CHANGES' ? '请作者修改了，改好会提醒你。' : '发出去了。'); return `${pl.at}/pull/${i.number}` }, (pl, x, why, s) => pullPage(pl, Number(pl.c.p.n), x.get('body') ?? '', why, s))
  post('/pull/:n/adopt', async (pl, u, x) => { const i = await pull(pl); await core.merge(u, pl.repo, i, x.get('head') ?? undefined); said(pl.c, '采纳了，已经告诉作者。署名和记录都留着。'); return `${pl.at}/pull/${i.number}` }, (pl, _x, why, s) => pullPage(pl, Number(pl.c.p.n), '', why, s))
  post('/pull/:n/close', async (pl, u) => { const i = await pull(pl); await core.updateIssue(u, pl.repo, i, { state: 'closed' }); said(pl.c, i.author_id === u.id ? '撤回了，路线还在。' : '没有采纳，记录还在。'); return `${pl.at}/pull/${i.number}` })

  get('/jobs/:id', async pl => { const was = pl.c.url.searchParams.get('fresh'); if (was) { const j = await core.jobById(pl.repo, Number(pl.c.p.id)); return send(pl.c, j && j.state !== was ? 200 : 204, '') } await jobPage(pl) })
  post('/jobs/:id/again', async (pl, u) => { const j = await core.jobById(pl.repo, Number(pl.c.p.id)) ?? fail(404, 'Page not found.'), id = await core.checkAgain(u, pl.repo, j); return `${pl.at}/jobs/${typeof id === 'number' ? id : j.id}` })
  post('/rules/approve', async (pl, u, x) => { await core.approveRules(u, pl.repo, x.get('sha') || undefined); said(pl.c, '批准了，已有的成果会照新的检验重新算。'); return `${pl.at}/checks` })

  get('/tree/*', treePage)
  get('/blob/*', blobPage)
  get('/raw/*', rawFile)
  get('/new/*', pl => editPage(pl, true))
  get('/edit/*', pl => editPage(pl, false))
  get('/commits/*', commitsPage)
  get('/commit/:sha', commitPage)
  const branch = async (pl: Place, x: URLSearchParams) => { const ref = x.get('ref') || (await core.defaultBranch(pl.repo))!; if (!await g.resolve(pl.repo.dir, `refs/heads/${ref}`)) fail(404, 'Page not found.'); return ref }
  post('/save', async (pl, u, x) => { const ref = await branch(pl, x), path = core.cleanPath(x.get('path') ?? '') ?? fail(422, '写一个文件名。'), base = x.get('base') ?? '', tip = await g.resolve(pl.repo.dir, `refs/heads/${ref}`)
    // 打开以后别人改过同一个文件，就不盖掉
    if (base && base !== tip && core.COMMIT_ID.test(base)) { const [a, b] = await Promise.all([g.text(pl.repo.dir, base, path), g.text(pl.repo.dir, tip!, path)]); if (a !== b) fail(409, '刚才有人改过这个文件。请先复制你写的内容，重新打开再保存。') }
    await commitFiles(u, pl.repo, ref, [{ path, content: whole(x).replace(/\r\n/g, '\n') }], (x.get('message') ?? '').trim() || `更新 ${path}`)
    said(pl.c, /^routes\/.*README\.md$/.test(path) ? (pl.p ? '存好了。确定了的几条会出现在题目页上，写着你的名字。' : '存好了。') : '存好了。')
    return /^routes\/.*README\.md$/.test(path) && ref !== await core.defaultBranch(pl.repo) ? `${pl.at}/routes/${seg(ref)}` : path === 'README.md' && !(await core.defaultBranch(pl.repo) !== ref) ? (pl.p ? pl.at : `/${pl.repo.owner}`) : `${pl.at}/blob/${encodeURIComponent(ref)}/${seg(path)}` },
    (pl, x, why, s) => { if (x.has('part')) x.set('content', whole(x)); pl.c.p.rest = 'x'; pl.c.url.pathname = `${pl.at}/edit/${encodeURIComponent(x.get('ref') ?? 'main')}/${seg(x.get('path') ?? '')}`; return editPage(pl, true, x, why, s) })
  post('/upload', async (pl, u, x, files) => { const ref = await branch(pl, x), dir = x.get('dir') ?? ''; if (!files.length) fail(422, '先选文件。'); await commitFiles(u, pl.repo, ref, files.map(y => ({ path: under(dir, y.name), content: y.data })), files.length === 1 ? `上传 ${files[0].name}` : `上传 ${files.length} 个文件`); said(pl.c, files.length === 1 ? `${files[0].name} 传好了。` : `${files.length} 个文件传好了。`)
    const rt = (await routeNotes(pl.repo)).find(y => y.name === ref && y.dir === dir); return rt ? `${pl.at}/routes/${seg(ref)}` : `${pl.at}/tree/${encodeURIComponent(ref)}/${seg(dir)}` })
  post('/delete', async (pl, u, x) => { const ref = await branch(pl, x), path = core.cleanPath(x.get('path') ?? '') ?? fail(422, '写一个文件名。'); if (path === 'README.md') fail(422, '说明这一页不能删，可以改。'); await commitFiles(u, pl.repo, ref, [{ path, content: null }], `删除 ${path}`); said(pl.c, '删掉了，历史里还能找回。'); return `${pl.at}/tree/${encodeURIComponent(ref)}/${seg(path.split('/').slice(0, -1).join('/'))}` })
}
export { none, signin }
