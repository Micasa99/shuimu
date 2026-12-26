// 院系与团队：我们是谁，我们在研究什么，怎样参与。院系、科协、课题组用同一套页面；院系没有负责人时，主页一样在。
// 学校不另设一页：整个平台就是它，全校的院系和团队在 /orgs。能代表组织做事的是负责人（职责），不是有本院系邮箱的人。
// 标签分两头：左边是谁都能看的，最右边一个「管理」只有负责人有，等他点头的、交出去的事走到哪、主页设置都在里面。
import * as core from '../core.ts'
import { fail, type User } from '../core.ts'
import { challengeId, invitation } from './edition.ts'
import { callEnds, contestById, isOpen as collecting } from '../contests.ts'
import { all, one } from '../db.ts'
import { SAST, sastOf, SCHOOL } from '../house.ts'
import { cookies, form, redirect, send, type Ctx, type Router } from '../http.ts'
import { hrefOf, KINDS as VERIFY, namesWaiting, picture, problemsFor, sayOf, type Problem } from '../library.ts'
import { cancelMeet, comers, coming, isComing, meetFor, meetsSeen, meetsWhere, rsvp, saveMeet, when, type Meet } from '../meets.ts'
import { outcomeRows, outcomesOf } from '../outcomes.ts'
import { coverOf, dated, faces, linkBox, mark, meter, pageTop, qrcode, steps, unchecked, type Step } from '../parts.ts'
import { affiliationsOf, campusAmong, campusMark, findPerson, identities, isCampus, person, personBy, SCHOOLS, shownNames, unitName, unitOf, UNITS, unitSelect, unitsLike, type Shown } from '../people.ts'
import { recruitsWhere } from '../recruit.ts'
import { ago, avatar, blankslate, flash, html, icon, markdown, raw } from '../render.ts'
import { page, said } from '../shell.ts'
import { inSpace, LABELS, OFFICE, pinIt, tabsOf, viewOf, type Tab, type View } from '../side.ts'
import { ofSpace, stepLine, stories, storyPage } from '../stream.ts'
import { railOf } from '../pins.ts'
import { acceptPass, aloneIn, answerDuty, askDuty, askedBy, certify, countsOf, disown, COVERS, coverSrc, createTeam, DOORS, dresses, dropAsk, dropPass, dutyAsks, FORMS, join, leads, leadsOf, leave, mayCheck, orgOf, passBy, peopleOf, passesWhere, passLive, pictureOf, placeOf, renameDuty, sawPass, SEES, sendPass, sendSeat, setLead, setPicture, spaceByName, spaces, stepDown, uncheckedTeams, updateSpace, visible, type Asked, type Changes, type Lead, type Space, roster, type Pass } from '../spaces.ts'
import { inviteLinkBox, joinBox } from '../team-invite-links.ts'
import { callOf, callTab, LINK, type LinkState } from './call.ts'
import { keep, remind } from './pins.ts'
import { or } from './account.ts'

// ---- 页头和标签 ---------------------------------------------------------------------
const ROOT: [string, string] = ['/orgs', '院系与团队']
// 院系上面是学院（学院自己也是一页的时候），团队上面是院系，项目上面是它的组织
const facultyOf = (s: Space): [string, string][] => { const own = unitOf(s.unit)?.school, top = UNITS.find(x => x.name === own); return top && top.id !== s.unit ? [[`/${top.id}`, top.name]] : [] }
const up = (s: Space): [string, string][] => s.kind === 'project' ? (s.parent ? [ROOT, [`/${s.parent}`, s.parent_title!]] : [['/projects', '个人项目']]) : [ROOT, ...(s.kind === 'unit' ? facultyOf(s) : s.unit ? [[`/${s.unit}`, unitName(s.unit)] as [string, string]] : [])]
// 只列上级。own：这一页的大标题就是它自己，不再重复
export const crumb = (s: Space, acts?: unknown, own = false) => html`<div class="crumb">${[...up(s), ...(own ? [] : [[`/${s.name}`, s.title]])].map(([href, l], i) => html`${i ? html`<span class="c-quiet">/</span>` : ''}<a href="${href}">${l}</a>`)}${acts ? html`<div class="acts">${acts}</div>` : ''}</div>`
// key：这一排是哪样东西的（pins.ts），给了就能在这里把它固定到左边
export const tabRow = (list: Tab[], on: string, key = '', more: unknown = '') => html`<nav class="tabs" aria-label="${'栏目'}">${list.map(([k, href, l, n, end]) => html`<a href="${href}"${end ? raw(' class="tab-end"') : ''}${k === on ? raw(' aria-current="page"') : ''}>${l}${n ? html`<span class="${end ? 'side-count' : 'count'}">${n}</span>` : ''}</a>`)}${more}${key ? pinIt(key) : ''}</nav>`
// 「管理」里的三页
const office = (s: Space, on: string) => html`<nav class="chips office" aria-label="管理">${OFFICE.map(([k, l]) => html`<a href="/${s.name}?tab=${k}"${k === on ? raw(' aria-current="page"') : ''}>${l}</a>`)}</nav>`
// 主页以外的各页。own：正文是其中一项（一个任务、一条路线）时，它自己的标题
export async function inner(v: View, tab: string, body: unknown, acts?: unknown, own = '') {
  const { s } = v, tabs = await tabsOf(v), duty = s.kind === 'project' ? undefined : OFFICE.find(([k]) => k === tab)?.[1], [key, href, label] = tabs.find(t => t[0] === (duty ? 'manage' : tab)) ?? [tab, `/${s.name}`, LABELS[tab] ?? tabs[0][2]], title = duty ?? label
  return html`<div class="wrap${duty ? ' manage' : ''}">${pageTop({ title, acts, quiet: tab === 'manage', back: own && own !== title && tab !== 'files' ? href : '', place: html`${crumb(s, '', true)}<div class="slim-head">${mark(s, 34)}<b><a href="/${s.name}">${s.title}</a></b>${s.kind === 'project' ? whoSees(s, v.lead) : tagsOf(s)}</div>`, tabs: html`${tabRow(tabs, key, inSpace(s).at)}${duty ? office(s, tab) : ''}` })}${body}</div>`
}
// 自己的页头上，范围这枚标签能点开：谁看得到、谁看不到。和 sees()（spaces.ts）是同一条规则
const scope = (s: Space) => (s.sees === 'team' ? `${s.parent_title ?? '所属组织'}可看` : SEES[s.sees])
export const whoSees = (s: Space, lead: boolean) => { const open = { members: 0, team: 1, campus: 2, public: 3 }[s.sees], row = (l: string, at: number) => html`<li${open >= at ? '' : raw(' class="no"')}>${icon(open >= at ? 'check' : 'x', '', 15)}<span>${l}</span><small>${open >= at ? '看得到' : '看不到'}</small></li>`
  return html`${unchecked(s)}<details class="menu seen-by"><summary class="tag" title="谁看得到">${icon(open === 3 ? 'globe' : 'lock', '', 12)}${scope(s)}${icon('chevron-down', '', 11)}</summary><div class="menu-pop left"><h3>谁看得到这个项目</h3><ul class="plain">${row('项目成员，包括校外合作者', 0)}${s.parent_title ? row(`${s.parent_title}的其他人`, 1) : ''}${row('清华校内的其他人，包括校级管理员', 2)}${row('没登录的人和搜索引擎', 3)}</ul><p class="meta">讨论一直只有成员看得到。${open < 3 ? '想给外面看的，一项一项公开。' : ''}${lead ? html` <a class="link" href="/${s.name}?tab=settings">改范围</a>` : ''}</p></div></details>${s.state === 'active' ? '' : html`<span class="tag">${s.state === 'done' ? '已完成' : '已归档'}</span>`}` }
export const tagsOf = (s: Space) => html`${unchecked(s)}${s.kind === 'project' ? html`<span class="tag">${icon(s.sees === 'public' ? 'globe' : 'lock', '', 12)}${scope(s)}</span>${s.state === 'active' ? '' : html`<span class="tag">${s.state === 'done' ? '已完成' : '已归档'}</span>`}` : ''}`

// ---- 几种行 ------------------------------------------------------------------------
export const probRow = (p: Problem, shown: Shown) => html`<article class="prob"><a href="${hrefOf(p)}" tabindex="-1" aria-hidden="true">${picture(p.cover, 84)}</a><div class="grow"><h3><a href="${hrefOf(p)}">${p.title}</a></h3>${p.question ? html`<p class="q clip2">${sayOf(p)}</p>` : ''}
  <p class="metas">${p.state === 'idea' ? html`<span class="tag">拟案</span>` : p.state === 'draft' ? html`<span class="tag">草稿</span>` : p.state === 'closed' ? html`<span class="tag">已关闭</span>` : ''}${p.state === 'open' && !p.asker ? html`<span class="tag" title="从公开发表的工作里整理，尚未经院系或作者确认">平台整理</span>` : ''}${p.sees === 'campus' && p.state !== 'idea' && p.state !== 'draft' ? html`<span class="tag">${icon('lock', '', 12)}清华校内</span>` : ''}${p.org_title && p.org_ok_at ? html`<span>${p.org_title}</span>` : p.unit ? html`<span>${unitName(p.unit)}</span>` : ''}${p.asker ? html`<span>${shown(p.asker)}</span>` : ''}${p.kind ? html`<span>${p.kind}</span>` : ''}${p.projects ? html`<span>${p.projects} 个项目在做</span>` : ''}${p.outcomes ? html`<span>${p.outcomes} 项成果</span>` : ''}</p></div>${p.last && p.state === 'open' ? html`<span class="end">${ago(p.last)}</span>` : ''}</article>`
export const probRows = async (list: Problem[]) => { const shown = await shownNames(list.map(p => p.asker)); return list.map(p => probRow(p, shown)) }
export async function spaceRows(list: Space[], here = '', end?: (s: Space, head?: string) => unknown) { // here：在谁的主页里，行里就不再写它的名字；end：行末放什么，不给就是最近一次动静
  const [n, heads] = await Promise.all([countsOf(list.filter(s => s.org_id).map(s => s.org_id)), all<{ org_id: number; login: string }>(`SELECT DISTINCT ON (m.org_id) m.org_id, u.name AS login FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.role = 'admin' AND m.state = 'active' AND u.name <> ? AND m.org_id = ANY(string_to_array(?, ',')::bigint[]) ORDER BY m.org_id, m.at`, core.OPERATOR, list.map(s => s.org_id).filter(Boolean).join(',') || '0')])
  const shown = await shownNames(heads.map(h => h.login)), headOf = new Map(heads.map(h => [h.org_id, h.login]))
  return list.map(s => { const k = n.get(s.org_id), h = headOf.get(s.org_id)
    return html`<div class="row"><a href="/${s.name}" tabindex="-1" aria-hidden="true">${mark(s, 42)}</a><div class="grow"><a class="t" href="/${s.name}">${s.title}</a> ${tagsOf(s)}${s.line ? html`<p class="sub clip">${s.line}</p>` : ''}
      <p class="metas">${s.kind === 'project' ? s.parent === here && here ? '' : html`<span>${s.parent_title ?? '个人项目'}</span>` : html`<span>${s.form}</span>`}${s.kind === 'team' && s.unit && s.unit !== here ? html`<span>${unitName(s.unit)}</span>` : ''}${h ? html`<span>${shown(h)}</span>` : html`<span>还没有负责人</span>`}${k ? html`<span>${k.people} 人</span>` : ''}${k?.projects ? html`<span>${k.projects} 个项目</span>` : ''}</p></div>${end ? html`<span class="end">${end(s, h)}</span>` : k?.last ? html`<span class="end">${ago(k.last)}</span>` : ''}</div>` })
}
const meetRow = (m: Meet) => html`<div class="row"><div class="date" aria-hidden="true"><b>${when(m).split(' ')[2]}</b><small>${when(m).split(' ')[0]} 月</small></div><div class="grow"><a class="t" href="/meets/${m.id}">${m.title}</a>${m.cancelled_at ? html` <span class="tag bad">已取消</span>` : ''}${m.sees === 'members' ? html` <span class="tag">仅成员</span>` : m.sees === 'campus' ? html` <span class="tag">清华校内</span>` : ''}<p class="metas"><span>${when(m)}</span>${m.place ? html`<span>${m.place}</span>` : ''}<span>${m.space_title}</span>${m.coming ? html`<span>${m.coming} 人参加</span>` : ''}</p></div></div>`
export const meetRows = (list: Meet[]) => list.map(meetRow)
const leadRow = (l: Lead, shown: Shown) => html`<div class="lead-row"><a href="/${l.login}">${avatar(l.login, 34)}</a><div><a class="t" href="/${l.login}">${shown(l.login)}</a>${l.duty || l.by ? html`<small>${[l.duty, l.by && `由${shown(l.by)}确认`].filter(Boolean).join(' · ')}</small>` : ''}</div></div>`
const none = (text: unknown) => html`<p class="empty slim">${text}</p>`

