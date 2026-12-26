// 组织与项目：清华大学、院系、团队（科协、课题组、实验室…）、项目。每一个在内核里都是一个组织（成员、仓库、权限由 swarmforge 管），
// 这里记它是哪一种、谁看得到、怎么进、谁以什么职责代表它。
//
// 项目有自己的成员名单：校外合作者只进这个项目，不必进课题组；课题组的人也不会因为在组里就看到所有项目。
// 「所属组织可看」「清华校内」由内核的 org_readers 实现（swarmforge core.ts readable）：能看，能在自己的分支上提建议，进不了群聊，也不能替项目拿主意。
import { randomBytes } from 'node:crypto'
import { pinyin } from 'pinyin-pro'
import * as core from './core.ts'
import { fail, HttpError, type Repo, type User } from './core.ts'
import { commitFiles } from './commit.ts'
import { all, one, run } from './db.ts'
import { isOperator, named, operator, SAST, sastOf, school, settle, unitOrg } from './house.ts'
import { isGit } from '#forge/serve.ts'
import type { Ctx } from './http.ts'
import { pictureIn } from './image-header.ts'
import { bringIn, problemById, UNNAMED, type Problem } from './library.ts'
import { affiliationsOf, isCampus, setAffiliations, UNITS, unitOf } from './people.ts'
import { invite, roomToStart } from './space-limits.ts'
import { settled, tell } from './tells.ts'

type Param = string | number | null
export type Kind = 'school' | 'unit' | 'team' | 'project'
export type Sees = 'members' | 'team' | 'campus' | 'public'
export type Door = 'campus' | 'ask' | 'invite'
export type Space = {
  org_id: number; name: string; kind: Kind; form: string; title: string; line: string; about: string; unit: string
  parent_id: number | null; parent: string | null; parent_title: string | null; sees: Sees; door: Door; contact: string; link: string; cover: string; mark: string; pin: string; repo_id: number | null
  state: 'active' | 'done' | 'archived'; certified_at: number | null; created_by: number | null; created_at: number
}
export const FORMS = [SAST, '课题组', '实验室', '研究中心', '跨学科团队', '学生社团', '学习小组']
// 顶着正式名称的，要有人核对过；自己凑起来的小组不用
export const official = (s: Pick<Space, 'kind' | 'form'>) => s.kind === 'team' && FORMS.indexOf(s.form) < 4
export const SEES: Record<Sees, string> = { members: '仅成员', team: '所属组织可看', campus: '清华校内', public: '公开' }
export const DOORS: Record<Door, string> = { campus: '校内的人直接加入', ask: '先申请，负责人同意后加入', invite: '只能凭邀请加入' }
export const STATES: Record<Space['state'], string> = { active: '进行中', done: '已完成', archived: '已归档' }
const COLS = `SELECT s.*, u.name, p.name AS parent, ps.title AS parent_title FROM spaces s JOIN users u ON u.id = s.org_id
  LEFT JOIN users p ON p.id = s.parent_id LEFT JOIN spaces ps ON ps.org_id = s.parent_id`
export const spaces = (where: string, ...p: Param[]) => all<Space>(`${COLS} ${where}`, ...p)
export const spaceByName = (name: string) => one<Space>(`${COLS} WHERE lower(u.name) = lower(?)`, name)
export const spaceById = (id: number) => one<Space>(`${COLS} WHERE s.org_id = ?`, id)
export const orgOf = async (s: Pick<Space, 'org_id'>) => (await core.userById(s.org_id))!

// 院系和它的学生科协不等人来：没人来之前页面就在，org_id 是 0。
const blank = (name: string, o: Partial<Space>): Space => ({ org_id: 0, name, kind: 'team', form: '', title: '', line: '', about: '', unit: '', parent_id: null, parent: null, parent_title: null, sees: 'public', door: 'campus', contact: '', link: '', cover: '', mark: '', pin: '', repo_id: null, state: 'active', certified_at: null, created_by: null, created_at: 0, ...o })
const waiting = new Map<string, Space>(UNITS.flatMap(u => [[u.id, blank(u.id, { kind: 'unit', form: '院系', title: u.name, unit: u.id, certified_at: 1 })], [sastOf(u.id), blank(sastOf(u.id), { form: SAST, title: `${u.short}${SAST}`, unit: u.id })]] as [string, Space][]))
export const placeOf = async (name: string) => await spaceByName(name) ?? waiting.get(name.toLowerCase())
// 院系真要用的时候把它建起来
export async function ensure(s: Space): Promise<Space> {
  if (!s.org_id && s.kind === 'unit') await unitOrg(s.unit)
  return s.org_id ? s : (await spaceByName(s.name))!
}

