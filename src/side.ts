// 侧栏，两层。左边一列是图：我固定在这里的东西（pins.ts）。右边是字：全站的几页；左边选中了一样东西，就换成它自己的几页。
// 一阵子的事（谁还没打开邀请、征题还剩几天、谁在做哪一步）不进侧栏，写在首页、管理页和各自的页面里。图上亮的只有三种，见 signsOf。
// 名字和次序不随人和时候变。页面上的标签和这里的行是同一份：宽屏上只出现在这里；没固定的、收起来的和手机上，在页面顶上。
import * as core from './core.ts'
import type { User } from './core.ts'
import { ownedAgents } from './agents.ts'
import { openLeaves } from './asks.ts'
import { all, one } from './db.ts'
import { trying } from './demo.ts'
import { HELP, helpFor, helpMenu, tourOf } from './help.ts'
import type { Ctx } from './http.ts'
import { readable as problemsSeen } from './library.ts'
import { meetsSeen } from './meets.ts'
import { unseenOf } from './notices.ts'
import { outcomesOf } from './outcomes.ts'
import { affiliationsOf, isCampus, shownNames, unitOf, type Shown } from './people.ts'
import { freshOf, INVITATION, looked, railOf, type Pin } from './pins.ts'
import { avatar, html, icon, raw, SITE, type Html } from './render.ts'
import { dresses, LIVE, pendingOf, SEES, visible, type Space } from './spaces.ts'
import { waitingIn } from './talk.ts'