// ---- 页头 --------------------------------------------------------------------------
// 单次预览不改偏好。演示站在对比页选定后，本机采用所选封面。
const lookOf = (c: Ctx) => { const v = c.url.searchParams.get('v') ?? cookies(c.req).sm_org; return v === 'a' || v === 'b' ? v : 'c' }
const pickFile = (s: Space, what: 'cover' | 'mark', body: unknown, cls = '') => html`<label${cls ? html` class="${cls}"` : ''}>${body}<input class="sr" type="file" accept="image/png,image/jpeg,image/webp" data-crop="${what}" data-to="/${s.name}/picture"></label>`
function top(v: View, tabs: unknown, o: { facts?: unknown; acts?: unknown } = {}) {
  const { s, edit } = v, above = up(s).slice(1)
  return html`<header class="org-top"><img class="org-cover" src="${coverOf(s)}" alt="">
    ${edit ? html`<details class="menu org-change"><summary class="btn sm">${icon('camera', '', 15)}<span>换封面</span></summary><div class="menu-pop"><div class="menu-group">${pickFile(s, 'cover', html`${icon('upload')}<span>上传一张</span>`)}<a href="/${s.name}?tab=settings#cover">${icon('image')}<span>挑一张校园照片</span></a>${s.cover ? html`<form method="post" action="/${s.name}/picture"><input type="hidden" name="what" value="cover"><button>${icon('rotate-ccw')}<span>恢复默认</span></button></form>` : ''}</div></div></details>` : ''}
    <div class="org-id"><div class="org-mark">${mark(s, 112)}${edit ? pickFile(s, 'mark', html`${icon('camera', '', 16)}<span class="sr">换头像</span>`, 'org-snap') : ''}</div>
      <div class="org-name">${above.length ? html`<p class="org-up">${above.map(([href, l]) => html`<a href="${href}">${l}</a>`)}</p>` : ''}<h1>${s.title}</h1><p class="say">${s.line}</p>${o.facts ? html`<p class="facts-line">${o.facts}</p>` : ''}</div>
      ${o.acts ? html`<div class="acts">${o.acts}</div>` : ''}</div>
    <div class="org-tabs">${tabs}</div></header>`
}

// ---- 主页 --------------------------------------------------------------------------
// 谁在一个问题上做事：人和智能体，最近的在前
async function crowdsOn(list: Problem[]) {
  const rows = await all<{ repo_id: number; login: string; agent: boolean }>(`SELECT e.repo_id, u.name AS login, u.kind = 'agent' AS agent FROM events e JOIN users u ON u.id = e.actor_id
    WHERE e.repo_id = ANY(string_to_array(?, ',')::bigint[]) AND u.kind IN ('human', 'agent') AND u.name <> ? GROUP BY 1, 2, 3 ORDER BY MAX(e.created_at) DESC`, list.map(p => p.repo_id ?? 0).join(',') || '0', core.OPERATOR)
  return (p: Problem) => rows.filter(r => r.repo_id === p.repo_id)
}
type Crowd = { login: string; agent: boolean }[]
const crowdOn = (l: Crowd, size = 24) => l.length ? html`<span class="avs">${l.slice(0, 5).map(x => html`<a href="/${x.login}">${avatar(x.login, size, x.agent)}</a>`)}</span>` : ''
const probTags = (p: Problem) => html`${p.state === 'idea' ? html`<span class="tag">拟案</span>` : p.state === 'closed' ? html`<span class="tag">已关闭</span>` : ''}${p.sees === 'campus' && p.state !== 'idea' ? html`<span class="tag">${icon('lock', '', 12)}清华校内</span>` : ''}`
const probFacts = (p: Problem, crowd: Crowd) => html`<p class="metas">${crowdOn(crowd)}${probTags(p)}${p.kind ? html`<span>${p.kind}</span>` : ''}${p.outcomes ? html`<span>${p.outcomes} 项成果</span>` : ''}${p.last && p.state === 'open' ? html`<span class="c-quiet">${ago(p.last)}</span>` : ''}</p>`
// 最前面的一道：图大，题目大
const probFirst = (p: Problem, crowd: Crowd) => html`<article class="first">${p.cover ? html`<a class="first-pic" href="${hrefOf(p)}" tabindex="-1" aria-hidden="true"><img src="${p.cover}" alt=""></a>` : ''}<div><h3><a href="${hrefOf(p)}">${p.title}</a></h3>${p.question ? html`<p class="q">${sayOf(p)}</p>` : ''}${probFacts(p, crowd)}</div></article>`
const probLine = (p: Problem, crowd: Crowd) => html`<article class="prob"><a href="${hrefOf(p)}" tabindex="-1" aria-hidden="true">${picture(p.cover, 76)}</a><div class="grow"><h3><a href="${hrefOf(p)}">${p.title}</a></h3>${p.question ? html`<p class="q clip2">${sayOf(p)}</p>` : ''}${probFacts(p, crowd)}</div></article>`