// ---- 谁看得到 ---------------------------------------------------------------------
// 学校、院系和团队都有对外的主页；项目看它自己的设置。被邀请的人在接受之前能看到邀请自己的是什么。
export async function sees(u: User | null | undefined, s: Pick<Space, 'org_id' | 'kind' | 'sees' | 'parent_id'>) {
  if (s.kind !== 'project' || s.sees === 'public') return true
  if (!u) return false
  if (await core.roleIn(u, s.org_id)) return true
  if (s.sees === 'campus' && await isCampus(u)) return true
  if (s.sees === 'team' && s.parent_id && await core.roleIn(u, s.parent_id)) return true
  const p = u.kind === 'agent' ? u.owner_id : u.id
  return !!await one("SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND state = 'invited'", s.org_id, p)
}
// 同一条规则写成 SQL，给列表用：s 是 spaces。
export async function visible(u: User | null | undefined): Promise<[string, Param[]]> {
  if (!u) return ["(s.kind <> 'project' OR s.sees = 'public')", []]
  // 校级管理员也一样：没公开、自己又不在里面的项目，打不开，名单、搜索和动态里也没有
  const p = u.kind === 'agent' ? u.owner_id ?? 0 : u.id
  return [`(s.kind <> 'project' OR s.sees = 'public'${await isCampus(u) ? " OR s.sees = 'campus'" : ''} OR EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = ? AND m.state IN ('active', 'invited') AND (m.org_id = s.org_id OR (s.sees = 'team' AND m.org_id = s.parent_id AND m.state = 'active'))))`, [p]]
}
// 每个请求先过这里（server.ts）：地址里写着一个看不到的项目，页面、接口、群聊和文件一律答「没有」。
export async function projectGate(c: Ctx) {
  // 团队、项目和仓库都从页面建：接口建出来的没有主页，也没有人核对
  if (c.req.method === 'POST' && /^\/api(\/v3)?\/orgs$/.test(c.url.pathname)) fail(403, `A team is started by a person: ${c.origin}/orgs/new.`)
  if (c.req.method === 'POST' && /^\/api(\/v3)?\/(user|orgs\/[^/]+)\/repos$/.test(c.url.pathname)) fail(403, `A repository here belongs to a project or a problem: your person starts a project at ${c.origin}/projects/new, and you work on a branch of it.`)
  if (!c.user && isGit(c.url.pathname)) return // git 第一次来不带密钥，要回 401 它才去取；内核先问是谁再查名字，答复里看不出有没有这个项目
  const name = c.p.space ?? c.p.org ?? c.p.owner
  if (c.p.org && /^\/spaces\/[^/]+\/join$/.test(c.url.pathname)) return // 凭链接来的人还看不到项目：由链接本身来认（team-invite-links.ts）
  const s = name && await spaceByName(name)
  if (!s) return
  if (!await sees(c.user, s)) fail(404, 'Page not found.')
  const path = c.url.pathname
  if ((s.kind === 'unit' || s.kind === 'school') && path.startsWith('/api/spaces/')) fail(404, 'A department has a page and its people, no group chat, files or context: work in a project or a team.')
  if (/^\/api(\/v3)?\/orgs\/[^/]+\/member/.test(path) && c.req.method === 'GET' && !await seesPeople(c.user, s)) fail(403, 'Only its members may list who is in it.')
}

// ---- 建立 -------------------------------------------------------------------------
// 地址用的短名：从中文名取拼音，括号里的不算，重名就加数字。
export async function slugFor(title: string, given = '') {
  const base = (given || pinyin(title.replace(/（[^）]*）|\([^)]*\)/g, '') || title, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('-')).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'space'
  if (given) return base
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`
    if (!await core.userByName(name) && !core.RESERVED.has(name)) return name
  }
}
const text = (v: string | null | undefined, max: number) => (v ?? '').trim().slice(0, max)
type Basics = { title: string; name?: string; line?: string; about?: string; unit?: string; cover?: string }
async function start(u: User, o: Basics, bio: string) {
  const title = text(o.title, 60)
  if ([...title].length < 2) fail(422, '名称至少两个字。')
  if (!isOperator(u)) await roomToStart(u)
  const org = await core.createOrg(u, await slugFor(title, o.name), bio)
  await run('INSERT INTO team_groups (org_id, repo_id, name, creator_id, created_at) VALUES (?, NULL, ?, ?, ?)', org.id, '全体', u.id, Date.now()) // 建好就能说话，智能体也找得到
  return { title, org }
}
async function team(u: User, o: Basics & { form?: string; door?: Door }, certified: boolean) {
  const form = FORMS.includes(o.form ?? '') ? o.form! : '跨学科团队', unit = unitOf(o.unit)?.id ?? ''
  const { title, org } = await start(u, o, text(o.line, 200))
  await run(`INSERT INTO spaces (org_id, kind, form, title, line, about, unit, cover, sees, door, certified_at, created_by, created_at) VALUES (?, 'team', ?, ?, ?, ?, ?, ?, 'public', ?, ?, ?, ?)`,
    org.id, form, title, text(o.line, 200), text(o.about, 20_000), unit, o.cover ?? '', o.door && o.door in DOORS ? o.door : 'ask', certified ? Date.now() : null, u.id, Date.now())
  if (o.door === 'invite') await core.updateOrg(u, org, { ask: 'invitation' })
  return (await spaceById(org.id))!
}
// 校内的人都能建团队，建好就能用。用了课题组、科协这类正式名称的，标着「待核对」，等本院系的负责人或校级管理员核对；本来就由负责人建的不用等。
export async function createTeam(u: User, o: Basics & { form?: string; door?: Door }) {
  if (!await isCampus(u) && !core.isAdmin(u)) fail(403, '建团队需要校内身份。校外合作者可以由项目负责人邀请进项目。')
  if (o.form === SAST && unitOf(o.unit)) fail(422, `${unitOf(o.unit)!.short}${SAST}已经有主页了，请到那里认领。`)
  const s = await team(u, o, core.isAdmin(u) || await leadsUnit(u, o.unit ?? ''))
  if (official(s) && !s.certified_at) await tell(await checkers(s), u, `建了${s.form}「${s.title}」，请核对名称`, `/${s.name}`)
  return s
}
export const REPO = 'research' // 项目主仓库的名字：每个项目都是 /<项目>/research
export async function createProject(u: User, o: Basics & { parent?: Space | null; sees?: string; problem?: Problem; people?: string[] }) {
  const parent = o.parent ?? null
  if (parent && (parent.kind === 'project' || parent.kind === 'school' || !await core.roleIn(u, parent.org_id))) fail(403, '只有这个组织的成员能在它名下建项目。')
  if (!parent && !await isCampus(u) && !core.isAdmin(u)) fail(403, '建个人项目需要校内身份。校外合作者可以由项目负责人邀请进项目。')
  if (o.problem && (!o.problem.repo_id || !await core.canRead(u, (await core.repoById(o.problem.repo_id))!))) fail(422, '这个问题还没有开放，不能从它开始。')
  const see = (o.sees ?? 'members') as Sees
  if (!(see in SEES) || (see === 'team' && !parent)) fail(422, '请选择谁能看到这个项目。')
  // 内核的组织简介谁都读得到，所以不公开的项目那里不写
  const { title, org } = await start(u, o, ''), open = see === 'public', line = text(o.line, 200)
  if (!open) await core.setPrivate(u, (await core.repoByName(org.name, org.name))!, true)
  const repo = await core.createRepo(org, REPO, open ? title : '', false, { by: u, private: !open })
  await run(`INSERT INTO spaces (org_id, kind, title, line, about, unit, parent_id, sees, door, cover, repo_id, created_by, created_at) VALUES (?, 'project', ?, ?, ?, ?, ?, ?, 'ask', ?, ?, ?, ?)`,
    org.id, title, line, text(o.about, 20_000), unitOf(o.unit)?.id ?? parent?.unit ?? '', parent?.org_id ?? null, see, o.cover ?? o.problem?.cover ?? '', repo.id, u.id, Date.now())
  await readers(org.id, see, parent?.org_id ?? null)
  const s = (await spaceById(org.id))!
  // 从一个问题开始的，把它的资料和检验带进来；否则给一页空白的说明和约定
  if (o.problem) await bringIn(u, s, repo, o.problem)
  else await commitFiles(u, repo, 'main', [
    { path: 'README.md', content: `# ${title}\n\n${line || '一句话说清这个项目要弄明白什么。'}\n\n## 要回答的问题\n\n## 现在知道的\n\n## 怎样算做成\n` }, { path: 'AGENTS.md', content: AGENTS }], '建立项目')
  for (const name of o.people ?? []) await invite(u, org, name, 'member').catch(e => { if (!(e instanceof HttpError)) throw e })
  return s
}
const AGENTS = `# 在这个项目里工作

- 一个任务一条路线：\`routes/<分支名>/\`，开头写清接的是哪个任务。
- 每个结论都写出处：哪个文件、哪次计算、哪篇文献。没有核对过的写「未核对」。
- 失败的尝试也留下，写清试了什么、为什么不行。
- 原始数据不改；处理数据的脚本和它的结果一起提交。
- 项目里的内容不对外。要公开的由项目负责人从「成果」里挑。
`
async function readers(org: number, see: Sees, parent: number | null) {
  await run('DELETE FROM org_readers WHERE org_id = ?', org)
  const reader = see === 'team' ? parent : see === 'campus' ? (await school()).id : null
  if (reader) await run('INSERT INTO org_readers (org_id, reader_id) VALUES (?, ?)', org, reader)
}