// ---- 每个地方有哪几页 -----------------------------------------------------------------
export type Tab = [key: string, href: string, label: string, n?: number, end?: boolean, pic?: string]
export type View = { u: User | null; s: Space; lead: boolean; member: boolean; edit: boolean; shown: Shown; tabs?: Promise<Tab[]> }
export async function viewOf(c: Ctx, s: Space): Promise<View> {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, role = u && s.org_id ? await core.roleIn(u, s.org_id) : null
  return { u, s, lead: role === 'admin', member: !!role, edit: await dresses(u, s), shown: await shownNames([]) }
}
export const tabsOf = (v: View) => v.tabs ??= load(v)
async function load(v: View): Promise<Tab[]> {
  const { s, member, lead } = v, home = `/${s.name}`, at = (k: string) => `${home}?tab=${k}`, [seen, p] = await visible(v.u)
  if (s.kind === 'project') return [['', home, '概览'], ...(member ? [['chat', `/spaces/${s.name}/chat`, '讨论'], ['tasks', `/${s.name}/research/issues`, '任务'], ['files', `/${s.name}/research/tree`, '文件'], ['routes', `/${s.name}/research/routes`, '研究路线']] as Tab[]
    : s.sees === 'members' ? [] : [['tasks', `/${s.name}/research/issues`, '任务'], ['files', `/${s.name}/research/tree`, '文件'], ['routes', `/${s.name}/research/routes`, '研究路线']] as Tab[]), ['outcomes', at('outcomes'), '成果'], ['people', at('people'), '成员'], ...(lead ? [['settings', at('settings'), '设置', undefined, true]] as Tab[] : [])]
  const unit = s.kind === 'unit', key = unit ? s.unit : s.org_id, [sees, q] = await meetsSeen(v.u), [reads, r] = await problemsSeen(v.u)
  const n = (await one<Record<'problems' | 'ideas' | 'projects' | 'teams' | 'outcomes' | 'meets' | 'people', number>>(`SELECT (SELECT COUNT(*) FROM problems p WHERE p.state = 'open' AND ${reads} AND ${unit ? 'p.unit' : 'p.org_id'} = ?) AS problems, (SELECT COUNT(*) FROM problems p WHERE p.state = 'idea' AND ${unit ? 'p.unit' : 'p.org_id'} = ?) AS ideas,
    (SELECT COUNT(*) FROM spaces s WHERE s.kind = 'project' AND ${seen} AND ${unit ? 's.unit' : 's.parent_id'} = ?) AS projects, (SELECT COUNT(*) FROM spaces s WHERE s.kind = 'team' AND ${unit ? 's.unit = ?' : 's.parent_id = ?'}) AS teams,
    (SELECT COUNT(*) FROM meets m JOIN spaces s ON s.org_id = m.org_id WHERE ${sees} AND (m.org_id = ?${unit ? ' OR s.unit = ?' : ''})) AS meets,
    (SELECT COUNT(*) FROM org_members m JOIN users x ON x.id = m.user_id WHERE m.org_id = ? AND m.state = 'active' AND x.name <> '${core.OPERATOR}') AS people`, ...r, key, key, ...p, key, key, ...q, s.org_id, ...(unit ? [s.unit] : []), s.org_id))!
  const has = async (k: 'problems' | 'projects' | 'outcomes' | 'meets') => lead || (k === 'outcomes' ? !!s.org_id && (await outcomesOf(s, 1)).length > 0 : Number(n[k]) > 0 || (k === 'problems' && Number(n.ideas) > 0))
  // 没有内容的标签不给来访的人看；负责人都看得到，好往里放第一件
  const some = async (k: 'problems' | 'projects' | 'outcomes' | 'meets'): Promise<Tab[]> => await has(k) ? [[k, at(k), LABELS[k], k === 'problems' || k === 'projects' ? Number(n[k]) : undefined]] : []
  const [problems, projects, outcomes, meets] = await Promise.all([some('problems'), some('projects'), some('outcomes'), some('meets')])
  return [['', home, '主页'], ...(!unit && member ? [['chat', `/spaces/${s.name}/chat`, '讨论'], ['files', `/spaces/${s.name}/files`, '文件']] as Tab[] : []),
    ...(unit ? [...problems, ['teams', at('teams'), '团队', Number(n.teams)] as Tab, ...projects] : [...projects, ...problems]), ...outcomes, ...meets, ['people', at('people'), '成员', Number(n.people)],
    ...(lead ? [['manage', at('manage'), '管理', (await pendingOf(v.u!)).get(s.name), true]] as Tab[] : [])]
}
// 空着的一页不列给来访的人看，可是地址打得开，标题照写它的名字
export const LABELS: Record<string, string> = { problems: '科学问题', projects: '项目', teams: '团队', outcomes: '成果', meets: '活动' }
export const OFFICE: [string, string][] = [['manage', '概况'], ['call', '征集'], ['settings', '主页设置']]
const ADMIN: [string, string][] = [['', '概况'], ['units', '院系与科协'], ['people', '账号'], ['run', '运行']]
export const adminPages = (u: User) => ADMIN.filter(([k]) => k !== 'run' || core.isRoot(u))
const OPEN: [string, string][] = [['problems', '科学问题'], ['progress', '研究进展'], ['activities', '竞赛活动']]
const NEW: [string, string, string][] = [['/problems/new', 'planet', '提出一个问题'], [INVITATION.href, 'megaphone', INVITATION.name], ['/challenge/#write', 'pencil', '交一道挑战赛问题'], ['/projects/new', 'flask-conical', '开一个项目'], ['/recruits/new', 'person-add', '发一条招募'], ['/orgs/new', 'gate', '建一个团队'], ['/connect', 'agent', '接入智能体']]
const THEMES = [['system', 'device-desktop', '跟随系统'], ['light', 'sun', '浅色'], ['dark', 'moon', '深色']]
// 同一类的页在哪里都是同一个图标
export const PIC: Record<string, string> = { '': 'home', home: 'home', inbox: 'inbox', problems: 'planet', progress: 'chart', activities: 'trophy', work: 'layout-dashboard', plaza: 'messages-square', recruits: 'person-add', orgs: 'gate', resources: 'layers', projects: 'flask-conical', agents: 'agent',
  teams: 'users', outcomes: 'badge-check', meets: 'calendar-days', people: 'user-round', chat: 'messages-square', tasks: 'list-checks', files: 'folder', routes: 'route', checks: 'shield-check', results: 'trophy', sent: 'inbox', review: 'scale', settings: 'sliders',
  manage: 'layout-dashboard', call: 'megaphone', units: 'gate', run: 'server', dm: 'mail' }

