// 动态：谁在哪个问题、哪个项目里做了什么。首页看和自己有关的，研究进展看全站公开的，组织和项目看自己的。
// 内核的事件（路线、任务、成果提交、检验）和平台的几样（新问题、公开的成果、招募、活动）合成一条线，读的人看得到的才列。
import * as core from './core.ts'
import type { User } from './core.ts'
import { all } from './db.ts'
import { LIBRARY } from './house.ts'
import { seg } from './http.ts'
import { routeNotes } from './route-notes.ts'
import { problemsFor, rungsOf, sayOf } from './library.ts'
import { outcomesWhere } from './outcomes.ts'
import { KINDS as RECRUITS, recruitsWhere } from './recruit.ts'
import { ladder } from './parts.ts'
import { ago, avatar, html, icon, plain } from './render.ts'
import { shownNames, type Shown } from './people.ts'
import { SEES, visible, type Sees } from './spaces.ts'

export type Item = { at: number; who: string | null; agent: boolean; say: string; title: string; href: string; place: string; place_href: string; cover: string; n: number; text?: string; shut?: string; good?: boolean }
type Param = string | number | null
// 事件里值得让人知道的几种，和它们在这里的说法。更新分支太碎，同一个人对同一条路线的连成一条。
const SAY: Record<string, string> = { branch_created: '开了一条研究路线', pushed: '更新了路线', issue_opened: '提出了', commented: '回复了', pr_opened: '提交了成果', pr_merged: '采纳了成果', closed: '完成了', verified: '通过了检验', reviewed: '评审了' }
type Row = { kind: string; data: string; at: number; actor: string | null; agent: boolean | null; owner: string; repo: string; title: string | null; cover: string | null; sees: Sees | null; words: string | null }
async function events(u: User | null | undefined, where: string, params: Param[], limit: number): Promise<Item[]> {
  const [seen, p] = await core.readable(u)
  const rows = await all<Row>(`SELECT e.kind, e.data, e.created_at AS at, a.name AS actor, a.kind = 'agent' AS agent, o.name AS owner, r.name AS repo, COALESCE(q.title, s.title) AS title, COALESCE(q.cover, s.cover) AS cover, COALESCE(q.sees, s.sees) AS sees,
      CASE WHEN e.kind = 'commented' THEN (SELECT t.body FROM timeline t WHERE t.issue_id = i.id AND t.actor_id = e.actor_id AND t.kind = 'comment' AND t.created_at < e.created_at + 5000 ORDER BY t.id DESC LIMIT 1) WHEN e.kind IN ('issue_opened', 'pr_opened') THEN i.body END AS words
    FROM open_events e JOIN repos r ON r.id = e.repo_id JOIN users o ON o.id = r.owner_id LEFT JOIN users a ON a.id = e.actor_id LEFT JOIN problems q ON q.repo_id = r.id LEFT JOIN spaces s ON s.org_id = r.owner_id AND s.kind = 'project' LEFT JOIN issues i ON i.repo_id = e.repo_id AND i.number = (e.data::jsonb ->> 'number')::int
    WHERE ${seen} AND ${where} AND e.kind IN (${Object.keys(SAY).map(k => `'${k}'`).join()}) AND COALESCE(a.name, '') <> '${core.OPERATOR}' AND COALESCE(q.title, s.title) IS NOT NULL ORDER BY e.id DESC LIMIT ${limit * 5}`, ...p, ...params)
  const out: Item[] = []
  for (const r of rows) {
    const d = JSON.parse(r.data) as { branch?: string; number?: number; title?: string; what?: string; value?: string; job?: number }
    if (d.branch === core.ISSUES_BRANCH || (d.branch === 'main' && !d.number && !d.job)) continue
    const base = `/${r.owner}/${r.repo}`, place = r.owner === LIBRARY ? base : `/${r.owner}`
    const item = { at: Number(r.at), who: r.actor, agent: !!r.agent, say: SAY[r.kind], good: r.kind === 'pr_merged' || r.kind === 'verified', title: d.title ?? (d.what ? `${d.what}：${d.value}` : d.branch ?? ''), n: 1, place: r.title!, place_href: place, cover: r.cover ?? '', shut: r.sees && r.sees !== 'public' ? SEES[r.sees] : '', text: plain((r.words ?? '').split(/\n\s*\n/)[0], 120),
      href: d.number ? `${base}/${r.kind.startsWith('pr_') || r.kind === 'reviewed' ? 'pull' : 'issues'}/${d.number}` : d.job ? `${base}/jobs/${d.job}` : d.branch ? `${base}/routes/${seg(d.branch)}` : base }
    const same = out.find(x => x.who === item.who && x.href === item.href && x.at - item.at < 864e5 && (x.say === item.say || item.say === SAY.pushed || x.say === SAY.pushed))
    if (same) { same.n++; same.good ||= item.good; if (same.say === SAY.pushed && item.say !== SAY.pushed) same.say = item.say } else out.push(item)
    if (out.length >= limit) break
  }
  // 路线在事件里只有分支名，页面上写它自己的标题
  const on = (x: Item) => /^\/([^/]+)\/([^/]+)\/routes\/(.+)$/.exec(x.href)
  await Promise.all([...new Set(out.flatMap(x => { const m = on(x); return m ? [`${m[1]}/${m[2]}`] : [] }))].map(async at => {
    const [owner, name] = at.split('/'), repo = await core.repoByName(owner, name), titles = new Map((repo ? await routeNotes(repo) : []).map(r => [`/${at}/routes/${seg(r.name)}`, r.aim ?? r.heading]))
    for (const x of out) x.title = titles.get(x.href) ?? x.title
  }))
  // 同一个人开了路线、又用同一个题目交了成果，是一件事，只留最近的一步
  return out.filter((x, i) => out.findIndex(y => y.who === x.who && y.title === x.title && y.place_href === x.place_href) === i)
}
const newest = (lists: Item[][], limit: number) => lists.flat().sort((a, b) => b.at - a.at).slice(0, limit)