// ---- 负责人和职责 -------------------------------------------------------------------
export const leads = async (u: User | null | undefined, s: Pick<Space, 'org_id'>) => !!s.org_id && u?.kind === 'human' && await core.roleIn(u, s.org_id) === 'admin'
export const leadsUnit = async (u: User, unit: string) => u.kind === 'human' && !!unit && !!await one(`SELECT 1 FROM org_members m JOIN spaces s ON s.org_id = m.org_id WHERE s.kind = 'unit' AND s.unit = ? AND m.user_id = ? AND m.role = 'admin' AND m.state = 'active'`, unit, u.id)
// 校级管理员：环境变量 ADMINS 里写的，加上他们在网页上点名请来的（清华大学这个组织的负责人，要有一条 duties，接口加不进来）。
// 内核要当场答得出谁是管理员，所以名单放在内存里：开站时、每次变动后读一遍，另外每分钟读一遍，好让别的进程也跟上（server.ts）
export const readAdmins = async () => core.joinAdmins((await all<{ name: string }>("SELECT u.name FROM duties d JOIN spaces s ON s.org_id = d.org_id AND s.kind = 'school' JOIN org_members m ON m.org_id = d.org_id AND m.user_id = d.user_id AND m.role = 'admin' AND m.state = 'active' JOIN users u ON u.id = d.user_id")).map(x => x.name))
export type Lead = { user_id: number; login: string; duty: string; by: string | null; created_at: number | null }
export const leadsOf = async (s: Pick<Space, 'org_id'>) => s.org_id ? await all<Lead>(`SELECT m.user_id, u.name AS login, COALESCE(d.duty, '') AS duty, b.name AS by, d.created_at FROM org_members m JOIN users u ON u.id = m.user_id
  LEFT JOIN duties d ON d.org_id = m.org_id AND d.user_id = m.user_id LEFT JOIN users b ON b.id = d.by_id WHERE m.org_id = ? AND m.role = 'admin' AND m.state = 'active' AND u.name <> ? ORDER BY m.at`, s.org_id, core.OPERATOR) : []