// ---- 画出来 ------------------------------------------------------------------------
// nav：全站的哪一项。at：在哪样东西里（pins.ts 的 key），sect：它的哪一页，pages：它有哪几页。院系、团队、项目的几页在上面查，别的由页面给
export type Nav = { nav?: string; at?: string; kind?: string; sect?: string; pages?: Tab[] }
export const inSpace = (s: Pick<Space, 'name' | 'kind'>) => ({ at: `space:${s.name}`, kind: s.kind })
// 我的智能体：它的概况，和它说话的地方
export const inAgent = (name: string, sect = '') => ({ nav: 'agents', at: `agent:${name}`, sect, pages: [['', `/${name}`, '概况', undefined, undefined, 'agent'], ['talk', `/messages/${name}`, '对话', undefined, undefined, 'message-square']] as Tab[] })
const top99 = (n: number) => (n > 99 ? '99+' : n)
const NEWS = html`<i class="side-dot" title="有新动静"></i>`
const item = (on: boolean, href: string, pic: string, label: string, n = 0, fresh = false, say = '') => html`<a class="side-item" href="${href}"${on ? raw(' aria-current="page"') : ''}${say ? html` data-say="${say}"` : ''}>${icon(pic, '', 20)}<span>${label}</span>${n ? html`<b class="side-count">${top99(n)}</b>` : fresh ? NEWS : ''}</a>`
const group = (label: string, rows: unknown) => html`<div class="side-group">${label ? html`<p class="side-label">${label}</p>` : ''}${rows}</div>`
// 栏目那一排末尾的小钮：把这样东西固定到左边，这一排就搬进侧栏；在侧栏里再点一下，又回到页面上
export const pinIt = (key: string, on = true) => html`<form class="pin-it" method="post" action="/pins"><input type="hidden" name="item" value="${key}"><button name="on" value="${on ? 1 : 0}" aria-label="${on ? '固定到左边' : '从左边拿下来'}" title="${on ? '固定到左边' : '从左边拿下来'}">${icon(on ? 'pin' : 'pin-off', '', 15)}${on ? html`<span>固定</span>` : ''}</button></form>`