async function overview(c: Ctx, v: View) {
  const { u, s, lead } = v, unit = s.kind === 'unit' ? s.unit : ''
  const [seen, p] = await visible(u), where = unit ? 'p.unit = ?' : 'p.org_id = ?', key = unit || s.org_id
  const [problems, projects, teams, heads, { people, total }, news, next, recruits, outcomes] = await Promise.all([
    problemsFor(u, `${where} AND p.state IN ('open', 'idea') ORDER BY p.id = ? DESC, p.state = 'open' DESC, COALESCE(p.opened_at, 0) DESC, p.id LIMIT 5`, key, s.pin),
    spaces(`WHERE s.kind = 'project' AND s.state = 'active' AND ${seen} AND ${unit ? 's.unit = ?' : 's.parent_id = ?'} ORDER BY s.created_at DESC LIMIT 5`, ...p, key),
    unit ? spaces(`WHERE s.kind = 'team' AND s.unit = ? ORDER BY s.form = '${SAST}' DESC, s.certified_at IS NOT NULL DESC, s.created_at DESC LIMIT 6`, unit) : [],
    leadsOf(s), roster(u, s), s.org_id ? ofSpace(u, s.org_id, unit, 16) : [], coming(u, unit ? '(m.org_id = ? OR s.unit = ?)' : 'm.org_id = ?', unit ? [s.org_id, unit] : [s.org_id], 3),
    recruitsWhere(`r.state = 'open' AND ${unit ? 'r.org_id IN (SELECT org_id FROM spaces WHERE unit = ?)' : '(r.org_id = ? OR r.org_id IN (SELECT org_id FROM spaces WHERE parent_id = ?))'} ORDER BY r.id DESC LIMIT 3`, ...(unit ? [unit] : [s.org_id, s.org_id])),
    s.org_id ? outcomesOf(s, 3) : []])
  const [[ask], own] = await Promise.all([u ? askedBy(u, s.name) : [], u ? affiliationsOf(u.id) : []]), empty = !unit && !heads.length
  const [on, shown] = await Promise.all([crowdsOn(problems), shownNames([...heads.flatMap(h => [h.login, h.by]), ...people.map(m => m.login), ...news.map(x => x.who), ...ask?.by ?? [], ...(await core.admins()).map(a => a.name)])])
  // 该来负责的人，进门先问这一句；递过申请的，这里写着在等谁
  const kept = empty && !!u && (await railOf(u)).rail.some(p => p.key === inSpace(s).at)
  // 还没人认领的，骨干来认领，别的同学等有人来，两件放在一起；没登录的先登录，回来接着办
  const wait = !empty ? '' : html`<div class="or"><span>只是想加入？</span>${!u ? html`<a class="btn sm" href="/login?next=${encodeURIComponent(`/${s.name}?remind=1`)}">${icon('bell', '', 14)}登录，有人认领时告诉我</a>` : kept ? html`<span class="kept">${icon('check', '', 15)}已固定在左边，有人认领时会提醒你</span>` : html`<form method="post" action="/pins"><input type="hidden" name="item" value="${inSpace(s).at}"><button class="btn sm" name="on" value="1">${icon('bell', '', 14)}有人认领时告诉我</button></form>`}</div>`
  const duty = ask ? askedLine(ask, shown) : !lead && (empty || own.some(x => x.unit === unit && x.role === '教务与行政')) ? await dutyAsk(s, heads, shown).then(a => html`<section class="duty-now" id="duty"><h2>${a.title}</h2><p>${empty ? '这里还没人认领。' : ''}${a.text}</p>${u ? a.form : html`<a class="btn primary" href="/login?next=/${s.name}">登录，来认领</a>`}${wait}</section>`) : ''
  const sast = unit && !teams.some(t => t.form === SAST) ? await placeOf(sastOf(unit)) : undefined, every = (tab: string) => html`<a class="more" href="/${s.name}?tab=${tab}">全部</a>`, open = problems.filter(x => x.state !== 'idea'), first = problems.find(x => x.id === s.pin) ?? open.find(x => x.cover) ?? open[0] ?? problems.find(x => x.cover) ?? problems[0]
  const rest = problems.filter(x => x !== first), ideas = open.length ? rest.filter(x => x.state === 'idea') : [], inside = !lead && v.member && !unit && u ? await insideTeam(v, heads, shown, !first, projects.length > 0) : ''
  // 这个组织名下的项目请了我、我还没接受的，进门就看得到
  const invited = u && s.org_id && !unit ? await spaces("WHERE s.kind = 'project' AND s.parent_id = ? AND s.org_id IN (SELECT org_id FROM org_members WHERE user_id = ? AND state = 'invited') ORDER BY s.created_at DESC LIMIT 5", s.org_id, u.id) : []
  const facts = html`${faces(people.map(m => m.login), shown)}${total ? html`<a href="/${s.name}?tab=people"><b>${total}</b> 人</a>` : ''}${unit ? '' : html`<span>${s.form}</span>`}${empty ? '' : unchecked(s)}${s.link ? html`<a class="act" href="${s.link}" rel="noopener">${icon('globe', '', 14)}官网</a>` : ''}`
  const contest = s.unit && (unit || s.form === SAST) ? await contestById(challengeId) : null
  return html`<div class="org look-${lookOf(c)}">${top(v, tabRow(await tabsOf(v), '', inSpace(s).at), { facts, acts: actions(c, v, heads.length, !!ask) })}
    <div class="split"><div class="org-main">${duty}${invited.map(x => inviteRow(x))}${inside}
      ${first ? html`<section><div class="bar"><h2>科学问题</h2>${every('problems')}</div>${first.state === 'idea' ? html`<h3 class="sub-head">平台从公开发表的工作里整理的，还没有人提出</h3>` : ''}${probFirst(first, on(first))}${rest.filter(x => !ideas.includes(x)).map(x => probLine(x, on(x)))}${ideas.length ? html`<h3 class="sub-head">平台从公开发表的工作里整理的，还没有人提出</h3>${ideas.map(x => probLine(x, on(x)))}` : ''}</section>`
        : inside || s.about || projects.length || outcomes.length || empty ? '' : lead && !unit ? await guideOf(v, heads.length) : html`<section>${blankslate('planet', '还没有问题', unit || v.member ? html`<a class="btn primary" href="/problems/new?org=${s.name}">提出第一个</a>` : '有了进展会出现在这里。')}</section>`}
      ${!first && next.length ? html`<section><div class="bar"><h2>接下来的活动</h2></div>${meetRows(next)}</section>` : ''}
      ${projects.length ? html`<section><div class="bar"><h2>项目</h2>${every('projects')}</div>${await spaceRows(projects, s.name)}</section>` : ''}
      ${unit ? html`<section><div class="bar"><h2>团队</h2><a class="more" href="/orgs/new?unit=${unit}">${icon('plus', '', 15)}建一个团队</a></div>${await spaceRows([...(sast ? [sast] : []), ...teams], s.name)}</section>` : ''}
      ${outcomes.length ? html`<section><div class="bar"><h2>公开的成果</h2></div>${await outcomeRows(outcomes)}</section>` : ''}
      ${s.about ? html`<section><div class="bar"><h2>关于</h2></div><div class="markdown-body">${markdown(s.about)}</div></section>` : ''}</div>
    <aside class="aside">
      ${contest && collecting(contest,'call') ? html`<div class="unit-challenge"><h3>科学智能开放挑战赛</h3><a class="t" href="${invitation(s.unit)}">本院系征题邀请 →</a><a class="more" href="${invitation(s.unit,true)}">看题卡，下载海报 ↗</a></div>` : ''}
      ${first && next.length ? html`<div><h3>接下来</h3>${next.map(m => dated(m.starts_at, `/meets/${m.id}`, m.title, [when(m).split(' ').slice(4).join(' '), m.place].filter(Boolean).join(' · ')))}</div>` : ''}
      ${news.length ? html`<div><h3>最近</h3>${stories(news).slice(0, 4).map(x => html`<p class="late"><a href="${x.href}">${x.title}</a><time>${ago(x.steps[0].at)}</time><small>${stepLine(x.steps[0], x, shown)}</small></p>`)}</div>` : ''}
      <div><h3>负责人</h3>${heads.map(h => leadRow({ ...h, duty: h.duty === '负责人' ? '' : h.duty }, shown))}${heads.length ? '' : html`<p class="meta">还没有</p>`}${lead || duty ? '' : dutyForm(v, heads.length)}</div>
      ${recruits.length ? html`<div><h3>正在找人</h3><div class="lines">${recruits.map(r => html`<div><a class="t" href="/recruits/${r.id}">${r.title}</a></div>`)}</div></div>` : ''}
      ${s.contact ? html`<div><h3>联系</h3><p class="meta">${s.contact}</p></div>` : ''}</aside></div></div>`
}
// 请我加入哪里，当场就能答复。首页、收件箱和那个组织的主页上是同一行
export const inviteRow = (s: Space) => html`<div class="row todo">${mark(s, 34)}<div class="grow"><p>邀请你加入 <a class="t" href="/${s.name}">${s.title}</a></p><p class="meta">${s.parent_title ?? (s.kind === 'project' ? '科研项目' : s.form)}</p></div><div class="acts"><form class="acts" method="post" action="/spaces/${s.name}/join"><button class="btn sm primary" name="answer" value="yes">接受</button><button class="btn sm" name="answer" value="no">谢绝</button></form></div></div>`
// 刚进来的成员第一眼看到的：从哪里说话，看什么，不知道先做什么去问谁。过了一周、主页上又有内容了，就不再占地方
async function insideTeam(v: View, heads: Lead[], shown: Shown, bare: boolean, sees: boolean) {
  const { u, s } = v, at = (await one<{ at: number }>('SELECT at FROM org_members WHERE org_id = ? AND user_id = ?', s.org_id, u!.id))?.at ?? 0
  if (!bare && Number(at) < Date.now() - 7 * 864e5) return ''
  const go = (href: string, i: string, b: string, small: string) => html`<a href="${href}">${icon(i, '', 19)}<span><b>${b}</b><small>${small}</small></span></a>`
  return html`<section class="inside"><h2>你已经在${s.title}里了</h2><div class="paths">${go(`/spaces/${s.name}/chat`, 'messages-square', '进讨论，打个招呼', '只有成员看得到')}${sees ? go(`/${s.name}?tab=projects`, 'flask-conical', '看看正在做的项目', '没列出来的只给项目成员看，要另外请你进去') : ''}${go(`/spaces/${s.name}/files`, 'folder', '翻翻资料', '文件和笔记都在这里')}${heads[0] ? go(`/messages/${heads[0].login}`, 'mail', `问问${shown(heads[0].login)}先做什么`, heads[0].duty && heads[0].duty !== '负责人' ? heads[0].duty : '负责人') : ''}</div></section>`
}
// 名字旁边能做的事，一件主要的：校级管理员在没有负责人的院系是请人，系管理员是转发征集，团队负责人是开项目，成员是提问题或进讨论，别人是加入
function actions(c: Ctx, v: View, heads: number, asked: boolean) {
  const { u, s, lead, member } = v, unit = s.kind === 'unit', main = (href: string, i: string, l: string) => html`<a class="btn sm primary" href="${href}">${i ? icon(i, '', 15) : ''}${l}</a>`
  const more = html`<details class="menu"><summary class="btn sm" aria-label="更多">${icon('share', '', 15)}</summary><div class="menu-pop"><div class="menu-group"><button type="button" data-copy="${c.origin}/${s.name}">${icon('link')}<span>复制链接</span></button><a href="/${s.name}/poster" target="_blank">${icon('qr-code')}<span>带二维码的海报</span></a></div></div></details>`
  return html`${more}${v.edit ? html`<a class="btn sm" href="/${s.name}?tab=settings">${icon('pencil', '', 14)}编辑主页</a>` : ''}${
    lead ? unit ? main(`/${s.name}?tab=call`, 'megaphone', '转发征集') : main(`/projects/new?space=${s.name}`, 'plus', '新项目')
    : unit && !member && core.isAdmin(u) ? heads ? html`<a class="btn sm" href="/admin/units#${s.name}">${icon('landmark', '', 15)}全校管理</a>` : main(`/admin/units#${s.name}`, 'person-add', '请人负责')
    : member ? unit ? main(`/problems/new?org=${s.name}`, 'plus', '提出问题') : main(`/spaces/${s.name}/chat`, '', '进入讨论')
    : (!heads && !unit) || asked ? '' : !u ? main(`/login?next=/${s.name}`, '', '加入')
    : s.door === 'invite' ? '' : way(s)}`
}
// 在等谁：只写名字，不认识的人不知道 TA 是谁
export const waitFor = (x: Asked, shown: Shown) => `等${x.school ? '校级管理员' : ''}${x.by.map(shown).join('、') || (x.school ? '' : '负责人')}答复`
// 我递过的申请还没有答复：写清递了什么、在等谁，能撤回。提交以后就换成它，不再问第二遍
export const askedLine = (x: Asked, shown: Shown) => html`<div class="asked">${icon('clock', '', 17)}<div class="grow"><b>${x.duty ? html`已申请负责（${x.duty}）` : '已申请加入'}</b><small>${waitFor(x, shown)}，${ago(x.at)}递交。答复会发到你的邮箱，首页和收件箱里也有。</small></div><form method="post" action="/${x.name}/asked"><button class="act">撤回</button></form></div>`
// 我负责这里：院系要等答复，还没人来的科协当场认领。该来认领的人（写了教务身份、来到没人的科协）看到的是摊开的一块，别人看到右边的一行
const dutyFields = (s: Space, by: unknown) => html`<form class="stack tight" method="post" action="/${s.name}/duty"><label class="f">你的职责<input name="duty" placeholder="${s.kind === 'unit' ? '例如：教务、科研秘书' : '例如：主席、学术部长'}" maxlength="20" required></label>
  ${s.org_id || s.kind === 'unit' ? html`<label class="f">怎样核实<input name="note" maxlength="200" placeholder="办公室电话，或系里能确认你的人"></label>` : ''}<div class="form-end"><button class="btn primary">${s.org_id || s.kind === 'unit' ? '申请负责' : '认领，马上能用'}</button><span class="meta">${by}</span></div></form>`
// 校级管理员只能由现任的开链接请进来，写给学校部处来的人
export async function adminBy() { const by = (await core.admins()).map(a => a.name), shown = await shownNames(by); return `参与全校管理要有邀请链接，请${by.map(shown).join('、') || '校级管理员'}开给你。` }
export async function dutyAsk(s: Space, heads: Lead[], shown: Shown) {
  const by = heads.length ? heads.map(h => shown(h.login)).join('、') : (await core.admins()).map(a => shown(a.name)).join('、')
  return { title: s.kind !== 'unit' ? `你是${s.title}的主席或骨干吗？` : heads.length ? `和${shown(heads[0].login)}一起负责${s.title}？` : `由你负责${s.title}吗？`,
    text: s.kind === 'unit' ? '负责人照看本院系的主页：转发征集，看老师写到哪一步，确认谁能用本院系的名义。不用审题，也不用懂代码。' : '认领以后就能发活动、收报名、带同学开项目。换届时交给下一任，资料都留下。',
    form: dutyFields(s, s.kind === 'unit' ? `由${by || '校级管理员'}答复` : s.org_id ? '由本院系的负责人答复' : '名称旁先标「名称待核对」，不影响使用') }
}
function dutyForm(v: View, heads: number) {
  const { u, s } = v
  if (s.kind === 'team') return ''
  return html`<details class="duty"><summary class="act">${icon('hand', '', 14)}我负责本院系的教务或科研工作</summary>${u ? dutyFields(s, heads ? '由现任负责人答复' : '由校级管理员答复') : html`<p class="meta" style="margin-top:8px">先<a class="link" href="/login?next=/${s.name}">用清华邮箱登录</a>。</p>`}</details>`
}
// 还不在里面的人，现在能做的那一件事。组织的主页和「你的组织」里是同一个；stay：做完留在原来那一页
export const way = (s: Space, stay = false) => { const kept = stay ? html`<input type="hidden" name="stay" value="1">` : '', to = `/${s.name}/join`, pic = stay ? '' : icon('person-add', '', 15), cls = `btn sm${stay ? '' : ' primary'}`
  return !s.org_id && s.kind === 'team' ? html`<a class="btn sm" href="/${s.name}">我来认领</a>` : s.door === 'invite' ? html`<span>凭邀请加入</span>`
    : s.door === 'campus' ? html`<form method="post" action="${to}">${kept}<button class="${cls}">${pic}加入</button></form>`
    // 要别人点头的，先让人写一句自己是谁：对方不认识你，光看名字不好答复
    : html`<details class="menu"><summary class="${cls}">${pic}申请加入</summary><form class="menu-pop menu-ask" method="post" action="${to}">${kept}<label class="f">介绍自己<textarea name="note" rows="3" maxlength="300" placeholder="哪个院系几年级，想参加什么。不写也能递交"></textarea></label><button class="btn sm primary">递交申请</button></form></details>` }
// 和我有关的：我的院系、它的科协、系里的团队，每一行后面是我在那里的样子，或者现在能做的事
export async function nearby(u: User) {
  const placed = await affiliationsOf(u.id), units = (await Promise.all(placed.filter(x => x.unit).map(x => placeOf(x.unit)))).filter((s): s is Space => !!s)
  const teams = units.length ? await spaces(`WHERE s.kind = 'team' AND s.unit = ANY(string_to_array(?, ',')) ORDER BY s.form = '${SAST}' DESC, s.certified_at IS NOT NULL DESC, s.created_at DESC LIMIT 12`, units.map(s => s.unit).join()) : []
  // 没人认领的科协只请学生认领
  const empty = !/^$|生$/.test(placed[0]?.role ?? '') ? [] : (await Promise.all(units.filter(s => !teams.some(t => t.unit === s.unit && t.form === SAST)).map(s => placeOf(sastOf(s.unit))))).filter((s): s is Space => !!s)
  const [mine, asked] = await Promise.all([all<{ name: string; role: string }>("SELECT o.name, m.role FROM org_members m JOIN users o ON o.id = m.org_id WHERE m.user_id = ? AND m.state = 'active'", u.id), askedBy(u)]), role = new Map(mine.map(m => [m.name, m.role])), wait = new Set(asked.map(a => a.name))
  return { units, placed: placed.length > 0, asked, rows: await spaceRows([...units, ...empty, ...teams], '', s => (role.get(s.name) === 'admin' ? '你负责' : wait.has(s.name) ? '等答复' : role.has(s.name) ? '已加入' : way(s, true))) }
}
// 等负责人处理的：申请负责、申请加入、要确认署名的问题、要核对名称的团队。几件由 pendingOf（spaces.ts）数，两处的条件是同一份
export async function waitingHere(v: View) {
  const { u, s } = v, [asks, joins, names, teams] = await Promise.all([dutyAsks('a.name = ?', s.name), s.kind === 'unit' ? [] : core.pendingIn(await orgOf(s), 'asked'), namesWaiting(u!), s.kind === 'unit' ? spaces(`WHERE ${uncheckedTeams('s')} AND s.unit = ? ORDER BY s.created_at`, s.unit) : []])
  const shown = await shownNames([...asks.map(a => a.login), ...joins.map(j => j.login), ...names.map(n => n.asker)])
  return [
    ...asks.map(a => html`<div>${avatar(a.login, 26)}<span class="grow"><b>${shown(a.login)}</b> 申请一起负责<small>${a.duty}${a.note ? `：${a.note}` : ''}</small></span><form class="acts mini" method="post" action="/${s.name}/duty/${a.user_id}"><button class="btn sm primary" name="yes" value="1">同意</button><button class="btn sm" name="yes" value="0">不同意</button></form></div>`),
    ...joins.map(j => html`<div>${avatar(j.login, 26)}<span class="grow"><b>${shown(j.login)}</b> 申请加入<small>${j.note || '没有留言'}</small></span><form class="acts mini" method="post" action="/${s.name}/members"><input type="hidden" name="login" value="${j.login}"><button class="btn sm primary" name="act" value="accept">同意</button><button class="btn sm" name="act" value="refuse">不同意</button></form></div>`),
    ...names.filter(n => n.org_id === s.org_id).map(n => html`<div>${icon('file-text')}<span class="grow"><a class="t" href="${hrefOf(n)}">${n.title}</a><small>${shown(n.asker)}想以「${s.title}」的名义提出</small></span><form class="acts mini" method="post" action="/problems/${n.id}/name"><button class="btn sm primary" name="yes" value="1">同意署名</button><button class="btn sm" name="yes" value="0">不同意</button></form></div>`),
    ...(await checks(teams, true)).map(x => html`<div>${mark(x.s, 26)}<span class="grow">${x.what}<small>${x.why}</small></span>${x.acts}</div>`)]
}
// 等核对的团队：先说是谁来认领、谁建的。认识这个人，才好点头
export async function checks(list: Space[], mini = false) {
  const heads = await Promise.all(list.map(async s => (await leadsOf(s))[0])), shown = await shownNames(heads.map(h => h?.login))
  return list.map((s, i) => { const h = heads[i], sast = s.form === SAST, who = shown(h?.login), at = unitOf(s.unit)?.short
    return { s, what: html`<b>${who}</b>${h?.duty && h.duty !== '负责人' ? `（${h.duty}）` : ''}${sast ? '认领了' : '建了'} <a class="t" href="/${s.name}">${s.title}</a>`, why: sast ? '认识 TA，或者向学生组问过，再确认' : `用了「${s.form}」这样的正式名称${at ? `，是不是${at}的` : ''}`,
      acts: html`<form class="acts${mini ? ' mini' : ''}" method="post" action="/${s.name}/certify"><button class="btn sm primary">${sast ? `是${who}负责` : at ? `是${at}的` : '名称没问题'}</button>${sast || at ? html`<button class="btn sm" name="no" value="1" data-confirm="${sast ? `${who}会退回普通成员，这个位置空出来，等对的人认领。确定？` : `「${s.title}」不再挂在${at}名下，他们自己照常用。确定？`}">不是</button>` : ''}</form>` } })
}
// 负责人刚来时该做的几件事，按真实记录打勾；都做完就不再出现。团队的负责人在首页也从这几步开始
export async function guideSteps(s: Space, heads: number): Promise<Step[]> {
  const href = `/${s.name}`
  const n = (await one<Record<'people' | 'meets' | 'links' | 'recruits' | 'problems' | 'projects' | 'agents', number>>(`SELECT (SELECT COUNT(*) FROM org_members WHERE org_id = ? AND state = 'active') AS people, (SELECT COUNT(*) FROM meets WHERE org_id = ?) AS meets, (SELECT COUNT(*) FROM call_links WHERE org_id = ? AND (name <> '' OR opened_at IS NOT NULL)) AS links,
    (SELECT COUNT(*) FROM recruits WHERE org_id = ? OR org_id IN (SELECT org_id FROM spaces WHERE parent_id = ?)) AS recruits, (SELECT COUNT(*) FROM problems WHERE (org_id = ? OR unit = ?) AND state <> 'idea') AS problems, (SELECT COUNT(*) FROM spaces WHERE parent_id = ?) AS projects,
    (SELECT COUNT(*) FROM users a JOIN org_members m ON m.user_id = a.owner_id WHERE m.org_id = ? AND m.state = 'active' AND a.kind = 'agent') AS agents`, s.org_id, s.org_id, s.org_id, s.org_id, s.org_id, s.org_id, s.kind === 'unit' ? s.unit : ' ', s.org_id, s.org_id))!
  const link = (to: string, l: string) => html`<a class="btn primary" href="${to}">${l}</a>`
  const invite: Step = { done: heads > 1, title: '再请一个人一起负责', text: '事情不压在一个人身上，换岗也不断。对方点开链接就能接手，权限和你一样。', act: link(`${href}?tab=people#lead`, '发邀请') }
  return s.kind === 'unit' ? [
    { done: !!s.line || !!s.contact, title: '看一眼本院系的主页', text: '介绍、官网和联系方式都能改。别人第一次点进来，看到的就是这一页。', act: link(`${href}?tab=settings`, '去修改') }, invite,
    { done: Number(n.links) > 0, title: '把征集通知转给老师', text: '通知和链接已经写好，复制到老师群就行。老师写题不用装任何东西。', act: link(`${href}?tab=call`, '看通知') },
    { done: Number(n.problems) > 0, title: '本院系有了第一个问题', text: '老师写好以后会出现在这一页，谁提的、走到哪一步都看得到。' }]
    : s.form === SAST ? [
      { done: Number(n.people) > 2, title: '骨干先进来', text: '把链接发到骨干群。校内邮箱登录后就在名单里。', act: link(`${href}?tab=people`, '拿链接') }, invite,
      { done: Number(n.meets) > 0, title: '发布第一场活动', text: '宣讲、新人营、组队会都行。能报名，能打印带二维码的海报。', act: link(`/meets/new?space=${s.name}`, '发布活动') },
      { done: Number(n.projects) > 0 || Number(n.recruits) > 0, title: '带同学开始一个问题', text: '挑一道题开项目，资料和任务都带过去，来的人马上有事可做。也可以发一条招募找队友。', act: link(`/projects/new?space=${s.name}`, '开一个项目') }]
      : [{ done: Number(n.people) > 1, title: '组里的人先进来', text: '把链接发到组群。校外合作者不用进组，邀请进单个项目就行。', act: link(`${href}?tab=people`, '拿链接') },
        { done: Number(n.projects) > 0, title: '把手上的课题建成项目', text: '默认只有项目成员看得到。讨论、任务、资料和成果都留在里面。', act: link(`/projects/new?space=${s.name}`, '新项目') },
        { done: Number(n.agents) > 0, title: '接入智能体', text: '让它读任务、查资料、跑分析，进展回到同一个项目里。', act: link('/connect', '接入') },
        { done: Number(n.meets) > 0, title: '排一次组会', text: '时间、地点和材料放在一起，只有组里看得到。', act: link(`/meets/new?space=${s.name}&sees=members`, '安排组会') }]
}
const guideOf = async (v: View, heads: number) => { const list = await guideSteps(v.s, heads); return list.every(x => x.done) ? '' : steps('用起来', list) }

