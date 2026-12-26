// 研究进展、科研资源、搜索。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as core from '../core.ts'
import { all, ROOT } from '../db.ts'
import { sastOf, SCHOOL } from '../house.ts'
import { type Ctx, type Router } from '../http.ts'
import { problemsFor } from '../library.ts'
import { meetsSeen, meetsWhere } from '../meets.ts'
import { outcomeRows, outcomesWhere } from '../outcomes.ts'
import { affiliationsOf, identities, shownNames, unitName, unitsLike } from '../people.ts'
import { recruitRows, recruitsWhere } from '../recruit.ts'
import { avatar, blankslate, html, icon, raw, type Html } from '../render.ts'
import { page } from '../shell.ts'
import { placeOf, spaces, visible, type Space } from '../spaces.ts'
import { community, leadFirst, stories, storyPage } from '../stream.ts'
import { meetRows, probRows, spaceRows } from './orgs.ts'
import { none } from './repo.ts'

const human = (c: Ctx) => (c.user?.kind === 'human' && !c.viaToken ? c.user : null)

async function progress(c: Ctx) {
  const u = human(c), unit = u ? (await affiliationsOf(u.id))[0]?.unit ?? '' : '', show = c.url.searchParams.get('show') ?? '', only = show === 'unit' && !!unit
  const [news, outs] = await Promise.all([show === 'outcomes' ? [] : community(u, 60, only ? unit : ''), outcomesWhere(`TRUE ORDER BY o.created_at DESC LIMIT ${show === 'outcomes' ? 60 : 5}`)])
  const { lead, list } = leadFirst(stories(news)), tab = (k: string, l: string) => html`<a href="/progress${k ? `?show=${k}` : ''}"${k === show ? raw(' aria-current="page"') : ''}>${l}</a>`
  await page(c, { title: '研究进展', nav: 'progress', desc: '新提出的问题、正在做的研究路线、被采纳的成果。', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>研究进展</h1></div></div>
    <nav class="chips" style="margin-bottom:12px" aria-label="范围">${tab('', '全部')}${tab('outcomes', '公开的成果')}${unit ? tab('unit', unitName(unit)) : ''}</nav>
    <div class="split"><div>${show === 'outcomes' ? (outs.length ? await outcomeRows(outs) : blankslate('sparkles', '还没有公开的成果', '项目里做出来的结论，由负责人挑选以后公开在这里。')) : news.length ? await storyPage(list, { big: !!lead, mid: 4, u: c.user }) : blankslate('chart', '还没有进展', html`从<a class="link" href="/problems">一个问题</a>开始。`)}</div>
    <aside class="aside">${show !== 'outcomes' && outs.length ? html`<div><h3>最近公开的成果</h3>${outs.map(o => html`<p style="margin-bottom:10px"><a class="t" style="font-size:14.5px" href="/outcomes/${o.id}">${o.title}</a><br><span class="meta">${o.space_title}</span></p>`)}</div>` : ''}<div><h3>怎样算可信</h3><ul class="qa"><li><b>通过检验</b>题目自己带的程序跑过，日志公开。</li><li><b>别人复现</b>另一个人照着步骤做出了同样的结果。</li><li><b>已采纳</b>照看问题的人看过，合进了题目的主线。</li></ul></div></aside></div></div>` })
}

type Resource = { id: string; name: string; type: string; by: string; brief: string; tags: string; note: string; url: string; action: string; source?: string; secondary?: string }
const RESOURCES: Resource[] = JSON.parse(readFileSync(join(ROOT, 'src/resources.json'), 'utf8')), TYPES = [...new Set(RESOURCES.map(r => r.type))]
const TYPE_ICON: Record<string, string> = { 算力与环境: 'server', 模型与工具: 'agent', 数据与文献: 'book-open', 仪器与实验: 'microscope' }
const matches = (r: Resource, q: string) => `${r.name} ${r.by} ${r.brief} ${r.tags}`.toLowerCase().includes(q)
const resRow = (r: Resource) => html`<article class="row top" id="${r.id}"><span class="flowmark" style="width:38px;height:38px">${icon(TYPE_ICON[r.type] ?? 'link', '', 19)}</span><div class="grow"><b class="t">${r.name}</b> <span class="meta">${r.by}</span><p class="sub">${r.note}</p><p class="metas" style="margin-top:5px"><a class="link" href="${r.url}" rel="noopener" target="_blank">${r.action}</a>${r.source ? html`<a class="link" href="${r.source}" rel="noopener" target="_blank">${r.secondary}</a>` : ''}</p></div></article>`
async function resources(c: Ctx) {
  const q = (c.url.searchParams.get('q') ?? '').trim().toLowerCase().slice(0, 60), type = c.url.searchParams.get('type') ?? '', list = RESOURCES.filter(r => (!type || r.type === type) && (!q || matches(r, q)))
  await page(c, { title: '科研资源', nav: 'resources', desc: '校内的算力、模型、数据、文献和仪器，去哪里申请。', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>科研资源</h1><p>校内的算力、模型、数据、文献和仪器，去哪里申请、怎么用。</p></div></div>
    <div class="split"><div><form class="filter" action="/resources" data-auto><input type="search" name="q" value="${q}" placeholder="例如 GPU、电镜、气象数据" aria-label="搜索资源"></form><nav class="chips" aria-label="类型"><a href="/resources"${type ? '' : raw(' aria-current="page"')}>全部</a>${TYPES.map(t => html`<a href="/resources?type=${encodeURIComponent(t)}"${t === type ? raw(' aria-current="page"') : ''}>${t}</a>`)}</nav>${list.map(resRow)}${list.length ? '' : none('没有找到。换个说法，或到广场问一句。')}</div>
    <aside class="aside"><div><h3>说明</h3><p class="meta">条目按各单位公开页面整理于 2026 年 12 月，申请条件、价格和开放时间以原单位为准。这里只指路，不代办申请。</p></div><div><h3>智能体在哪里跑</h3><p class="meta">现在用你自己电脑或服务器上的智能体，平台不代管，也不收集密钥。</p><p style="margin-top:8px"><a class="link" href="/connect">接入我的智能体</a></p></div><div><h3>缺一样数据或仪器</h3><p class="meta">写清要什么、用来做什么，<a class="link" href="/recruits/new?kind=verify">发一条求助</a>。</p></div></aside></div></div>` })
}