// 组织里的人（不算平台的操作员）
export const peopleOf = async (s: Pick<Space, 'org_id'>) => s.org_id ? (await core.membersOf(await orgOf(s))).filter(m => m.login !== core.OPERATOR) : []
// 成员名单给谁看：成员自己、平台；公开的项目谁都能看；院系的名单只给校内。别的人只看得到负责人和人数。
// 学校这一层等于全校登记过的人，不列名单。网页（roster）和接口（projectGate）用这同一条。
export async function seesPeople(u: User | null | undefined, s: Pick<Space, 'org_id' | 'kind' | 'sees'>) {
  if (s.kind === 'school') return core.isAdmin(u)
  return (s.kind === 'project' && s.sees === 'public') || !!u && ((s.kind !== 'project' && core.isAdmin(u)) || !!await core.roleIn(u, s.org_id) || (s.kind === 'unit' && await isCampus(u)))
}
export async function roster(u: User | null | undefined, s: Pick<Space, 'org_id' | 'kind' | 'sees'>) {
  const total = s.org_id ? Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM org_members m JOIN users x ON x.id = m.user_id WHERE m.org_id = ? AND m.state = 'active' AND x.name <> ?", s.org_id, core.OPERATOR))!.n) : 0
  const all = s.kind === 'school' ? [] : await peopleOf(s)
  return { total, people: await seesPeople(u, s) ? all : all.filter(m => m.role === 'admin') }
}
// 谁能替它点头：院系看现任负责人，团队看所在院系的负责人；平台都能。
export const mayCheck = async (u: User | null | undefined, s: Space) => !!u && u.kind === 'human' && (core.isAdmin(u) || (s.kind === 'unit' ? await leads(u, s) : s.kind === 'team' && await leadsUnit(u, s.unit)))
async function checkers(s: Space) {
  const unit = s.unit ? await spaceByName(s.unit) : undefined, near = unit ? await leadsOf(unit) : []
  return near.length ? near.map(x => x.user_id) : (await core.admins()).map(a => a.id)
}
// 把人放进组织：由组织现有的一位负责人出面（院系是平台的操作员）
async function enrol(s: Space, u: User, role: 'admin' | 'member') {
  const org = await orgOf(s), host = (await core.membersOf(org)).find(m => m.role === 'admin')!, m = await core.membership(org, u)
  if (m?.state === 'invited') await core.acceptInvitation(u, org)
  else if (!m) await run("INSERT INTO org_members (org_id, user_id, role, state, note, by_id, at) VALUES (?, ?, 'member', 'asked', '', ?, ?)", org.id, u.id, u.id, Date.now())
  await core.setMembership((await core.userById(host.user_id))!, org, u.name, role)
}
const giveDuty = (s: Space, u: User, duty: string, by: User | null) => run('INSERT INTO duties (org_id, user_id, duty, by_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (org_id, user_id) DO UPDATE SET duty = excluded.duty, by_id = excluded.by_id, created_at = excluded.created_at', s.org_id, u.id, text(duty, 20) || '负责人', by?.id ?? null, Date.now())
async function putInCharge(s: Space, u: User, duty: string, by: User | null) {
  await enrol(s, u, 'admin')
  await giveDuty(s, u, duty, by)
  if (s.kind === 'school') await readAdmins()
}
export async function setLead(u: User, s: Space, login: string, duty: string) {
  if (!await leads(u, s) && !core.isAdmin(u)) fail(403, '由现任负责人决定。')
  const p = await core.userByName(login)
  if (p?.kind !== 'human') return fail(404, `没有用户「${login}」。`)
  await putInCharge(s, p, duty, u)
  await tell([p.id], u, `请你一起负责「${s.title}」`, `/${s.name}`)
}
// 换届、换岗：交出去以后还是成员，资料和记录都留在组织里
// empty：核对的人把认错的那位请下来，位置可以先空着，由平台占住，等对的人来（院系本来就由平台占着）
export async function stepDown(u: User, s: Space, empty = false) {
  if (!await leads(u, s)) fail(403, '你不是这里的负责人。')
  if (s.kind !== 'unit' && s.kind !== 'school' && (await leadsOf(s)).length < 2) {
    if (!empty) fail(422, '先请一位新的负责人，再把自己换下来。')
    const by = await operator()
    await run("INSERT INTO org_members (org_id, user_id, role, state, by_id, at) VALUES (?, ?, 'admin', 'active', ?, ?) ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'admin', state = 'active'", s.org_id, by.id, by.id, Date.now())
  }
  const next = (await leadsOf(s)).filter(x => x.user_id !== u.id).at(-1), to = next && await core.userById(next.user_id)
  // 名下只有我一个人管的项目，一并交给接手的人；我自己照样在里面
  for (const p of to ? await aloneIn(u, s) : []) { await putInCharge(p, to!, '负责人', u); await tell([to!.id], u, `把「${p.title}」也交给你负责`, `/${p.name}`) }
  await run("UPDATE org_members SET role = 'member' WHERE org_id = ? AND user_id = ?", s.org_id, u.id)
  await run('DELETE FROM duties WHERE org_id = ? AND user_id = ?', s.org_id, u.id)
  // 他替别的院系、团队开好还没人用的邀请，也交给接手的人，发出去的链接照样能用；请人来管这里的那几条就作废（acceptPass）
  const heir = to?.id ?? (s.kind === 'school' ? (await core.admins()).find(a => a.id !== u.id)?.id : undefined)
  if (heir) await run('UPDATE passes SET by_id = ? WHERE by_id = ? AND used_at IS NULL AND name <> ?', heir, u.id, s.name)
  if (s.kind === 'school') await readAdmins()
}
// 这个组织名下、只有我一个负责人的项目
export const aloneIn = (u: User, s: Pick<Space, 'org_id'>) => spaces(`WHERE s.parent_id = ? AND s.kind = 'project' AND EXISTS (SELECT 1 FROM org_members m WHERE m.org_id = s.org_id AND m.user_id = ? AND m.role = 'admin' AND m.state = 'active') AND NOT EXISTS (SELECT 1 FROM org_members m JOIN users x ON x.id = m.user_id WHERE m.org_id = s.org_id AND m.user_id <> ? AND m.role = 'admin' AND m.state = 'active' AND x.name <> '${core.OPERATOR}')`, s.org_id, u.id, u.id)
export async function renameDuty(u: User, s: Space, duty: string) {
  if (!await leads(u, s)) fail(403, '你不是这里的负责人。')
  if (text(duty, 20).length < 2) fail(422, '写一下你的职责，例如教务、科研秘书、主席。')
  await run('INSERT INTO duties (org_id, user_id, duty, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (org_id, user_id) DO UPDATE SET duty = excluded.duty', s.org_id, u.id, text(duty, 20), Date.now())
}