// 左边的每样东西亮什么：数是等我去办、去看的（管理的事、智能体在问我、广场里回了我），点是有新动静，绿点是我的智能体正在工作
export async function signsOf(u: User) {
  const [due, plaza, asks, busy, fresh] = await Promise.all([pendingOf(u), waitingIn(u).catch(() => 0), openLeaves(u), all<{ name: string }>("SELECT DISTINCT x.name FROM agent_sessions a JOIN users x ON x.id = a.user_id WHERE x.owner_id = ? AND a.state = 'working' AND a.at > ?", u.id, Date.now() - LIVE), freshOf(u)])
  const n = new Map([['plaza', plaza], ...[...due].map(([k, v]): [string, number] => [`space:${k}`, v])])
  for (const q of asks) n.set(`agent:${q.agent}`, (n.get(`agent:${q.agent}`) ?? 0) + 1)
  return { due, plaza, n, fresh, busy: new Set(busy.map(b => `agent:${b.name}`)) }
}
export const railList = (rail: Pin[], here: string, { n: num, fresh, busy }: Awaited<ReturnType<typeof signsOf>>) => html`${rail.map(p => {
  const n = num.get(p.key), live = busy.has(p.key), news = fresh.has(p.key) && p.key !== here, says = n ? `${n} 件等你` : live ? '正在工作' : news ? '有新动静' : ''
  return html`<a class="rail-item" href="${p.href}" data-key="${p.key}" aria-label="${p.name}${says && `，${says}`}" data-tip="${p.name} · ${says || p.sort.split(' · ')[0]}"${p.key === here ? raw(' aria-current="true"') : ''}>${p.pic(40)}<small>${p.short}</small>${n ? html`<b class="side-count">${top99(n)}</b>` : live ? html`<i class="side-dot live"></i>` : news ? NEWS : ''}</a>`
})}`
// 我在这里是什么身份
async function aboutOf(u: User, head?: Space) {
  if (core.isAdmin(u)) return '校级管理员'
  const short = (id: string) => unitOf(id)?.short ?? ''
  if (head) return `${short(head.unit)}负责人`
  const [x] = await affiliationsOf(u.id)
  return x ? [short(x.unit), x.role].filter(Boolean).join(' · ') : await isCampus(u) ? '清华校内' : '校外合作者'
}
export async function sidebar(c: Ctx, u: User, o: Nav, q: string, theme: string): Promise<{ html: Html; inbox: number; sect: boolean }> {
  const admin = core.isAdmin(u)
  const [{ rail, own }, inbox, signs, shown, agents] = await Promise.all([railOf(u), unseenOf(u).catch(() => 0), signsOf(u), shownNames([u.name]), ownedAgents(u)])
  const mac = /Mac|iPhone|iPad/.test(c.req.headers['user-agent'] ?? ''), { due, plaza } = signs, here = rail.find(p => p.key === o.at), head = own.find(s => s.kind === 'unit' && due.has(s.name)), manages = admin || !!head
  // 没固定在左边的东西，侧栏还是全站的，亮着它所属的那一项
  const nav = o.nav ?? (o.at?.startsWith('space:') ? (own.some(s => s.kind === 'project' && `space:${s.name}` === o.at) ? 'projects' : 'orgs') : ''), joint = trying(c, 'plaza') === 'one', to = (k: string, l: string, n = 0) => item(nav === k || (joint && k === 'plaza' && nav === 'recruits'), k === 'home' ? '/' : `/${k}`, PIC[k], l, n, false, HELP[k].say)
  const site = () => html`${group('', [to('home', '首页'), to('inbox', '收件箱', inbox)])}${group('开放科学', OPEN.map(([k, l]) => to(k, l)))}${group('社区', [to('plaza', '交流广场', plaza), joint ? '' : to('recruits', '招募与合作'), to('orgs', '院系与团队')])}
    ${group('', [own.some(s => s.kind === 'project') || !manages || nav === 'projects' ? to('projects', '我的项目') : '', agents.length || !manages || nav === 'agents' ? to('agents', '我的智能体') : '', to('resources', '科研资源')])}
    ${admin ? group('全校管理', adminPages(u).map(([k, l]) => item(nav === 'admin' && k === o.sect, `/admin${k && `/${k}`}`, PIC[k || 'manage'], l, k ? 0 : due.get('')))) : ''}`
  // 选中的那样东西：它自己的几页，负责人多一组管理
  const inside = async (p: Pin) => { const s = p.space, v = s && await viewOf(c, s), pages = v ? (await tabsOf(v)).filter(t => !t[4]) : o.pages ?? []
    return html`${group('', [pages.map(([k, href, l, n, end, pic]) => item(k === (o.sect ?? ''), href, pic ?? PIC[k], l, end ? n : 0, k === 'chat' && !!s && signs.fresh.has(p.key))), s?.kind === 'project' && v?.lead ? item(o.sect === 'settings', `/${s.name}?tab=settings`, PIC.settings, '设置') : ''])}
      ${s && s.kind !== 'project' && v?.lead ? group('管理', OFFICE.map(([k, l]) => item(k === o.sect, `/${s.name}?tab=${k}`, PIC[k], l, k === 'manage' ? due.get(s.name) : 0))) : ''}` }
  if (here?.key.startsWith('problem:')) await looked(u, here.key)
  return { inbox, sect: !!here || nav === 'admin', html: html`<aside class="sidebar" aria-label="导航"><nav class="rail" aria-label="固定的地方"><a class="rail-mark" href="/" aria-label="${SITE}首页" data-tip="全校的问题、进展和人"${here ? '' : raw(' aria-current="true"')}><img class="on-light" src="/static/brand/mark-24.svg" alt="" width="26" height="26"><img class="on-dark" src="/static/brand/mark-24-reverse.svg" alt="" width="26" height="26"><small>全校</small>${here && (inbox || plaza || due.get('')) ? NEWS : ''}</a>
      <div class="rail-list">${railList(rail, here?.key ?? '', signs)}</div>
      <details class="menu rail-add" data-picker><summary class="rail-item" aria-label="固定到左边" data-tip="把常用的固定在这里"><i class="slot">${icon('plus', '', 18)}</i><small>固定</small></summary><div class="menu-pop picker"><form class="find" action="/pins">${icon('search', '', 17)}<input type="search" name="q" placeholder="院系、团队、项目、问题、征集、竞赛" aria-label="找一样东西固定到左边" autocomplete="off"></form><div class="pin-list"><a class="act" href="/pins">打开列表</a></div></div></details>
      <span class="rail-end"><a class="rail-item rail-find" href="/search" aria-label="搜索" data-tip="搜索">${icon('search')}</a>${helpMenu(helpFor(nav, o.at, o.kind), tourOf({ own: rail[0]?.name, admin, head: !!head, mac }))}<button class="rail-item" type="button" data-fold aria-label="收起或展开" data-tip="收起或展开">${icon('nav-fold')}</button>
        <details class="menu rail-me"><summary aria-label="账号" data-tip="${shown(u.name)}">${avatar(u.name, 34)}</summary><div class="menu-pop up"><div class="menu-head">${avatar(u.name, 38)}<span><b>${shown(u.name)}</b><small>${await aboutOf(u, head)}</small></span></div>
          <div class="menu-group"><a href="/${u.name}">${icon('person')}<span>我的公开主页</span></a><a href="/settings">${icon('sliders')}<span>设置</span></a></div>
          <div class="menu-group seg" role="group" aria-label="外观">${THEMES.map(([k, i, l]) => html`<button type="button" data-theme-set="${k}" aria-pressed="${String((theme || 'system') === k)}" title="${l}">${icon(i)}<span class="sr">${l}</span></button>`)}</div>
          <form class="menu-group" method="post" action="/logout"><button type="submit">${icon('log-out')}<span>退出登录</span></button></form></div></details></span></nav>
    <div class="side-panel">${here ? html`<div class="side-top named"><div class="grow"><a class="side-name" href="${here.href}">${here.name}</a><small>${here.space?.kind === 'project' ? SEES[here.space.sees] : here.sort}</small></div>${pinIt(here.key, false)}</div>` : html`<div class="side-top"><a class="word" href="/" aria-label="${SITE}首页"><img class="on-light" src="/static/brand/word.svg" alt="${SITE}" width="99" height="24"><img class="on-dark" src="/static/brand/word-reverse.svg" alt="" aria-hidden="true" width="99" height="24"></a></div>`}
      <div class="side-do"><details class="menu side-new"><summary>${icon('plus', '', 18)}<span>新建</span></summary><div class="menu-pop left"><div class="menu-group">${NEW.map(([href, i, l]) => html`<a href="${href}">${icon(i, '', 18)}${l}</a>`)}</div></div></details>
        <form class="find" action="/search" role="search">${icon('search', '', 17)}<input type="search" name="q" value="${q}" placeholder="搜索" aria-label="搜索问题、院系、团队、成员、项目"><kbd>${mac ? '⌘K' : 'Ctrl K'}</kbd></form></div>
      <nav class="side-nav" aria-label="这里有什么">${here ? await inside(here) : site()}</nav></div></aside>` }
}