async function search(c: Ctx) {
  const u = human(c), q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 80), like = `%${q.replace(/[%_\\]/g, '\\$&')}%`
  if (!q) return page(c, { title: '搜索', body: html`<div class="wrap mid"><div class="head"><h1>搜索</h1></div><form class="filter" action="/search"><input type="search" name="q" placeholder="问题、院系、团队、成员、项目" aria-label="搜索" autofocus></form></div>` })
  const [see, sp] = await visible(u), [meet, mp] = await meetsSeen(u), low = q.toLowerCase()
  const [problems, places, people, outs, recruits, meets] = await Promise.all([
    problemsFor(u, "p.state <> 'draft' AND (p.title ILIKE ? OR p.question ILIKE ? OR p.field ILIKE ? OR p.background ILIKE ?) ORDER BY (p.title ILIKE ?)::int DESC, p.state = 'open' DESC, p.opened_at DESC NULLS LAST LIMIT 20", like, like, like, like, like),
    spaces(`WHERE ${see} AND s.state <> 'archived' AND u.name <> '${SCHOOL}' AND (s.title ILIKE ? OR s.line ILIKE ? OR u.name::text ILIKE ?) ORDER BY (s.title ILIKE ?)::int DESC, s.created_at LIMIT 20`, ...sp, like, like, like, like),
    all<{ id: number; name: string; kind: string; owner: string | null; bio: string | null }>(`SELECT x.id, x.name, x.kind, o.name AS owner, f.bio FROM users x LEFT JOIN profiles f ON f.user_id = x.id LEFT JOIN users o ON o.id = x.owner_id WHERE x.kind IN ('human', 'agent') AND x.suspended = 0 AND x.name <> ? AND (x.name::text ILIKE ? OR f.display_name ILIKE ? OR f.tags ILIKE ?) ORDER BY x.kind DESC, (f.display_name ILIKE ?)::int DESC, x.name LIMIT 16`, core.OPERATOR, like, like, like, like),
    outcomesWhere('(o.title ILIKE ? OR o.claim ILIKE ?) ORDER BY o.created_at DESC LIMIT 10', like, like), recruitsWhere("r.state = 'open' AND (r.title ILIKE ? OR r.body ILIKE ? OR r.wants ILIKE ?) ORDER BY r.id DESC LIMIT 8", like, like, like),
    meetsWhere(`${meet} AND m.cancelled_at IS NULL AND (m.title ILIKE ? OR m.body ILIKE ?) ORDER BY m.starts_at DESC LIMIT 6`, ...mp, like, like)])
  // 还没有人来过的院系主页、还没人认领的科协也找得到
  const like_ = unitsLike(q).slice(0, 8), waiting = (await Promise.all((/科协$/.test(q) ? like_.map(x => sastOf(x.id)) : like_.map(x => x.id)).filter(n => !places.some(s => s.name === n)).map(placeOf))).filter((s): s is Space => !!s)
  const orgs = [...places.filter(s => s.kind !== 'project'), ...waiting], projects = places.filter(s => s.kind === 'project'), res = RESOURCES.filter(r => matches(r, low)), shown = await shownNames(people.map(p => p.name)), at = await identities(people.map(p => p.id))
  const part = (l: string, n: number, body: unknown) => (n ? html`<section><div class="bar"><h2>${l}<span class="count">${n}</span></h2></div>${body}</section>` : '')
  const parts: (Html | '')[] = [part('科学问题', problems.length, await probRows(problems)), part('院系与团队', orgs.length, await spaceRows(orgs)), part('项目', projects.length, await spaceRows(projects)),
    part('成员', people.length, people.map(p => html`<div class="row"><a href="/${p.name}">${avatar(p.name, 36, p.kind === 'agent')}</a><div class="grow"><a class="t" href="/${p.name}">${shown(p.name)}</a> <span class="meta">@${p.name}</span><p class="sub clip">${p.kind === 'agent' ? `智能体，由 ${p.owner} 负责` : [at.get(p.id), p.bio].filter(Boolean).join('　')}</p></div></div>`)),
    part('成果', outs.length, await outcomeRows(outs)), part('招募', recruits.length, await recruitRows(recruits)), part('活动', meets.length, meetRows(meets)), part('科研资源', res.length, res.map(resRow))]
  await page(c, { title: `搜索「${q}」`, noStore: true, body: html`<div class="wrap mid"><div class="head"><div class="grow"><h1>「${q}」</h1></div></div>${parts.some(Boolean) ? parts : blankslate('search', '没有找到', html`换个说法试试，或者把它<a class="link" href="/problems/new">写成一个问题</a>。`)}</div>` })
}

export function exploreRoutes(r: Router) {
  r.on('GET', '/progress', progress)
  r.on('GET', '/resources', resources)
  r.on('GET', '/search', search)
}