// 点名邀请：链接给一个人，用一次。请来负责的，由能核对名称的人发出时，名称也算核对过；请来做成员的（role 是 member），校外的人也能用。
export type Pass = { code: string; name: string; unit: string; form: string; title: string; to_name: string; duty: string; role: 'admin' | 'member'; by_id: number | null; by: string | null; created_at: number; opened_at: number | null; used_by: number | null; used_at: number | null; login: string | null }
const PASS = 'SELECT p.*, b.name AS by, x.name AS login FROM passes p LEFT JOIN users b ON b.id = p.by_id LEFT JOIN users x ON x.id = p.used_by'
export const passesWhere = (where: string, ...p: Param[]) => all<Pass>(`${PASS} WHERE ${where}`, ...p)
export const passBy = async (code: string) => (/^[\w-]{12,40}$/.test(code) ? (await passesWhere('p.code = ?', code))[0] : undefined)
export const PASS_MS = 60 * 864e5
export const passLive = (p: Pass) => !p.used_at && p.created_at > Date.now() - PASS_MS
// 平台可以邀请任何组织的负责人；院系的负责人可以邀请本院系的；团队的负责人可以邀请自己团队的
const mayInvite = async (u: User, s: Space | undefined, unit: string) => core.isAdmin(u) || !!(s && await leads(u, s)) || await leadsUnit(u, unit)
export async function sendPass(u: User, o: { name?: string; unit?: string; form?: string; title?: string; to_name?: string; duty?: string }) {
  const s = o.name ? await placeOf(o.name) : undefined, unit = s?.unit ?? unitOf(o.unit)?.id ?? '', form = s ? (s.kind === 'unit' ? '' : s.form) : FORMS.includes(o.form ?? '') ? o.form! : fail(422, '请选择是哪种团队。')
  const title = s?.title ?? text(o.title, 60)
  if ([...title].length < 2) fail(422, '写上团队的名称。')
  if (!await mayInvite(u, s, unit)) fail(403, '只能邀请自己负责的院系或团队里的负责人。')
  const code = randomBytes(12).toString('base64url')
  await run('INSERT INTO passes (code, name, unit, form, title, to_name, duty, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', code, s?.name ?? await slugFor(title), unit, form, title, text(o.to_name, 30), text(o.duty, 20), u.id, Date.now())
  return code
}
export const sawPass = (p: Pass) => run('UPDATE passes SET opened_at = ? WHERE code = ? AND opened_at IS NULL', Date.now(), p.code)
// 按姓名或邮箱请人进来，站上还没有这个人：给 TA 一条自己的链接，不用把谁都能进的那条发出去
export async function sendSeat(u: User, s: Space, to: string) {
  if (s.kind !== 'project' && s.kind !== 'team') fail(422, '用清华邮箱登录就能加入，不用邀请。')
  if (!await leads(u, s)) fail(403, '由负责人邀请。')
  const code = randomBytes(12).toString('base64url')
  await run("INSERT INTO passes (code, name, unit, form, title, to_name, role, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'member', ?, ?)", code, s.name, s.unit, s.form, s.title, text(to, 80), u.id, Date.now())
  return code
}
export const dropPass = async (u: User, p: Pass) => { if (p.by_id !== u.id && !core.isAdmin(u)) fail(403, '由发出邀请的人撤回。'); await run('DELETE FROM passes WHERE code = ? AND used_at IS NULL', p.code) }
export async function acceptPass(u: User, p: Pass, duty: string) {
  const seat = p.role === 'member'
  if (!seat && !await isCampus(u)) fail(403, '接受邀请需要校内身份，请先绑定清华邮箱。')
  if (!passLive(p)) fail(409, p.used_at ? '这个邀请已经用过了。' : '这个邀请已经过期，请邀请你的人再发一个。')
  const by = p.by_id ? (await core.userById(p.by_id)) ?? null : null, there = await placeOf(p.name)
  // 开链接的人已经不能请人了（换届、被换下），他早先开的也不算数：不然他自己点开就又回来了
  if (!by || by.suspended || !(seat ? there && await leads(by, there) : await mayInvite(by, there, p.unit))) fail(409, '请你的人现在不负责这里了，请现任负责人再发一个。')
  // 一条只给一个人：先占住再办，两个人同时点也只有一个办成
  if (!(await run('UPDATE passes SET used_by = ?, used_at = ? WHERE code = ? AND used_at IS NULL', u.id, Date.now(), p.code)).changes) fail(409, '这个邀请已经用过了。')
  try {
    if (seat) {
      const s = there ?? fail(404, '这里已经不在了。')
      if (!await core.roleIn(u, s.org_id)) await enrol(s, u, 'member')
      await tell([by!.id], u, `接受了邀请，加入了「${s.title}」`, `/${s.name}?tab=people`)
      return s
    }
    const s = await take(u, there ?? blank(p.name, { title: p.title, unit: p.unit, form: p.form }), true)
    if (!await leads(u, s)) await putInCharge(s, u, duty || p.duty, by)
    else await giveDuty(s, u, duty || p.duty, by)
    // 换届也走这条链接：自己认领、名称还没核对过的，不因为交给下一任就算核对过
    if (!s.certified_at && await mayCheck(by!, s)) await run('UPDATE spaces SET certified_at = ? WHERE org_id = ?', Date.now(), s.org_id)
    await tell([by!.id], u, s.kind === 'school' ? '接受了邀请，和你一起管水木研智' : `接受了邀请，现在负责「${s.title}」`, s.kind === 'school' ? '/admin' : `/${s.name}`)
    return s
  } catch (e) { await run('UPDATE passes SET used_by = NULL, used_at = NULL WHERE code = ?', p.code); throw e }
}
// 还没人来的，第一个来的人把它建起来：院系由平台建，团队由来的这个人建
async function take(u: User, s: Space, certified: boolean) {
  if (s.org_id) return s
  if (s.kind === 'unit') return await ensure(s)
  const made = await named(s.name, () => team(u, s, certified))
  // 来看过、把它固定在左边的人，等的就是有人来
  await tell((await all<{ id: number }>('SELECT user_id AS id FROM pins WHERE item = ? AND kept = 1', `space:${s.name}`)).map(x => x.id), u, `认领了「${made.title}」，现在可以加入了`, `/${made.name}`)
  return made
}
const bidding = (s: Space, duty: string) => `申请负责「${s.title}」（${duty}）`
// 没有邀请、自己来的。科协这类团队当场就能用，标着「待核对」；院系要等平台或现任负责人答复，校内邮箱不等于能代表院系。
export async function askDuty(u: User, s: Space, duty: string, note: string): Promise<Space | null> {
  if (!await isCampus(u)) fail(403, '需要校内身份，请先绑定清华邮箱。')
  if (s.kind === 'school') fail(422, '校级管理员由现任的管理员邀请。')
  if (await leads(u, s)) fail(409, '你已经是这里的负责人。')
  if (text(duty, 20).length < 2) fail(422, '写一下你的职责，例如教务、科研秘书、主席。')
  if (!s.org_id && s.kind === 'team') {
    const made = await take(u, s, false)
    await giveDuty(made, u, duty, null)
    await tell(await checkers(made), u, `认领了「${made.title}」，请核对`, `/${made.name}`)
    return made
  }
  await run('INSERT INTO duty_asks (name, user_id, duty, note, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (name, user_id) DO UPDATE SET duty = excluded.duty, note = excluded.note, created_at = excluded.created_at', s.name, u.id, text(duty, 20), text(note, 500), Date.now())
  const near = s.org_id ? await leadsOf(s) : []
  await tell(near.length ? near.map(x => x.user_id) : await checkers(s), u, bidding(s, text(duty, 20)), `/${s.name}?tab=people`)
  return null
}
export type DutyAsk = { name: string; user_id: number; login: string; duty: string; note: string; created_at: number }
// 我递出去、还没有答复的：申请负责（写着职责），申请加入（职责空着）。谁来答复一起找出来，好知道能去问谁
export type Asked = { name: string; title: string; duty: string; at: number; by: string[]; school: boolean } // school：这里没有负责人，由校级管理员答复
export async function askedBy(u: User, name = ''): Promise<Asked[]> {
  const rows = await all<Omit<Asked, 'by' | 'school'>>(`SELECT * FROM (SELECT a.name, '' AS title, a.duty, a.created_at AS at FROM duty_asks a WHERE a.user_id = ? UNION ALL SELECT o.name, s.title, '', m.at FROM org_members m JOIN users o ON o.id = m.org_id JOIN spaces s ON s.org_id = m.org_id WHERE m.user_id = ? AND m.state = 'asked') x${name ? ' WHERE x.name = ?' : ''} ORDER BY x.at DESC`, u.id, u.id, ...(name ? [name] : []))
  return Promise.all(rows.map(async r => { const s = (await placeOf(r.name))!, near = await leadsOf(s); return { ...r, title: s.title, at: Number(r.at), by: near.length ? near.map(x => x.login) : (await core.admins()).map(a => a.name), school: !near.length } }))
}
export const dropAsk = async (u: User, s: Space) => { await run('DELETE FROM duty_asks WHERE name = ? AND user_id = ?', s.name, u.id); await run("DELETE FROM org_members WHERE org_id = ? AND user_id = ? AND state = 'asked'", s.org_id, u.id) }
export const dutyAsks = (where: string, ...p: Param[]) => all<DutyAsk>(`SELECT a.*, u.name AS login FROM duty_asks a JOIN users u ON u.id = a.user_id WHERE ${where} ORDER BY a.created_at`, ...p)
export async function answerDuty(u: User, s: Space, id: number, yes: boolean) {
  if (!await leads(u, s) && !await mayCheck(u, s)) fail(403, '由平台或现任负责人答复。')
  const x = (await dutyAsks('a.name = ? AND a.user_id = ?', s.name, id))[0] ?? fail(409, '这条申请已经处理过了。')
  if (yes) await putInCharge(await ensure(s), (await core.userById(id))!, x.duty, u)
  if (yes && s.org_id && !s.certified_at && await mayCheck(u, s)) await run('UPDATE spaces SET certified_at = ? WHERE org_id = ?', Date.now(), s.org_id) // 核对的人亲口同意的，不用再核对一遍
  await run('DELETE FROM duty_asks WHERE name = ? AND user_id = ?', s.name, id)
  await settled(bidding(s, x.duty), `/${s.name}?tab=people`, yes ? '，已同意' : '，没有同意')
  await tell([id], u, yes ? `同意你负责「${s.title}」` : `没有同意你负责「${s.title}」的申请`, `/${s.name}`)
}
// 核对团队的名称。没核对的一直能用，只是名字旁边标着。
export async function certify(u: User, s: Space) {
  if (!await mayCheck(u, s)) fail(403, '由所在院系的负责人或校级管理员核对。')
  await run('UPDATE spaces SET certified_at = ? WHERE org_id = ? AND certified_at IS NULL', Date.now(), s.org_id)
  await tell((await leadsOf(s)).map(x => x.user_id), u, `核对了「${s.title}」的名称`, `/${s.name}`)
}