// 全站：新开放的问题、公开的成果，和看得到的问题与公开项目里的研究动态
export async function community(u: User | null | undefined, limit = 40, unit = ''): Promise<Item[]> {
  const [problems, outcomes, seen] = await Promise.all([
    problemsFor(u, `p.state = 'open'${unit ? ' AND p.unit = ?' : ''} ORDER BY p.opened_at DESC LIMIT ${limit}`, ...(unit ? [unit] : [])),
    outcomesWhere(`${unit ? 's.unit = ? AND ' : ''}TRUE ORDER BY o.created_at DESC LIMIT ${limit}`, ...(unit ? [unit] : [])), visible(u)])
  // 项目看不到，它公开的那一项还是看得到：只写成果自己，不给一个打不开的地址
  const open = new Set(outcomes.length ? (await all<{ org_id: number }>(`SELECT s.org_id FROM spaces s WHERE ${seen[0]} AND s.org_id = ANY(string_to_array(?, ',')::bigint[])`, ...seen[1], outcomes.map(o => o.org_id).join())).map(s => s.org_id) : [])
  const list = await events(u, `(q.id IS NOT NULL OR (s.org_id IS NOT NULL AND ${seen[0]}))${unit ? ' AND COALESCE(q.unit, s.unit) = ?' : ''}`, [...seen[1], ...(unit ? [unit] : [])], limit)
  return newest([list, problems.map(p => ({ at: Number(p.opened_at), who: p.asker ?? core.OPERATOR, agent: false, say: p.asker ? '提出了新问题' : '整理了新问题', title: p.title, href: `/${LIBRARY}/${p.repo}`, place: '', place_href: '', cover: p.cover, shut: p.sees === 'public' ? '' : SEES.campus, n: 1, text: sayOf(p) })),
    outcomes.map(o => ({ at: o.created_at, who: o.credits[0]?.name ?? null, agent: false, say: '公开了成果', good: true, title: o.title, href: `/outcomes/${o.id}`, ...(open.has(o.org_id) ? { place: o.space_title, place_href: `/${o.space}` } : { place: '', place_href: '' }), cover: '', n: 1, text: o.claim }))], limit)
}
// 和我有关：关注的问题、所在的项目，本院系新开放的问题，合我院系或技能的招募。自己做的不算新闻；活动在首页的日程里。
export async function around(u: User, limit = 12): Promise<Item[]> {
  const [list, problems, recruits] = await Promise.all([
    events(u, `COALESCE(e.actor_id, 0) <> ? AND (r.id IN (SELECT x.repo_id FROM problem_follows f JOIN problems x ON x.id = f.problem WHERE f.user_id = ?) OR r.owner_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND state = 'active'))`, [u.id, u.id, u.id], limit),
    problemsFor(u, "p.state = 'open' AND COALESCE(p.asker_id, 0) <> ? AND p.unit <> '' AND p.unit IN (SELECT unit FROM affiliations WHERE user_id = ?) ORDER BY p.opened_at DESC LIMIT 4", u.id, u.id),
    recruitsWhere(`r.state = 'open' AND r.author_id <> ? AND (r.problem IN (SELECT problem FROM problem_follows WHERE user_id = ?) OR EXISTS (SELECT 1 FROM profiles f, jsonb_array_elements_text(NULLIF(f.tags, '')::jsonb) t WHERE f.user_id = ? AND length(t) > 1 AND r.wants ILIKE '%' || t || '%')) ORDER BY r.id DESC LIMIT 3`, u.id, u.id, u.id)])
  return newest([list, problems.map(p => ({ at: Number(p.opened_at), who: p.asker ?? core.OPERATOR, agent: false, say: p.asker ? '在你的院系提出了新问题' : '为你的院系整理了新问题', title: p.title, href: `/${LIBRARY}/${p.repo}`, place: '', place_href: '', cover: p.cover, shut: p.sees === 'public' ? '' : SEES.campus, n: 1, text: sayOf(p) })),
    recruits.map(r => ({ at: r.created_at, who: r.author, agent: false, say: `发布了${RECRUITS[r.kind]}`, title: r.title, href: `/recruits/${r.id}`, place: '', place_href: '', cover: r.cover ?? '', n: 1, text: r.wants ? `需要 ${r.wants}` : '' }))], limit)
}
// 一个组织：它名下项目和以它名义提出的问题里的动态
export const ofSpace = (u: User | null | undefined, org: number, unit = '', limit = 10) => events(u, `(r.owner_id = ? OR r.owner_id IN (SELECT org_id FROM spaces WHERE parent_id = ?) OR (q.org_id = ? AND q.org_ok_at IS NOT NULL)${unit ? ' OR q.unit = ?' : ''})`, [org, org, org, ...(unit ? [unit] : [])], limit)
export const ofRepo = (u: User | null | undefined, repo: number, limit = 10) => events(u, 'r.id = ?', [repo], limit)
// 一个人和他的智能体做过的，看的人看得到的才列
export const ofPerson = (u: User | null | undefined, id: number, limit = 12) => events(u, '(a.id = ? OR a.owner_id = ?)', [id, id], limit)