// ---- 管理 --------------------------------------------------------------------------
// 先是等我点头的，再是交出去的事走到哪一步，最后是身边的人和设置。校级管理员的那一份在 pages/admin.ts，次序一样
async function manageTab(c: Ctx, v: View) {
  const { u, s } = v, unit = s.kind === 'unit', [waiting, call, heads, news, next, teams] = await Promise.all([waitingHere(v), callOf(c, u!, s), leadsOf(s), unit ? [] : ofSpace(u, s.org_id, '', 40), unit ? [] : coming(u, 'm.org_id = ?', [s.org_id], 4), unit ? spaces(`WHERE s.kind = 'team' AND s.unit = ? ORDER BY s.form = '${SAST}' DESC, s.created_at DESC LIMIT 30`, s.unit) : []])
  const [shown, guide, sast] = await Promise.all([shownNames(heads.flatMap(h => [h.login, h.by])), guideOf(v, heads.length), unit && !teams.some(t => t.form === SAST) ? placeOf(sastOf(s.unit)) : undefined]), { links, x } = call, kinds = Object.keys(LINK) as LinkState[], work = stories(news).slice(0, 8), late = links.named.filter(l => l.state !== 'got').length
  return html`<div class="split"><div>${guide ? html`<p class="what-for">${unit ? '你负责三件事：转发征集通知，确认谁能用本院系的名义，看老师写到哪一步。不用审题。' : s.form === SAST ? '你负责三件事：发活动、收报名，带同学开项目，换届时交给下一任。' : '你负责三件事：把人请进来，把课题建成项目，挑出能公开的成果。'}</p>` : ''}
    ${waiting.length ? html`<section class="wide-lines"><div class="bar"><h2>等你处理<span class="count">${waiting.length}</span></h2></div><div class="lines">${waiting}</div></section>` : ''}${unit || work.length ? '' : guide}
    ${work.length ? html`<section><div class="bar"><h2>最近走到哪</h2></div>${await storyPage(work, { big: false, mid: 0 })}</section>` : ''}${next.length ? html`<section><div class="bar"><h2>接下来的活动</h2><a class="more" href="/meets/new?space=${s.name}">${icon('plus', '', 15)}发布活动</a></div>${meetRows(next)}</section>` : ''}
    ${unit || links.total ? html`<section class="manage-top"><h2>${x ? callEnds(call.left) : '征集科学问题'}</h2>${links.count('got') ? html`<p class="big-line"><a href="/${s.name}?tab=call#sent">收到 <b>${links.count('got')}</b> 个问题</a></p>` : ''}${links.named.length ? meter(kinds.map(k => [LINK[k], links.count(k), `/${s.name}?tab=call#sent`])) : links.count('got') ? '' : html`<p class="meta">通知已经写好，复制到老师群就行。单独发给某位老师的，这里能看到谁还没打开。</p>`}
      <p class="acts" style="margin:20px 0 6px"><button class="btn primary" type="button" data-copy="${call.text()}">${icon('copy', '', 15)}复制征集通知</button><a class="btn" href="/${s.name}?tab=call#sent">${late ? `看是哪 ${late} 位还没写完` : '单独发给老师'}</a></p></section>` : ''}
    ${unit ? html`<section><div class="bar"><h2>本院系的团队</h2><a class="more" href="/orgs/new?unit=${s.unit}">${icon('plus', '', 15)}建一个</a></div>${await spaceRows([...(sast ? [sast] : []), ...teams], s.name)}</section>` : ''}${unit || work.length ? guide : ''}
    ${!waiting.length && !work.length && !next.length && !links.total && !unit && !guide ? none('没有等你处理的事。') : ''}</div>
  <aside class="aside"><div><h3>主页</h3><a class="shop-window" href="/${s.name}?tab=settings"><img src="${coverOf(s)}" alt="">${mark(s, 44)}</a><p class="acts"><a class="act" href="/${s.name}?tab=settings">编辑主页</a><a class="act" href="/${s.name}/poster" target="_blank">海报</a></p></div>
    <div><h3>负责人</h3>${heads.map(h => leadRow(h, shown))}<p style="margin-top:8px"><a class="act" href="/${s.name}?tab=people#lead">${icon('person-add', '', 14)}请人一起负责</a></p></div></aside></div>`
}

// ---- 其他标签 -----------------------------------------------------------------------
async function problemsTab(c: Ctx, v: View) {
  const { u, s } = v, kind = c.url.searchParams.get('kind') ?? '', where = s.kind === 'unit' ? 'p.unit = ?' : 'p.org_id = ?', key = s.kind === 'unit' ? s.unit : s.org_id
  const list = await problemsFor(u, `${where} AND p.state <> 'draft' ${VERIFY.includes(kind) ? 'AND p.kind = ?' : ''} ORDER BY p.state = 'open' DESC, p.state = 'closed' DESC, COALESCE(p.opened_at, 0) DESC, p.id LIMIT 60`, key, ...(VERIFY.includes(kind) ? [kind] : []))
  return html`${await probRows(list)}${list.length ? '' : blankslate('planet', '还没有问题', html`<a class="btn primary" href="/problems/new?org=${s.name}">提出第一个</a>`)}`
}
async function listTab(v: View, kind: 'project' | 'team') {
  const { u, s } = v, [seen, p] = await visible(u), unit = s.kind === 'unit'
  const list = await spaces(`WHERE s.kind = '${kind}' AND ${seen} AND ${unit ? 's.unit = ?' : 's.parent_id = ?'} ORDER BY s.state = 'active' DESC, s.created_at DESC LIMIT 100`, ...p, unit ? s.unit : s.org_id)
  const sast = kind === 'team' && unit && !list.some(t => t.form === SAST) && await placeOf(sastOf(s.unit))
  if (sast) list.push(sast)
  return list.length ? await spaceRows(list, s.name) : blankslate(kind === 'team' ? 'people' : 'flask-conical', kind === 'team' ? '还没有团队' : '还没有能看到的项目', html`<a class="btn primary" href="${kind === 'team' ? `/orgs/new?unit=${s.unit}` : `/projects/new?space=${s.name}`}">${kind === 'team' ? '建一个团队' : '开一个项目'}</a>`)
}
async function meetsTab(v: View) {
  const { u, s } = v, [seen, p] = await meetsSeen(u), where = s.kind === 'unit' ? '(m.org_id = ? OR s.unit = ?)' : 'm.org_id = ?'
  const list = await meetsWhere(`${seen} AND ${where} ORDER BY m.starts_at DESC LIMIT 60`, ...p, ...(s.kind === 'unit' ? [s.org_id, s.unit] : [s.org_id])), now = Date.now(), next = list.filter(m => (m.ends_at ?? m.starts_at + 7_200_000) > now && !m.cancelled_at).reverse()
  return html`${next.length ? meetRows(next) : none('接下来没有安排。')}${list.length > next.length ? html`<section><div class="bar"><h2>以前的</h2></div>${meetRows(list.filter(m => !next.includes(m)))}</section>` : ''}`
}
// 发给被请的人的整段话：这是什么地方、请 TA 做什么、点开以后要做什么。with 是请来一起负责，again 是写好一天以上还没来的
export function passWords(c: Ctx, x: Pick<Pass, 'code' | 'name' | 'title' | 'to_name' | 'form'>, how: 'new' | 'again' | 'with' = 'new') {
  const url = `${c.origin}/in/${x.code}`, open = `点开链接，用清华邮箱登录就能确认，大约两分钟：${url}`, hi = x.to_name ? `${x.to_name}，您好！` : '您好！', what = '水木研智是清华大学科学智能平台，老师和同学在这里提出科学问题，和智能体一起研究。'
  const job = x.name === SCHOOL ? '请各院系的负责人，看进度，办全校的比赛' : x.form === SAST ? '发活动、收报名、带同学开项目，换届时交给下一任' : x.form ? '把组里的人请进来，把课题建成项目，挑出能公开的成果' : '把征集科学问题的通知转给老师，看谁提了、走到哪一步。不用审题，也不用懂代码'
  if (how === 'again') return `${hi}上次想请您负责${x.title}在水木研智上的主页，链接还有效。要做的是：${job}。${open}`
  return `${hi}${what}${how === 'with' ? `想请您和我一起${x.name === SCHOOL ? '管全校这一层' : `负责${x.title}`}` : `${x.title}的主页已经建好，想请您来负责`}：${job}。${open}${how === 'new' && !x.form ? '\n\n不由您负责的话，麻烦转给本单位的科研秘书或教务老师。' : ''}`
}
const seatWords = (c: Ctx, x: Pass, s: Space) => `${x.to_name.includes('@') ? '您好！' : `${x.to_name}，你好！`}请你加入${s.kind === 'project' ? '项目' : ''}「${s.title}」，在水木研智上一起做研究。点开链接，用自己的邮箱登录就进来，不用设密码：${c.origin}/in/${x.code}`
// 请人一起负责：一条只给一个人的链接，下面是发过的几条走到哪了。组织的成员页和全校管理里是同一块
export const askLead = (c: Ctx, s: Pick<Space, 'name' | 'kind'>, passes: Pass[]) => html`<div id="lead"><h3>${s.kind === 'school' ? '请人一起管' : '请人一起负责'}</h3><p class="meta" style="margin-bottom:10px">链接只给这一个人，点开确认职责后，${s.kind === 'school' ? '能看能做的和你一样，只是不管检验机器' : '权限和你一样'}。</p><form class="stack tight" method="post" action="/${s.name}/passes"><input name="to_name" placeholder="称呼，例如 李老师" aria-label="称呼" maxlength="30" required><input name="duty" placeholder="职责，例如 ${s.kind === 'school' ? '科研院项目主管' : s.kind === 'unit' ? '科研秘书' : '副主席'}" aria-label="职责" maxlength="20" required><button class="btn">生成邀请链接</button></form>
  ${passes.map(x => html`<div class="pass"><b>${x.to_name}</b> <span class="meta">${x.duty} · ${x.used_at ? html`${ago(x.used_at)}已接受` : !passLive(x) ? '已过期' : x.opened_at ? '已打开，还没接受' : '还没打开'}</span>${passLive(x) ? html`${linkBox(`${c.origin}/in/${x.code}`, passWords(c, x, 'with'))}<form method="post" action="/in/${x.code}/drop"><button class="act">撤回</button></form>` : ''}</div>`)}</div>`