// 核对的人说不是：科协的位置空出来，等对的人认领；别的团队不再挂在这个院系名下，自己照常用
export async function disown(u: User, s: Space) {
  if (!await mayCheck(u, s) || s.certified_at) fail(403, '由所在院系的负责人或校级管理员核对。')
  const heads = await leadsOf(s), sast = s.form === SAST
  if (sast) for (const h of heads) await stepDown((await core.userById(h.user_id))!, s, true)
  else await run("UPDATE spaces SET unit = '' WHERE org_id = ?", s.org_id)
  await tell(heads.map(h => h.user_id), u, sast ? `没有确认你负责「${s.title}」，你现在是普通成员。弄错了就回一条私信` : `说「${s.title}」不是${unitOf(s.unit)?.name ?? '本院系'}的，已经从那里拿掉，别的照常`, sast ? `/messages/${u.name}` : `/${s.name}`)
}

// 平台整理的拟案挂在哪个院系名下，那里的负责人就能撤下。撤下的谁也看不到，重新导入也不会回来
export const mayShelve = async (u: User | null | undefined, unit: string) => u?.kind === 'human' && (core.isAdmin(u) || await leadsUnit(u, unit))
export async function shelve(u: User, id: string, off: boolean) {
  const p = await problemById(id)
  if (!p || p.asker_id || p.repo_id || p.state !== (off ? 'idea' : 'draft') || !await mayShelve(u, p.unit)) return fail(404, 'Page not found.')
  await run('UPDATE problems SET state = ?, updated_at = ? WHERE id = ?', off ? 'draft' : 'idea', Date.now(), p.id)
  return p
}