export async function streamRows(list: Item[], o: { place?: boolean; pictures?: boolean } = {}) {
  const shown = await shownNames(list.map(x => x.who))
  return list.map(x => html`<article class="flowrow">${x.who ? avatar(x.who, 26, x.agent) : html`<span class="flowmark">${icon('calendar')}</span>`}<div class="grow"><p>${x.who ? html`<a class="name" href="/${x.who}">${shown(x.who)}</a> ` : ''}${x.say} <a class="what" href="${x.href}">${x.title}</a>${x.n > 1 ? html` <span class="n">${x.n} 次</span>` : ''}</p>
    ${x.text ? html`<p class="clip2 sub">${x.text}</p>` : ''}${o.place !== false && x.place ? html`<p class="sub"><a href="${x.place_href}">${x.place}</a></p>` : ''}</div>${o.pictures !== false && x.cover ? html`<a class="flowpic" href="${x.href}" tabindex="-1" aria-hidden="true"><img src="${x.cover}" width="56" height="56" alt="" loading="lazy"></a>` : ''}<time class="end">${x.at > Date.now() - 1000 ? '' : ago(x.at)}</time></article>`)
}

// 同一个问题、同一个项目里的几步是一件事：合在一起，最近的一步在最前。一件事多大由它在名单里的位置定，不是每一步一行。
export type Story = { title: string; href: string; cover: string; steps: Item[]; line?: string; pic?: unknown; tag?: string; shut?: string }
export const stories = (list: Item[]): Story[] => [...Map.groupBy(list, x => x.place_href || x.href)].map(([href, steps]) => ({ href, steps, title: steps.find(x => !x.place_href)?.title ?? steps[0].place, cover: steps.find(x => x.cover)?.cover ?? '', shut: steps.find(x => x.shut)?.shut }))
// 哪一件打头：两周里通过了检验、被采纳或公开了的；没有就挑来往最多的一件。不公开的不打头
export function leadFirst(list: Story[]) {
  const open = list.filter(s => s.cover && !s.shut), since = Date.now() - 14 * 864e5, busy = (s: Story) => s.steps.filter(x => x.at > since).length
  const lead = open.find(s => s.steps.some(x => x.good && x.at > since)) ?? open.toSorted((a, b) => busy(b) - busy(a))[0]
  return { lead, list: lead ? [lead, ...list.filter(s => s !== lead)] : list }
}
export const stepLine = (x: Item, s: Pick<Story, 'title'>, shown: Shown) => html`${x.who ? html`<a class="name" href="/${x.who}">${shown(x.who)}</a>` : ''}${x.say}${x.title === s.title ? '' : html`<a class="what" href="${x.href}">${x.title}</a>`}`
export const hands = (s: Pick<Story, 'steps'>) => [...new Map(s.steps.filter(x => x.who && x.who !== core.OPERATOR).map(x => [x.who!, x])).values()].slice(0, 5)
const shot = (s: Story) => s.cover ? html`<a class="story-pic" href="${s.href}" tabindex="-1" aria-hidden="true"><img src="${s.cover}" alt="" loading="lazy"></a>` : s.pic ? html`<a class="story-mark" href="${s.href}" tabindex="-1" aria-hidden="true">${s.pic}</a>` : ''
// 不是谁都看得到的，写明给谁看
const shut = (s: Story) => s.shut ? html`<span class="shut">${icon('lock', '', 12)}${s.shut}</span>` : ''
const since = (s: Story) => s.steps[0] && s.steps[0].at < Date.now() - 1000 ? ago(s.steps[0].at) : ''
// 大的一件：图、题目、最近一步和它的原话，后面跟着前几步
export const storyBig = (s: Story, shown: Shown, rungs?: unknown) => { const [now, ...rest] = s.steps, who = hands(s)
  return html`<article class="story wide">${shot(s)}<div class="grow"><h3><a href="${s.href}">${s.title}</a></h3>${now ? html`<p class="story-now">${stepLine(now, s, shown)}</p>${now.text ? html`<p class="story-text clip3">${now.text}</p>` : ''}` : s.line ? html`<p class="story-text clip3">${s.line}</p>` : ''}
    ${rungs || rest.length ? rungs ?? html`<ul class="story-rest">${rest.slice(0, 3).map(x => html`<li>${stepLine(x, s, shown)}</li>`)}</ul>` : ''}<p class="metas">${who.length > 1 ? html`<span class="avs">${who.map(x => html`<a href="/${x.who}">${avatar(x.who, 24, x.agent)}</a>`)}</span>` : ''}${s.tag ? html`<span>${s.tag}</span>` : ''}${shut(s)}<span class="c-quiet">${since(s)}</span></p></div></article>` }