export async function peopleTab(c: Ctx, v: View) {
  const { u, s, lead, member } = v
  if (!s.org_id) return blankslate('people', '还没有人', s.kind === 'unit' ? '用清华邮箱登录，写上自己在这个院系，就出现在这里。' : '第一个来的负责人可以认领。')
  const [heads, { people: list, total }, asks, waiting, passes] = await Promise.all([leadsOf(s), roster(u, s), lead ? waitingHere(v) : [], lead && s.kind !== 'unit' ? core.pendingIn(await orgOf(s), 'invited') : [], lead ? passesWhere('p.name = ? ORDER BY p.created_at DESC LIMIT 20', s.name) : []])
  // 项目归在一个组织名下的，那边的人点一下名字就能请进来
  const up = lead && s.kind === 'project' && s.parent_id && await core.roleIn(u, s.parent_id) ? (await peopleOf({ org_id: s.parent_id })).filter(m => ![...list, ...waiting].some(x => x.login === m.login)).slice(0, 12) : []
  const shown = await shownNames([...list.map(m => m.login), ...heads.flatMap(h => [h.login, h.by]), ...waiting.map(w => w.login), ...up.map(m => m.login)]), [ids, campus, mine] = await Promise.all([identities(list.map(m => m.user_id)), campusAmong(list.map(m => m.user_id)), lead ? aloneIn(u!, s) : []]), headOf = new Map(heads.map(h => [h.login, h]))
  const next = heads.filter(h => h.login !== u?.name).at(-1), me = u && headOf.get(u.name)
  const asked = !lead ? '' : html`<div><h3>${s.kind === 'unit' ? '让同事和同学加入' : '邀请成员'}</h3>${s.kind === 'unit' ? html`<p class="meta" style="margin-bottom:10px">这是给普通成员的。清华邮箱登录后点「加入」就在名单里。</p>${linkBox(`${c.origin}/${s.name}`)}` : html`<p class="meta" style="margin-bottom:10px">${s.kind === 'project' ? '校外合作者也可以，只看得到这个项目。' : ''}</p><b class="small-head">只请一位</b><form class="inline" id="one" method="post" action="/${s.name}/members"><input name="login" placeholder="姓名或邮箱" aria-label="姓名、邮箱或用户名" required><button class="btn" name="act" value="invite">邀请</button></form><p class="meta" style="margin-top:7px">还没来过的人，会给 TA 一条自己的链接，别人用不了。</p>
      ${passes.filter(x => x.role === 'member' && passLive(x)).map(x => html`<div class="pass"><b>${x.to_name}</b> <span class="meta">${x.opened_at ? '已打开，还没接受' : '还没打开'}</span>${linkBox(`${c.origin}/in/${x.code}`, seatWords(c, x, s))}<form method="post" action="/in/${x.code}/drop"><button class="act">撤回</button></form></div>`)}
      <b class="small-head">请一群人</b><p class="meta" style="margin-bottom:9px">发到群里的链接，14 天内拿到的人登录后都能直接进来。</p>${await inviteLinkBox(c, await orgOf(s))}
      ${up.length ? html`<form class="near" method="post" action="/${s.name}/members"><input type="hidden" name="act" value="invite"><small>${s.parent_title}里还没进来的</small>${up.map(m => html`<button name="login" value="${m.login}" title="邀请${shown(m.login)}">${avatar(m.login, 22)}${shown(m.login)}</button>`)}</form>` : ''}`}</div>`
  const together = !lead || s.kind === 'project' ? '' : askLead(c, s, passes.filter(x => x.role === 'admin'))
  return html`<div class="split"><div>${asks.length ? html`<section style="margin-bottom:26px"><div class="bar"><h2>等你处理</h2></div><div class="lines">${asks}</div></section>` : ''}
    <section>${asks.length ? html`<div class="bar"><h2>成员</h2></div>` : ''}${list.map(m => { const h = headOf.get(m.login)
      return html`<div class="row"><a href="/${m.login}">${avatar(m.login, 38)}</a><div class="grow"><a class="t" href="/${m.login}">${shown(m.login)}</a>${h ? html` <span class="tag brand">${h.duty || '负责人'}</span>` : ''}<p class="meta">${campus.has(m.user_id) ? '' : html`<span class="tag warn">校外</span> `}${ids.get(m.user_id) || (campus.has(m.user_id) ? '还没有写院系' : '')}${h?.by ? html` · 由${shown(h.by)}确认` : ''}</p></div>
      ${lead && m.login !== u!.name ? html`<details class="menu"><summary class="tool" aria-label="${shown(m.login)}">${icon('dots')}</summary><div class="menu-pop"><form class="menu-group" method="post" action="/${s.name}/members"><input type="hidden" name="login" value="${m.login}">${h ? html`<button name="act" value="demote">${icon('person')}<span>改为普通成员</span></button>` : html`<button name="act" value="promote">${icon('shield')}<span>请 TA 一起负责</span></button>`}${s.kind === 'unit' ? '' : html`<button name="act" value="remove">${icon('sign-out')}<span>移出</span></button>`}</form></div></details>` : ''}</div>` })}
      ${list.length < total ? none(`另有 ${total - list.length} 位成员，${s.kind === 'unit' ? '校内的人登录后可以看到' : '加入后可以看到'}。`) : ''}${waiting.map(w => html`<div class="row">${avatar(w.login, 38)}<div class="grow"><b class="t">${shown(w.login)}</b><p class="meta">已邀请，等对方接受</p></div><form method="post" action="/${s.name}/members"><input type="hidden" name="login" value="${w.login}"><button class="act" name="act" value="remove">撤回</button></form></div>`)}</section></div>
  <aside class="aside">${s.kind === 'unit' ? html`${together}${asked}` : html`${asked}${together}`}
    ${member ? html`<div><h3>你在这里</h3><p class="meta" style="margin-bottom:10px">${lead ? '换届或换岗时，先请人接手，再把自己换下来。资料和记录都留在这里。' : '离开以后，你做过的内容仍然留在这里。'}</p>${lead && s.kind !== 'project' ? html`<form class="inline" style="margin-bottom:10px" method="post" action="/${s.name}/members"><input name="duty" value="${me?.duty === '负责人' ? '' : me?.duty}" placeholder="你的职责，例如 ${s.kind === 'unit' ? '教务' : '主席'}" aria-label="你的职责" maxlength="20" required><button class="btn" name="act" value="duty">改职责</button></form>` : ''}<form method="post" action="/${s.name}/leave" data-confirm="${lead ? `不再担任负责人？你还是成员。${next && mine.length ? `你在这里负责的 ${mine.length} 个项目会一并交给${shown(next.login)}，你仍然在里面。` : ''}` : '确定离开？'}"><button class="btn sm">${lead ? '不再担任负责人' : '离开'}</button></form></div>` : ''}</aside></div>`
}
export const pick = (name: string, value: string, list: [string, string, string?][]) => html`<div class="opts">${list.map(([k, l, small]) => html`<label><input type="radio" name="${name}" value="${k}"${k === value ? raw(' checked') : ''}><span>${l}${small ? html`<small>${small}</small>` : ''}</span></label>`)}</div>`
async function settingsTab(c: Ctx, v: View, why = '') {
  const { s, u } = v, own = s.kind === 'team', [seenHere, open] = await Promise.all([problemsFor(u, `${s.kind === 'unit' ? 'p.unit = ?' : 'p.org_id = ?'} AND p.state IN ('open', 'idea') ORDER BY p.state = 'open' DESC, COALESCE(p.opened_at, 0) DESC, p.id LIMIT 60`, s.kind === 'unit' ? s.unit : s.org_id), tabsOf(v)])
  return html`<div class="org look-${lookOf(c)}">${top(v, tabRow(open, 'manage', inSpace(s).at))}<div class="org-form">${office(s, 'settings')}${why ? flash(why, 'error') : ''}
    <form class="org-covers" id="cover" method="post" action="/${s.name}/picture"><input type="hidden" name="what" value="cover"><b>校园照片</b><div>${Object.entries(COVERS).map(([k, l]) => html`<button name="pick" value="${k}" title="${l}" aria-label="${l}" aria-pressed="${String(coverOf(s) === coverSrc(k))}"><img src="${coverSrc(k)}" alt="" loading="lazy"></button>`)}</div></form>
    <form class="stack" method="post" action="/${s.name}/settings" data-keep>
    <div class="cols">${own ? html`<label class="f">名称<input name="title" value="${s.title}" maxlength="60" data-mirror=".org-name h1" required></label><label class="f">形式<select name="form">${FORMS.map(f => html`<option${f === s.form ? raw(' selected') : ''}>${f}</option>`)}</select></label>` : ''}</div>
    <label class="f">一句话介绍<input name="line" value="${s.line}" maxlength="200" placeholder="在研究什么，欢迎什么样的人" data-mirror=".org-name .say"></label>
    ${seenHere.length ? html`<label class="f">放在最前面的问题<select name="pin"><option value="">最近开放的</option>${seenHere.map(p => html`<option value="${p.id}"${p.id === s.pin ? raw(' selected') : ''}>${p.title}</option>`)}</select></label>` : ''}
    <label class="f">详细介绍<textarea name="about" rows="8" placeholder="研究方向、成员构成、怎样联系。支持 Markdown">${s.about}</textarea></label>
    <div class="cols"><label class="f">官网<input name="link" inputmode="url" value="${s.link}" placeholder="例如 www.phys.tsinghua.edu.cn"></label><label class="f">对外的联系方式<input name="contact" value="${s.contact}" maxlength="200" placeholder="办公室、公用邮箱"></label></div>
    ${own ? html`<div class="cols"><fieldset><legend>怎样加入</legend>${pick('door', s.door, Object.entries(DOORS) as [string, string][])}</fieldset><label class="f" style="align-content:start">所在院系${unitSelect(s.unit, { empty: '不限院系' })}<small>改了名称、形式或院系，要重新核对。</small></label></div>` : ''}
    <div class="form-end"><button class="btn primary">保存</button><a class="act" href="/${s.name}">看主页</a></div></form></div></div>`
}