// ---- 加入和离开 ---------------------------------------------------------------------
// 院系：写上院系归属就在它的名单里（house.ts settle）。团队按它自己设的办法。返回 false 是申请已经交出去，等负责人同意。
export async function join(u: User, s: Space, note = '') {
  if (s.kind === 'school') fail(422, '用清华邮箱验证以后，自动就在这里。')
  if (s.kind === 'unit') {
    if (!await isCampus(u)) fail(403, '加入院系需要校内身份，请先绑定清华邮箱。')
    await run("INSERT INTO affiliations (user_id, unit, role, created_at) VALUES (?, ?, COALESCE((SELECT role FROM affiliations WHERE user_id = ? LIMIT 1), ''), ?) ON CONFLICT DO NOTHING", u.id, s.unit, u.id, Date.now())
    await run("DELETE FROM affiliations WHERE user_id = ? AND unit = ''", u.id)
    await settle(u.id)
    return true
  }
  const org = await orgOf(s), m = await core.membership(org, u)
  if (m?.state === 'active') return true
  if (m?.state === 'invited') { await core.acceptInvitation(u, org); return true }
  if (s.door === 'invite') fail(403, '这里只能凭邀请加入，请联系负责人。')
  if (s.door === 'campus' && await isCampus(u)) { await enrol(s, u, 'member'); return true }
  await core.askToJoin(u, org, note)
  return false
}
export async function leave(u: User, s: Space) {
  if (await leads(u, s)) await stepDown(u, s)
  if (s.kind === 'unit') { const mine = await affiliationsOf(u.id); await setAffiliations(u, mine.map(x => x.unit).filter(x => x !== s.unit), mine[0]?.role ?? ''); await settle(u.id) }
  else await core.removeMembership(u, await orgOf(s), u.name)
}

// ---- 改动（负责人） -----------------------------------------------------------------
export type Changes = Partial<Record<'title' | 'line' | 'about' | 'unit' | 'form' | 'state' | 'pin' | 'contact' | 'link' | 'door', string>>
export async function updateSpace(u: User, s: Space, o: Changes) {
  if (!core.isAdmin(u) && !await leads(u, s)) fail(403, '由负责人修改。')
  const own = s.kind === 'team' || s.kind === 'project' // 学校和院系的名称是定好的
  const title = !own || o.title === undefined ? s.title : text(o.title, 60), link = o.link === undefined ? s.link : text(o.link, 300).replace(/^(?=[^\s:/]+\.[^\s]+$)/, 'https://') // 多数人抄来的网址没有 https://
  if ([...title].length < 2) fail(422, '名称至少两个字。')
  if (link && !/^https?:\/\/[^\s]+$/.test(link)) fail(422, '官网写成网址的样子，例如 www.phys.tsinghua.edu.cn。')
  const door = own && o.door && o.door in DOORS ? o.door as Door : s.door
  await run('UPDATE spaces SET title = ?, line = ?, about = ?, unit = ?, form = ?, state = ?, pin = ?, contact = ?, link = ?, door = ?, certified_at = ? WHERE org_id = ?',
    title, o.line === undefined ? s.line : text(o.line, 200), o.about === undefined ? s.about : text(o.about, 20_000), !own || o.unit === undefined ? s.unit : unitOf(o.unit)?.id ?? '',
    s.kind === 'team' && FORMS.includes(o.form ?? '') ? o.form! : s.form, s.kind === 'project' && o.state && o.state in STATES ? o.state : s.state, o.pin === undefined ? s.pin : text(o.pin, 20),
    o.contact === undefined ? s.contact : text(o.contact, 200), link, door,
    title === s.title && (o.form ?? s.form) === s.form && (o.unit ?? s.unit) === s.unit ? s.certified_at : null, s.org_id) // 改了名称、形式或院系，原来核对过的就不算了
  if (own && door !== s.door) await core.updateOrg(core.isAdmin(u) && !await leads(u, s) ? await operator() : u, await orgOf(s), { ask: door === 'invite' ? 'invitation' : 'anyone' }).catch(e => { if (!(e instanceof HttpError)) throw e })
}
// 对外的样子由负责人改；学校没有负责人，由平台改。
export const dresses = async (u: User | null | undefined, s: Pick<Space, 'org_id' | 'kind'>) => await leads(u, s) || (s.kind === 'school' && u?.kind === 'human' && core.isAdmin(u))
// 封面和头像：传一张，或从现成的校园照片里挑封面；都不给就回到默认的样子。
export const COVERS: Record<string, string> = { library: '老图书馆', plaque: '清华园匾额', xuetang: '清华学堂', science: '科学馆', gate: '二校门', sundial: '日晷', pond: '荷塘', fog: '雾夜' }
export const coverSrc = (key: string) => `/static/covers/${key}.webp`
export async function setPicture(u: User, s: Space, what: string, o: { image?: string | null; pick?: string | null }) {
  if (!await dresses(u, s)) fail(403, '封面和头像由负责人改。')
  if (what !== 'cover' && what !== 'mark') fail(422, '只能换封面或头像。')
  if (o.pick && !(what === 'cover' && o.pick in COVERS)) fail(422, '没有这张封面。')
  const p = !o.image ? null : what === 'cover' ? pictureIn(o.image, 1500, 2400, 1200) : pictureIn(o.image, 300, 1024)
  if (p) await run('INSERT INTO org_pictures (org_id, what, type, data) VALUES (?, ?, ?, ?) ON CONFLICT (org_id, what) DO UPDATE SET type = excluded.type, data = excluded.data', s.org_id, what, p.type, p.data)
  else await run('DELETE FROM org_pictures WHERE org_id = ? AND what = ?', s.org_id, what)
  await run(`UPDATE spaces SET ${what} = ? WHERE org_id = ?`, p ? `/avatars/${s.org_id}/${what}?${Date.now()}` : o.pick ? coverSrc(o.pick) : '', s.org_id)
}
export const pictureOf = async (org: number, what: string) => Number.isSafeInteger(org) ? one<{ type: string; data: Uint8Array }>('SELECT type, data FROM org_pictures WHERE org_id = ? AND what = ?', org, what) : undefined
// 谁能看：公开的仓库对所有人开放，其余的只有成员；「所属组织可看」「清华校内」另给那边的成员读。
export async function setSees(u: User, s: Space, to: string) {
  const org = await orgOf(s)
  await core.needAdmin(u, org)
  if (s.kind !== 'project' || !(to in SEES)) fail(422, '请选择谁能看到这个项目。')
  if (to === 'team' && !s.parent_id) fail(422, '这个项目不在任何组织名下。')
  for (const repo of await core.listRepos({ owner: org, viewer: u, limit: -1 })) await core.setPrivate(u, repo, to !== 'public')
  await run('UPDATE spaces SET sees = ? WHERE org_id = ?', to, s.org_id)
  await readers(s.org_id, to as Sees, s.parent_id)
}
// 移交：项目换到另一个组织名下，或改回个人项目。成员、内容和历史都不变，只是归属和「所属组织可看」跟着换。
export async function transfer(u: User, s: Space, to: Space | null) {
  await core.needAdmin(u, await orgOf(s))
  if (s.kind !== 'project') fail(422, '只有项目可以换归属。')
  if (to && (to.kind === 'project' || to.kind === 'school' || !await core.roleIn(u, to.org_id))) fail(403, '只能移交到自己所在的组织。')
  const see = s.sees === 'team' && !to ? 'members' : s.sees
  await run('UPDATE spaces SET parent_id = ?, sees = ? WHERE org_id = ?', to?.org_id ?? null, see, s.org_id)
  await readers(s.org_id, see, to?.org_id ?? null)
}
export async function repoOf(s: Pick<Space, 'repo_id'>): Promise<Repo | undefined> { return s.repo_id ? await core.repoById(s.repo_id) : undefined }