export const storyMid = (s: Story, shown: Shown) => html`<article class="story mid">${shot(s)}<div class="grow"><h3><a href="${s.href}">${s.title}</a></h3>${s.steps[0] ? html`<p class="story-now">${stepLine(s.steps[0], s, shown)}</p>` : s.line ? html`<p class="story-now clip2">${s.line}</p>` : ''}<p class="metas">${s.tag ? html`<span>${s.tag}</span>` : ''}${shut(s)}<span class="c-quiet">${since(s)}</span></p></div></article>`
export const storyBrief = (s: Story, shown: Shown) => html`<article class="story brief"><h3><a href="${s.href}">${s.title}</a></h3><p>${s.steps[0] ? stepLine(s.steps[0], s, shown) : s.line ?? ''}${s.shut ? html` ${shut(s)}` : ''}</p><span class="end">${since(s)}</span></article>`
// 头一件最大，接着两件并排，其余一行一件
export async function storyPage(list: Story[], o: { big?: boolean; mid?: number; u?: User | null } = {}) {
  const big = o.big === false ? 0 : 1, mid = big + (o.mid ?? 2), [, owner, name] = /^\/([^/]+)\/([^/]+)$/.exec(big ? list[0]?.href ?? '' : '') ?? [], repo = owner && await core.repoByName(owner, name), rungs = repo ? await rungsOf(o.u ?? null, { repo_id: repo.id }) : null
  const shown = await shownNames([...list.flatMap(s => s.steps.map(x => x.who)), ...rungs?.list.map(x => x.who) ?? []]), climb = rungs && ladder(rungs.metric, rungs.list.map(x => ({ who: x.start ? '起步做法' : shown(x.who), score: x.score })))
  return html`${list.slice(0, big).map(s => storyBig(s, shown, climb ?? undefined))}${mid > big && list.length > big ? html`<div class="story-pair">${list.slice(big, mid).map(s => storyMid(s, shown))}</div>` : ''}${list.slice(mid).map(s => storyBrief(s, shown))}`
}