// ---- 入口 --------------------------------------------------------------------------
export async function orgPage(c: Ctx, s: Space, why = '', status = 200) {
  if (await remind(c, `/${s.name}`, keep(inSpace(s).at))) return
  const v = await viewOf(c, s), tab = c.url.searchParams.get('tab') ?? ''
  const body = tab === 'problems' ? await inner(v, tab, await problemsTab(c, v), html`<a class="btn sm primary" href="/problems/new?org=${s.name}">${icon('plus', '', 15)}提出问题</a>`)
    : tab === 'projects' ? await inner(v, tab, await listTab(v, 'project'), v.member ? html`<a class="btn sm primary" href="/projects/new?space=${s.name}">${icon('plus', '', 15)}新项目</a>` : '')
    : tab === 'teams' ? await inner(v, tab, await listTab(v, 'team')) : tab === 'meets' ? await inner(v, tab, await meetsTab(v), v.lead ? html`<a class="btn sm primary" href="/meets/new?space=${s.name}">${icon('plus', '', 15)}发布活动</a>` : '')
    : tab === 'outcomes' ? await inner(v, tab, s.org_id && (await outcomesOf(s)).length ? await outcomeRows(await outcomesOf(s, 60)) : blankslate('sparkles', '还没有公开的成果', '项目负责人可以从项目里挑出结论、证据和复现材料公开，其余内容仍然不对外。'))
    : tab === 'people' ? await inner(v, tab, await peopleTab(c, v))
    : tab === 'call' && v.lead ? await inner(v, tab, await callTab(c, s))
    : tab === 'manage' && v.lead ? await inner(v, tab, await manageTab(c, v))
    : tab === 'settings' && v.edit ? await settingsTab(c, v, why) : await overview(c, v)
  await page(c, { title: s.title, ...inSpace(s), sect: tab, desc: s.line || `${s.title}在水木研智上的科学问题、项目和活动`, image: s.cover, status, body, noStore: true })
}
// 全校的院系和团队。封面和校徽就是学校的，校级管理员在这里换
async function directory(c: Ctx) {
  const q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 40), form = c.url.searchParams.get('form') ?? '', teams = FORMS.includes(form) || form === 'team', home = (await spaceByName(SCHOOL))!
  const n = new Map((await all<{ unit: string; people: number; problems: number; teams: number; lead: string | null }>(`SELECT x.unit, SUM(x.people) AS people, SUM(x.problems) AS problems, SUM(x.teams) AS teams, MAX(x.lead) AS lead FROM (
      SELECT unit, COUNT(DISTINCT user_id) AS people, 0 AS problems, 0 AS teams, NULL AS lead FROM affiliations GROUP BY unit UNION ALL SELECT unit, 0, COUNT(*), 0, NULL FROM problems WHERE state = 'open' GROUP BY unit
      UNION ALL SELECT unit, 0, 0, COUNT(*), NULL FROM spaces WHERE kind = 'team' GROUP BY unit UNION ALL SELECT s.unit, 0, 0, 0, string_agg(u.name::text, ',' ORDER BY m.at) FROM spaces s JOIN org_members m ON m.org_id = s.org_id AND m.role = 'admin' AND m.state = 'active' JOIN users u ON u.id = m.user_id AND u.name <> '${core.OPERATOR}' WHERE s.kind = 'unit' GROUP BY s.unit) x WHERE x.unit <> '' GROUP BY x.unit`)).map(r => [r.unit, r]))
  const marks = new Map((await all<{ unit: string; mark: string }>("SELECT unit, mark FROM spaces WHERE kind = 'unit' AND mark <> ''")).map(r => [r.unit, r.mark]))
  const list = teams || q ? await spaces(`WHERE s.kind = 'team' ${FORMS.includes(form) ? 'AND s.form = ?' : ''} ${q ? 'AND (s.title ILIKE ? OR s.line ILIKE ?)' : ''} ORDER BY s.certified_at IS NOT NULL DESC, s.created_at DESC LIMIT 100`, ...(FORMS.includes(form) ? [form] : []), ...(q ? [`%${q}%`, `%${q}%`] : [])) : []
  const me = c.user?.kind === 'human' && !c.viaToken ? c.user : null, [shown, sum, dress, near] = await Promise.all([shownNames([...n.values()].flatMap(r => r.lead?.split(',') ?? [])), one<{ people: number; teams: number }>("SELECT (SELECT COUNT(DISTINCT user_id) FROM affiliations) AS people, (SELECT COUNT(*) FROM spaces WHERE kind = 'team') AS teams"), dresses(c.user, home), me && !q && !form ? nearby(me) : undefined])
  const own = new Set(near?.units.map(s => s.unit)), hit = new Set((q ? unitsLike(q) : UNITS).map(x => x.id)), led = [...n.values()].filter(r => r.lead).length
  const tab = (k: string, l: string, x = 0): Tab => [k, `/orgs${k ? `?form=${encodeURIComponent(k)}` : ''}`, l, x || undefined]
  const units = SCHOOLS.map(([school, us]) => [school, us.filter(x => hit.has(x.id))] as const).filter(([, us]) => us.length && !teams)
  // 科协每个院系都留着位置：在「学生科协」里、或者搜的就是科协，还没人认领的也找得到
  const there = new Set((await all<{ unit: string }>(`SELECT DISTINCT unit FROM spaces WHERE kind = 'team' AND form = '${SAST}'`)).map(r => r.unit)), idle = form === SAST || /科协$/.test(q) ? SCHOOLS.map(([school, us]) => [school, us.filter(x => hit.has(x.id) && !there.has(x.id))] as const).filter(([, us]) => us.length) : []
  // 有人的排在前面，写清谁负责、在做什么；下面是按学院排的完整名单，只写名字
  const live = q ? units.flatMap(([, us]) => us) : units.flatMap(([, us]) => us).filter(x => !own.has(x.id) && (Number(n.get(x.id)?.people) || Number(n.get(x.id)?.problems))).sort((a, b) => Number(n.get(b.id)!.people) - Number(n.get(a.id)!.people)).slice(0, 8)
  const facts = (id: string) => { const r = n.get(id); return !r ? '还没有人来' : [r.lead ? `${r.lead.split(',').slice(0, 2).map(shown).join('、')}${r.lead.split(',').length > 2 ? `等 ${r.lead.split(',').length} 人` : ''}负责` : '', Number(r.people) ? `${r.people} 人` : '', Number(r.problems) ? `${r.problems} 个问题` : '', Number(r.teams) ? `${r.teams} 个团队` : ''].filter(Boolean).slice(0, 2).join(' · ') }
  await page(c, { title: '院系与团队', nav: 'orgs', desc: '清华的院系、学生科协、课题组和实验室，各自在研究什么、怎样加入', image: coverOf(home), body: html`<div class="org desk"><header class="desk-top far"><img class="desk-photo" src="${coverOf(home)}" alt="">${dress ? html`<details class="menu org-change"><summary class="btn sm">${icon('camera', '', 15)}<span>换封面</span></summary><div class="menu-pop"><div class="menu-group">${pickFile(home, 'cover', html`${icon('upload')}<span>上传一张</span>`)}${home.cover ? html`<form method="post" action="/${home.name}/picture"><input type="hidden" name="what" value="cover"><button>${icon('rotate-ccw')}<span>恢复默认</span></button></form>` : ''}</div></div></details>` : ''}
      <div class="desk-in"><div class="desk-say"><h1>院系与团队</h1><p class="desk-text">${[led ? `${led} 个院系已有负责人` : `${UNITS.length} 个院系书院`, Number(sum!.teams) ? `${sum!.teams} 个团队` : '', Number(sum!.people) ? `${sum!.people} 位师生` : ''].filter(Boolean).join(' · ')}</p>
        <div class="acts"><form class="find big-find" action="/orgs" role="search">${icon('search', '', 18)}<input type="search" name="q" value="${q}" placeholder="找院系、科协、课题组" aria-label="找院系、科协、课题组"></form><a class="btn" href="/orgs/new">${icon('plus', '', 15)}建一个团队</a></div></div></div></header>
    <div class="org-tabs">${tabRow([tab('', '院系书院'), tab(SAST, SAST), tab('课题组', '课题组'), tab('实验室', '实验室'), tab('team', '全部团队', Number(sum!.teams))], form)}</div>
    <div class="org-list">
    ${near?.units.length ? html`<section><div class="bar"><h2>和你有关</h2></div>${near.rows}</section>` : me && !q && !form && !near?.placed ? html`<p class="note">${icon('info', '', 17)}<span>写上你的院系，本院系的主页、科协和团队就排在最前面。<a class="link" href="/welcome">去填写</a></span></p>` : ''}
    ${teams && !(form === SAST && !list.length) || (q && list.length) ? html`<section>${q && !teams ? html`<div class="bar"><h2>团队</h2></div>` : ''}${list.length ? await spaceRows(list) : blankslate('people', '还没有', html`第一个来的人可以<a class="link" href="/orgs/new?form=${encodeURIComponent(form)}">建起来</a>，马上能用。`)}</section>` : ''}
    ${idle.length ? html`<section><div class="bar"><h2>还没人认领的</h2></div><p class="meta" style="margin:-6px 0 14px">主席或骨干点进去就能认领，当场能用。</p><dl class="who-map all-units">${idle.map(([school, us]) => html`<div><dt>${school || '学校与书院'}</dt><dd>${us.map(x => html`<a href="/${sastOf(x.id)}">${x.short}</a>`)}</dd></div>`)}</dl></section>` : ''}
    ${live.length ? html`<section class="units">${near?.units.length ? html`<div class="bar"><h2>别的院系</h2></div>` : ''}<div>${live.map(x => html`<a class="unit" href="/${x.id}">${mark({ name: x.id, title: x.short, kind: 'unit', cover: '', mark: marks.get(x.id) ?? '' }, 48)}<span class="grow"><b>${x.name}</b><small>${facts(x.id)}</small></span></a>`)}</div></section>` : ''}
    ${units.length && !q ? html`<section><dl class="who-map all-units">${units.map(([school, us]) => html`<div><dt>${school || '学校与书院'}</dt><dd>${us.map(x => html`<a${n.has(x.id) ? raw(' class="in"') : ''} href="/${x.id}">${x.name}</a>`)}</dd></div>`)}</dl></section>` : ''}
    ${!units.length && !list.length && !teams && !idle.length ? blankslate('search', '没有找到', '换个说法试试，或者自己建一个。') : ''}</div></div>` })
}
const newPage = (c: Ctx, f = new URLSearchParams(), why = '', status = 200) => { const q = c.url.searchParams, get = (k: string) => f.get(k) ?? q.get(k) ?? '', shape = FORMS.includes(get('form')) ? get('form') : '课题组'
  return page(c, { title: '建一个团队', nav: 'orgs', status, private: true, body: html`<div class="wrap"><div class="head"><div class="grow"><h1>建一个团队</h1><p>给课题组、科协或几个同学一个长期的地方：讨论、资料、项目和成果都留在里面，人来人往也不丢。</p></div></div>
    <div class="split"><div>${why ? flash(why, 'error') : ''}<form class="stack" method="post" action="/orgs/new">
      <fieldset><legend>是哪一种</legend>${pick('form', shape, [[SAST, '学生科协', '每个院系一个，已经留好位置，选院系后直接去认领'], ['课题组', '课题组', '导师和同学日常做研究的地方'], ['实验室', '实验室'], ['研究中心', '研究中心'], ['跨学科团队', '跨学科团队', '不同院系的人为一件事聚在一起'], ['学生社团', '学生社团'], ['学习小组', '学习小组', '几个同学一起读、一起试']])}</fieldset>
      <label class="f">所在院系${unitSelect(get('unit'), { empty: '跨院系，或不属于哪个院系' })}</label>
      <div data-when="form=课题组|实验室|研究中心|跨学科团队|学生社团|学习小组" class="stack"><label class="f">名称<input name="title" value="${get('title')}" maxlength="60" placeholder="例如：智能制造课题组"></label><label class="f"><span>一句话介绍 <em>选填</em></span><input name="line" value="${get('line')}" maxlength="200" placeholder="在研究什么，欢迎什么样的人"></label>
      <fieldset><legend>怎样加入</legend>${pick('door', get('door') || 'ask', Object.entries(DOORS) as [string, string][])}</fieldset></div>
      <div class="form-end"><button class="btn primary lg">建好就能用</button></div></form></div>
    <aside class="aside"><div><h3>建好以后</h3><ol class="plain"><li>马上有一个对外的主页，和一个只有成员看得到的讨论区、文件柜。</li><li>用了课题组、实验室、科协这类正式名称的，名称旁先标「名称待核对」，等本院系的负责人或校级管理员核对。不影响使用。</li><li>把链接发给大家，点开登录就能进来。</li></ol></div><div><h3>只是想做一个课题？</h3><p class="meta">不用建团队，<a class="link" href="/projects/new">直接开项目</a>就行，校外合作者也能邀请。</p></div></aside></div></div>` }) }