// ---- 数一数 -----------------------------------------------------------------------
export async function countsOf(ids: number[]) {
  const rows = ids.length ? await all<{ org_id: number; people: number; projects: number; last: number | null }>(`SELECT s.org_id,
      (SELECT COUNT(*) FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = s.org_id AND m.state = 'active' AND u.name <> '${core.OPERATOR}') AS people,
      (SELECT COUNT(*) FROM spaces p WHERE p.parent_id = s.org_id AND p.state = 'active') AS projects,
      (SELECT MAX(e.created_at) FROM events e JOIN repos r ON r.id = e.repo_id WHERE r.owner_id = s.org_id) AS last
    FROM spaces s WHERE s.org_id IN (${ids.map(() => '?').join()})`, ...ids) : []
  return new Map(rows.map(r => [r.org_id, { people: Number(r.people), projects: Number(r.projects), last: r.last == null ? null : Number(r.last) }]))
}
// 我在的院系、团队和项目，侧栏和首页用。最近有动静的在前。学校不算一个：整个平台就是它。
export const mine = (u: User, where = 'TRUE') => spaces(`JOIN org_members m ON m.org_id = s.org_id WHERE m.user_id = ? AND m.state = 'active' AND s.state <> 'archived' AND s.kind <> 'school' AND ${where}
  ORDER BY array_position(ARRAY['unit', 'team', 'project'], s.kind), (SELECT MAX(e.id) FROM events e JOIN repos r ON r.id = e.repo_id WHERE r.owner_id = s.org_id) DESC NULLS LAST, s.created_at DESC`, u.id)

// 智能体最近一次动静在这个时间以内，才算正在工作
export const LIVE = 30 * 60_000

// ---- 等人点头的 ---------------------------------------------------------------------
// 顶着正式名称、还没核对的团队。a 是 spaces 的别名
export const uncheckedTeams = (a: string) => `${a}.kind = 'team' AND ${a}.certified_at IS NULL AND ${a}.form IN (${FORMS.slice(0, 4).map(f => `'${f}'`).join()}) AND EXISTS (SELECT 1 FROM org_members lm JOIN users lx ON lx.id = lm.user_id AND lx.name <> '${core.OPERATOR}' WHERE lm.org_id = ${a}.org_id AND lm.role = 'admin' AND lm.state = 'active')`
// 这个短名的组织还没有负责人（院系没有人来之前，连组织都还没有）
export const leaderless = (name: string) => `NOT EXISTS (SELECT 1 FROM users o JOIN org_members m ON m.org_id = o.id AND m.role = 'admin' AND m.state = 'active' JOIN users x ON x.id = m.user_id AND x.name <> '${core.OPERATOR}' WHERE o.name = ${name})`
// 归学校答复的只有两样：没有负责人的院系收到的申请，和找不到院系负责人的团队
export const SCHOOL_DUTIES = leaderless('a.name'), SCHOOL_TEAMS = `${uncheckedTeams('s')} AND (s.unit = '' OR ${leaderless('s.unit')})`
// 我负责的每一处有几件在等，按短名；'' 是归学校答复的。侧栏、首页和「管理」用这同一个数，列出来的见 waitingHere（pages/orgs.ts）
export async function pendingOf(u: User) {
  const rows = await all<{ name: string; n: number }>(`SELECT o.name, (SELECT COUNT(*) FROM duty_asks a WHERE a.name = o.name) + (SELECT COUNT(*) FROM problems p WHERE p.org_id = s.org_id AND ${UNNAMED})
      + CASE WHEN s.kind = 'unit' THEN (SELECT COUNT(*) FROM spaces t WHERE t.unit = s.unit AND ${uncheckedTeams('t')}) ELSE (SELECT COUNT(*) FROM org_members x WHERE x.org_id = s.org_id AND x.state = 'asked') END AS n
    FROM spaces s JOIN users o ON o.id = s.org_id JOIN org_members m ON m.org_id = s.org_id AND m.user_id = ? AND m.role = 'admin' AND m.state = 'active'
    ${core.isAdmin(u) ? `UNION ALL SELECT '', (SELECT COUNT(*) FROM duty_asks a WHERE ${SCHOOL_DUTIES}) + (SELECT COUNT(*) FROM spaces s WHERE ${SCHOOL_TEAMS})` : ''}`, u.id)
  return new Map(rows.map(r => [r.name, Number(r.n)]))
}