// ---- 接受点名邀请 --------------------------------------------------------------------
async function passPage(c: Ctx, code: string, why = '', status = 200) {
  const x = await passBy(code), bare = (title: string, body: unknown, st = status) => page(c, { title, bare: true, private: true, noStore: true, status: st, body: html`<div class="wrap mid invite">${body}</div>` })
  if (!x) return bare('邀请', blankslate('mail', '没有这个邀请', '链接可能没有复制完整。请向发给你的人再要一次。'), 404)
  if (x.used_at) {
    // 本人会把这条链接当收藏用：登录着就直接进管理页，没登录就请他登录
    if (c.user && c.user.id === x.used_by) return redirect(c, x.name === SCHOOL ? '/admin' : x.role === 'member' ? `/${x.name}` : `/${x.name}?tab=manage`)
    if (x.role === 'member') return bare('邀请', blankslate('check', '这个邀请已经用过了', html`<p>一条链接只给一个人用。要进来的话，请发给你的人再写一条。</p>${c.user ? '' : html`<a class="btn primary" href="/login?next=/in/${x.code}">是我用的，登录</a>`}`), 410)
    const name = (await shownNames([x.login]))(x.login)
    return bare('邀请', blankslate('check', `${name}已经接受了这个邀请`, html`<p>${c.user ? `一条链接只给一个人用。想一起${x.name === SCHOOL ? '管水木研智' : `负责${x.title}`}，请${name}再发一条。` : `你就是${name}的话，登录以后直接进${x.name === SCHOOL ? '全校管理' : `${x.title}的管理页`}。`}</p>${c.user ? '' : html`<a class="btn primary" href="/login?next=/in/${x.code}">我是${name}，登录</a> `}${x.name === SCHOOL ? '' : html`<a class="btn" href="/${x.name}">看看${x.title}的主页</a>`}`), 410)
  }
  if (!passLive(x)) return bare('邀请', blankslate('clock', '这个邀请已经过期', '请邀请你的人再发一个。'), 410)
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, mine = !!u && u.id === x.by_id
  if (!mine && !core.isAdmin(u)) await sawPass(x) // 发的人和校级管理员先点开看一眼，不算对方打开了
  if (x.role === 'member') { const s = await placeOf(x.name), shown = await shownNames([x.by, u?.name]); if (!s) return bare('邀请', blankslate('clock', '这里已经不在了', ''), 410)
    if (u && !mine && await core.roleIn(u, s.org_id)) return redirect(c, `/${s.name}`)
    return bare(`加入${s.title}`, joinBox({ by: shown(x.by), title: s.title, line: s.line, project: s.kind === 'project', next: `/in/${x.code}`, act: mine ? html`<div class="invite-box stack tight"><b>这是${x.to_name}会看到的样子</b><p class="meta">把链接发过去，由 TA 点开加入。你在这里看，不算对方打开了。</p>${linkBox(`${c.origin}/in/${x.code}`, seatWords(c, x, s))}</div>`
      : u && html`${why ? flash(why, 'error') : ''}<form method="post"><button class="btn primary lg full">以 ${shown(u.name)} 的身份加入</button></form>` })) }
  const placed = u ? await affiliationsOf(u.id) : [], elsewhere = !!x.unit && placed.length > 0 && !placed.some(a => a.unit === x.unit) // 群里发的表格有一百多行，点错一行就成了别的院系的负责人
  const s = await placeOf(x.name), campus = await isCampus(u), heads = s ? await leadsOf(s) : [], shown = await shownNames([x.by, u?.name, ...heads.map(h => h.login)]), unit = x.form === '' ? x.unit : '', whole = x.name === SCHOOL, staff = await core.admins()
  const as = staff.some(a => a.name === x.by) ? '校级管理员' : heads.find(h => h.login === x.by) ? `${unitOf(x.unit)?.short ?? ''}${heads.find(h => h.login === x.by)!.duty || '负责人'}` : ''
  const n = await one<{ problems: number; people: number; teams: number }>("SELECT (SELECT COUNT(*) FROM problems WHERE unit = ? AND state <> 'draft') AS problems, (SELECT COUNT(*) FROM affiliations WHERE unit = ?) AS people, (SELECT COUNT(*) FROM spaces WHERE unit = ? AND kind = 'team') AS teams", x.unit, x.unit, x.unit)
  const can = whole ? [['看哪些院系有人负责，请还没来的老师', 'landmark'], ['答复还没有负责人的院系收到的申请', 'badge-check'], ['停用或恢复账号', 'people'], ['请别的同事一起管，或者自己退出', 'sync']]
    : unit ? [['修改本院系主页的介绍和联系方式', 'pencil'], ['把征集通知转给老师，看谁提了、走到哪一步', 'megaphone'], ['确认哪些问题和团队可以用本院系的名义', 'badge-check'], ['随时请同事一起负责，或把职责交给别人', 'people']]
    : [['经营团队的主页，发活动、收报名', 'calendar'], ['请成员进来，带大家开项目', 'people'], ['发招募，给同学找问题和队友', 'person-add'], ['换届时把负责人交给下一任，资料都留下', 'sync']]
  await bare(`${whole ? '水木研智' : x.title}的邀请`, html`<div class="invite-grid"><div><p class="meta">${x.by ? `${shown(x.by)}${as && `（${as}）`}邀请` : '水木研智邀请'}</p><h1>${x.to_name ? `${x.to_name}，` : ''}${whole ? '请您一起管' : heads.length ? '请您一起负责' : '请您负责'}<br>${whole ? '水木研智' : x.title}</h1>
      <p class="lead">水木研智是清华大学科学智能平台：老师和同学在这里提出科学问题，和智能体一起研究，把经得起验证的进展留下来。${whole ? `现在由${shown(x.by)}照看全校的院系和账号，想请您一起。` : html`${x.title}的主页已经建好${Number(n!.problems) ? `，有 ${n!.problems} 个相关问题` : ''}${Number(n!.people) ? `、${n!.people} 位师生` : ''}${heads.length ? `，现在由${heads.slice(0, 2).map(h => shown(h.login)).join('、')}负责，想请您一起。` : '，还缺一位负责人。'}`}</p>
      ${why ? flash(why, 'error') : ''}
      ${!u ? html`<div class="invite-box"><b>第一步：用清华邮箱登录</b><p class="meta">收一次验证码，不用设密码。</p><form class="inline" method="post" action="/login?next=/in/${x.code}"><input name="address" type="email" placeholder="name@tsinghua.edu.cn" autocomplete="email" aria-label="清华邮箱" required><button class="btn primary">发验证码</button></form></div>`
        : mine ? html`<div class="invite-box stack tight"><b>这是${x.to_name || '对方'}会看到的样子</b><p class="meta">把链接发过去，由 TA 点开确认。你在这里看，不算对方打开了。</p>${linkBox(`${c.origin}/in/${x.code}`)}</div>`
        : !campus ? flash(html`你现在登录的是 <b>${shown(u.name)}</b>，还没有绑定清华邮箱。<a class="link" href="/settings/account">去绑定</a>，再回到这个链接。`, 'warn')
        : html`<form class="invite-box stack tight" method="post"${elsewhere ? html` data-confirm="你写的是${placed.map(a => unitName(a.unit) || '不在院系').join('、')}。确定由你负责${x.title}？"` : ''}>${elsewhere ? flash(html`你写的是${placed.map(a => unitName(a.unit) || '不在院系').join('、')}，这条邀请请的是<b>${x.title}</b>的负责人。不是给你的话，关掉这一页就行。`, 'warn') : ''}<div class="who">${avatar(u.name, 30)}<span>${shown(u.name)} ${campusMark}</span></div><label class="f">你的职责<input name="duty" value="${x.duty}" placeholder="${whole ? '例如：科研院项目主管' : unit ? '例如：教务、科研秘书' : '例如：主席'}" maxlength="20" required><small>${whole ? '别的管理员看得到。' : '会写在主页的负责人一栏。'}</small></label><button class="btn primary lg">${whole ? '确认，一起管' : elsewhere ? `是我，负责${x.title}` : '确认，开始负责'}</button></form>`}</div>
    <aside><h3>${whole ? '校级管理员能做什么' : '负责人能做什么'}</h3><ul class="can">${can.map(([l, i]) => html`<li>${icon(i, '', 17)}<span>${l}</span></li>`)}</ul><h3>不用担心的</h3><ul class="can quiet-list"><li>${icon('check', '', 17)}<span>不用懂代码，也不用审题。问题写得好不好由老师和参与的人判断。</span></li><li>${icon('check', '', 17)}<span>${whole ? '没有公开的项目和别人的草稿，管理员也看不到。' : '老师自己决定问题给谁看，你不用逐条批准。'}</span></li><li>${icon('check', '', 17)}<span>${whole ? '机器和部署由技术同事照看。' : '不想继续时，一键交给同事。'}</span></li></ul>${s && !whole ? html`<a class="act" href="/${x.name}" target="_blank">先看看${x.title}现在的主页${icon('arrow-up-right', '', 14)}</a>` : ''}</aside></div>`)
}

// ---- 活动 --------------------------------------------------------------------------
const local = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16)
async function meetForm(c: Ctx, s: Space, m?: Meet, f = new URLSearchParams(), why = '', status = 200) {
  const get = (k: string, d = '') => f.get(k) ?? c.url.searchParams.get(k) ?? d, sees = get('sees', m?.sees ?? 'public')
  await page(c, { title: m ? '修改活动' : '发布活动', ...inSpace(s), sect: 'meets', private: true, status, body: html`<div class="wrap mid">${crumb(s)}<div class="head"><h1>${m ? '修改活动' : '发布活动'}</h1></div>${why ? flash(why, 'error') : ''}<form class="stack" method="post"><input type="hidden" name="space" value="${s.name}">
    <label class="f">名称<input name="title" value="${get('title', m?.title)}" maxlength="60" placeholder="例如：开放科学问题宣讲会" required autofocus></label>
    <div class="cols"><label class="f">开始<input type="datetime-local" name="starts" value="${get('starts', m ? local(m.starts_at) : '')}" required></label><label class="f"><span>结束 <em>选填</em></span><input type="datetime-local" name="ends" value="${get('ends', m?.ends_at ? local(m.ends_at) : '')}"></label></div>
    <div class="cols"><label class="f">地点<input name="place" value="${get('place', m?.place)}" maxlength="100" placeholder="教室，或线上会议号"></label><label class="f"><span>名额 <em>选填</em></span><input type="number" name="seats" min="0" max="10000" value="${get('seats', m?.seats ? String(m.seats) : '')}" placeholder="不限"></label></div>
    <label class="f">说明<textarea name="body" rows="6" placeholder="讲什么，适合谁来，要带什么。">${get('body', m?.body)}</textarea></label>
    <fieldset><legend>谁能看到</legend>${pick('sees', sees, [['public', '所有人'], ['campus', '清华校内'], ['members', '只有成员', '组会、内部讨论']])}</fieldset>
    <div class="form-end"><button class="btn primary lg">${m ? '保存' : '发布'}</button><a class="act" href="/${s.name}">取消</a></div></form></div>` })
}
async function meetPage(c: Ctx, m: Meet) {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, s = (await spaceByName(m.space))!, run = u ? await leads(u, m) : false, [mine, list] = await Promise.all([isComing(u, m), comers(m)]), shown = await shownNames(list.map(x => x.login)), over = (m.ends_at ?? m.starts_at + 7_200_000) < Date.now()
  await page(c, { title: m.title, ...(run ? inSpace(s) : { nav: 'activities' }), sect: 'meets', private: m.sees !== 'public', body: html`<div class="wrap">${crumb(s, run ? html`<a class="btn sm" href="/meets/${m.id}/poster" target="_blank">${icon('qr-code', '', 15)}海报</a><a class="btn sm" href="/meets/${m.id}/edit">修改</a>${m.cancelled_at || over ? '' : html`<form method="post" action="/meets/${m.id}/cancel" data-confirm="取消这场活动？报名的人会收到提醒。"><button class="btn sm bad">取消活动</button></form>`}` : '')}
    <header class="hero"><div><h1>${m.title}</h1>${m.cancelled_at ? html`<p class="say c-bad">这场活动已经取消。</p>` : ''}</div></header>
    <div class="split"><div>${m.body ? html`<div class="markdown-body">${markdown(m.body)}</div>` : none('没有更多说明。')}<section><div class="bar"><h2>参加的人<span class="count">${m.coming}</span></h2></div>${list.length ? html`<p style="padding-top:8px">${faces(list.map(x => x.login), shown, { max: 30, size: 32 })}</p>` : none('还没有人报名。')}</section></div>
    <aside class="aside"><div><dl class="facts"><dt>时间</dt><dd>${when(m)}</dd><dt>地点</dt><dd>${m.place || '待定'}</dd><dt>主办</dt><dd><a class="link" href="/${m.space}">${m.space_title}</a></dd>${m.seats ? html`<dt>名额</dt><dd>${m.coming} / ${m.seats}</dd>` : ''}</dl></div>
      ${run && !m.cancelled_at && !over ? html`<div><h3>发到群里</h3><div class="copybox"><textarea class="txt" id="say" rows="7" aria-label="发到群里的话">${[`【${m.space_title}】${m.title}`, `时间：${when(m)}`, `地点：${m.place || '待定，定了会提醒报名的人'}`, m.seats ? `名额：${m.seats} 人` : '', m.sees === 'members' ? '只有成员看得到这一页。' : '', `点开链接，用清华邮箱登录就能报名：${c.origin}/meets/${m.id}`].filter(Boolean).join('\n')}</textarea><footer><button class="btn sm primary" type="button" data-copy data-from="#say">${icon('copy', '', 14)}复制</button><a class="act" href="/meets/${m.id}/poster" target="_blank">打印海报</a></footer></div></div>` : ''}
      ${m.cancelled_at || over ? '' : html`<div>${u ? html`<form method="post" action="/meets/${m.id}/rsvp"><button class="btn ${mine || run ? '' : 'primary'} full" name="yes" value="${mine ? '0' : '1'}">${mine ? '不去了' : '我要参加'}</button></form>${mine ? html`<p class="meta" style="margin-top:8px">已报名。时间地点有变会提醒你。</p>` : ''}` : html`<a class="btn primary full" href="/login?next=/meets/${m.id}">登录后报名</a>`}</div>`}</aside></div></div>` })
}
// 海报：一张 A4，一句话、一个二维码。背景留白，黑白打印也清楚。
const poster = (c: Ctx, o: { title: string; line: string; facts?: string[]; url: string; pic?: string; call: string }) => page(c, { title: o.title, bare: true, private: true, body: html`<div class="poster"><button class="btn primary noprint" type="button" data-print>${icon('download', '', 16)}打印或存为 PDF</button><article>${o.pic ? html`<img class="poster-pic" src="${o.pic}" alt="">` : ''}<h1>${o.title}</h1><p>${o.line}</p>${o.facts?.length ? html`<ul>${o.facts.map(f => html`<li>${f}</li>`)}</ul>` : ''}<footer>${qrcode(o.url, 150)}<div><b>${o.call}</b><small>${o.url.replace(/^https?:\/\//, '')}</small><small>水木研智 · 清华大学科学智能平台</small></div></footer></article></div>` })

export function orgRoutes(r: Router) {
  r.on('GET', '/avatars/:org/:what', async c => { const p = await pictureOf(Number(c.p.org) || 0, c.p.what) ?? fail(404, 'Not found.'); send(c, 200, Buffer.from(p.data), p.type, { 'cache-control': 'public, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'" }) })
  r.on('GET', '/orgs', directory)
  r.on('GET', '/orgs/new', c => { person(c); return newPage(c) })
  r.on('POST', '/orgs/new', async c => {
    const u = person(c), f = await form(c), unit = f.get('unit') ?? ''
    if (f.get('form') === SAST && unitOf(unit)) return redirect(c, `/${sastOf(unit)}`)
    await or(async () => { const made = await createTeam(u, { title: f.get('title') ?? '', line: f.get('line') ?? '', form: f.get('form') ?? '', unit, door: (f.get('door') ?? 'ask') as Space['door'] }); said(c, `「${made.title}」建好了，先把人请进来。`); redirect(c, `/${made.name}?tab=people`) }, (why, st) => newPage(c, f, why, st))
  })
  r.on('GET', '/units/:id', c => redirect(c, `/${(unitOf(c.p.id) ?? fail(404, 'Page not found.')).id}`))
  r.on('GET', '/in/:code', c => passPage(c, c.p.code))
  r.on('POST', '/in/:code', async c => { const u = person(c), x = await passBy(c.p.code) ?? fail(404, '没有这个邀请。'), f = await form(c); await or(async () => { const s = await acceptPass(u, x, f.get('duty') ?? ''); const whole = s.kind === 'school'; said(c, x.role === 'member' ? `你已经加入${s.title}。` : whole ? '办好了，你现在是校级管理员。' : `办好了，${s.title}由你负责。`); redirect(c, x.role === 'member' ? `/${s.name}` : whole ? '/admin' : `/${s.name}?tab=manage`) }, (why, st) => passPage(c, x.code, why, st)) })
  r.on('POST', '/in/:code/drop', async c => { const u = person(c), x = await passBy(c.p.code) ?? fail(404, '没有这个邀请。'); await dropPass(u, x); said(c, '这条链接作废了。'); redirect(c, back(c, `/${x.name}?tab=people`)) })

  r.on('GET', '/meets/new', async c => { const u = person(c), s = await spaceByName(c.url.searchParams.get('space') ?? '') ?? fail(404, 'Page not found.'); if (!await leads(u, s)) fail(403, '由组织的负责人发布活动。'); await meetForm(c, s) })
  r.on('POST', '/meets/new', async c => { const u = person(c), f = await form(c), s = await spaceByName(f.get('space') ?? '') ?? fail(404, 'Page not found.'); await or(async () => { const id = await saveMeet(u, s, draftOf(f)); said(c, '活动发布了。把「发到群里」的话复制出去，点开就能报名。'); redirect(c, `/meets/${id}`) }, (why, st) => meetForm(c, s, undefined, f, why, st)) })
  const meet = async (c: Ctx) => await meetFor(c.user, Number(c.p.id)) ?? fail(404, 'Page not found.')
  r.on('GET', '/meets/:id', async c => meetPage(c, await meet(c)))
  r.on('GET', '/meets/:id/edit', async c => { const u = person(c), m = await meet(c); if (!await leads(u, m)) fail(403, '由组织的负责人修改。'); await meetForm(c, (await spaceByName(m.space))!, m) })
  r.on('POST', '/meets/:id/edit', async c => { const u = person(c), m = await meet(c), f = await form(c), s = (await spaceByName(m.space))!; await or(async () => { await saveMeet(u, s, draftOf(f), m); said(c, '改好了。'); redirect(c, `/meets/${m.id}`) }, (why, st) => meetForm(c, s, m, f, why, st)) })
  r.on('POST', '/meets/:id/cancel', async c => { const m = await meet(c); await cancelMeet(person(c), m); said(c, '活动取消了，报了名的人都收到提醒。'); redirect(c, `/meets/${m.id}`) })
  r.on('POST', '/meets/:id/rsvp', async c => { const m = await meet(c); const yes = (await form(c)).get('yes') === '1'; await rsvp(person(c), m, yes); said(c, yes ? '报名好了，时间地点有变会提醒你。' : '名额让出来了。'); redirect(c, `/meets/${m.id}`) })
  r.on('GET', '/meets/:id/poster', async c => { const m = await meet(c); await poster(c, { title: m.title, line: m.body.split('\n').find(l => l.trim() && !l.startsWith('#'))?.slice(0, 120) ?? m.space_title, facts: [when(m), m.place, m.space_title].filter(Boolean), url: `${c.origin}/meets/${m.id}`, call: '扫码报名' }) })
}
const draftOf = (f: URLSearchParams) => ({ title: f.get('title') ?? '', body: f.get('body') ?? '', place: f.get('place') ?? '', starts: f.get('starts') ?? '', ends: f.get('ends') ?? '', sees: f.get('sees') ?? '', seats: f.get('seats') ?? '' })
// 回到来的那一页（只认本站的）
export const back = (c: Ctx, to: string) => { const from = c.req.headers.referer; try { const u = new URL(from ?? ''); return u.origin === c.origin ? u.pathname + u.search : to } catch { return to } }

// /<短名>/… 的动作。登记在仓库页前面：/cs/poster 是海报，不是一个叫 poster 的仓库
const nameOf = async (login?: string) => login ? (await shownNames([login]))(login) : 'TA'
export function orgActions(r: Router) {
  const at = async (c: Ctx) => await placeOf(c.p.owner) ?? fail(404, 'Page not found.')
  r.on('GET', '/:owner/poster', async c => { const s = await at(c); if (s.kind === 'project') fail(404, 'Page not found.'); const [p] = await problemsFor(null, `${s.kind === 'unit' ? 'p.unit' : 'p.org_id'} = ? AND p.state IN ('open', 'idea') ORDER BY p.state = 'open' DESC LIMIT 1`, s.kind === 'unit' ? s.unit : s.org_id); await poster(c, { title: s.title, line: s.line || '在这里提出科学问题，和同学、智能体一起研究。', url: `${c.origin}/${s.name}`, pic: s.cover || p?.cover, call: s.kind === 'unit' ? '清华邮箱登录就能加入' : '扫码加入我们' }) })
  r.on('POST', '/:owner/join', async c => { const s = await at(c), u = person(c), f = await form(c); if (!s.org_id && s.kind === 'team') fail(422, '还没有负责人来认领，暂时不能加入。'); said(c, await join(u, s, f.get('note') ?? '') ? `你已经加入${s.title}。` : '申请递交了，有答复会提醒你。'); redirect(c, f.has('stay') ? back(c, `/${s.name}`) : `/${s.name}`) })
  r.on('POST', '/:owner/picture', async c => { const s = await at(c), u = person(c), f = await form(c); if (s.kind === 'project') fail(404, 'Page not found.'); await setPicture(u, s, f.get('what') ?? '', { image: f.get('image'), pick: f.get('pick') }); redirect(c, back(c, `/${s.name}`)) })
  r.on('POST', '/:owner/leave', async c => { const s = await at(c), u = person(c); const led = await leads(u, s); if (led) await stepDown(u, s); else await leave(u, s); said(c, led ? `你不再担任${s.title}的负责人，还是成员。` : `你已经离开${s.title}。`); redirect(c, `/${s.name}`) })
  r.on('POST', '/:owner/duty', async c => { const s = await at(c), u = person(c), f = await form(c), made = await askDuty(u, s, f.get('duty') ?? '', f.get('note') ?? ''); said(c, made ? `${made.title}由你负责了，马上能用。` : '申请递交了，有答复会提醒你。'); redirect(c, made ? `/${made.name}?tab=manage` : back(c, `/${s.name}`)) })
  r.on('POST', '/:owner/asked', async c => { await dropAsk(person(c), await at(c)); said(c, '申请撤回了。'); redirect(c, back(c, `/${c.p.owner}`)) })
  r.on('POST', '/:owner/duty/:user', async c => { const s = await at(c), yes = (await form(c)).get('yes') === '1', who = await nameOf((await core.userById(Number(c.p.user)))?.name); await answerDuty(person(c), s, Number(c.p.user), yes); said(c, yes ? `${who}现在负责${s.title}，已经告诉 TA 了。` : `没有同意，已经告诉${who}了。`); redirect(c, back(c, `/${s.name}`)) })
  r.on('POST', '/:owner/certify', async c => { const s = await at(c), u = person(c); if (!await mayCheck(u, s)) fail(403, '由所在院系的负责人或校级管理员核对。')
    if ((await form(c)).get('no') === '1') { await disown(u, s); said(c, s.form === SAST ? `${s.title}空出来了，已经告诉 TA。可以给对的人发一条邀请。` : `「${s.title}」不再挂在${unitName(s.unit)}名下，已经告诉他们了。`) }
    else { await certify(u, s); said(c, `核对过了，「${s.title}」旁边不再有标记。`) }
    redirect(c, back(c, `/${s.name}`)) })
  r.on('POST', '/:owner/passes', async c => { const s = await at(c), f = await form(c); await sendPass(person(c), { name: s.name, to_name: f.get('to_name') ?? '', duty: f.get('duty') ?? '' }); said(c, '邀请写好了，还没有发。点「复制整段话」，贴给对方。'); redirect(c, s.kind === 'school' ? '/admin#lead' : `/${s.name}?tab=people#lead`) })
  r.on('POST', '/:owner/members', async c => {
    const s = await at(c), u = person(c), f = await form(c), act = f.get('act'), org = await orgOf(s)
    if (act === 'duty') { await renameDuty(u, s, f.get('duty') ?? ''); said(c, '职责改好了。'); return redirect(c, `/${s.name}?tab=people`) }
    if (!await core.roleIn(u, s.org_id)) fail(404, 'Page not found.') // 按姓名找人，只给里面的人用
    const q = f.get('login') ?? '', near = [s.org_id, ...(s.parent_id ? [s.parent_id] : [])]
    if (act === 'invite' && !await findPerson(q, near)) { await sendSeat(u, s, q); said(c, `「${q.trim()}」还没来过，写好了一条只给 TA 的链接。点「复制整段话」发过去。`); return redirect(c, `/${s.name}?tab=people#one`) }
    const p = await personBy(q, near), login = p.name, who = await nameOf(login)
    if (act === 'promote') { await setLead(u, s, login, '负责人'); said(c, `${who}和你一起负责了。`) }
    else if (act === 'invite') { const { invite } = await import('../space-limits.ts'); said(c, (await invite(u, org, login, 'member')).state === 'active' ? `${who}已经在里面了。` : `邀请发给${who}了，等 TA 接受。`) }
    else if (act === 'accept') { await core.setMembership(u, org, login, 'member'); said(c, `${who}现在是成员。`) }
    else if (act === 'demote') { await core.setMembership(u, org, login, 'member'); said(c, `${who}改为普通成员了。`) }
    else if (act === 'refuse' || act === 'remove') { await core.removeMembership(u, org, login); said(c, act === 'refuse' ? `没有同意${who}的申请。` : `${who}不在里面了。`) }
    else fail(404, 'Page not found.')
    redirect(c, back(c, `/${s.name}?tab=people`))
  })
}
export const orgChanges = (f: URLSearchParams): Changes => Object.fromEntries(['title', 'line', 'about', 'unit', 'form', 'state', 'pin', 'contact', 'link', 'door'].filter(k => f.has(k)).map(k => [k, f.get(k)!]))
export async function saveOrg(c: Ctx, s: Space) { const u = person(c), f = await form(c); await or(async () => { await updateSpace(u, s, orgChanges(f)); said(c, '已保存，主页上现在就是这样。'); redirect(c, `/${s.name}?tab=settings`) }, (why, st) => { c.url.searchParams.set('tab', 'settings'); return orgPage(c, { ...s, ...orgChanges(f) } as Space, why, st) }) }
