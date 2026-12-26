// 平台自己的账号和两个固定的组织：清华大学（校内的人都在里面）、问题库 open（科学问题的仓库都在它名下）。
// 操作员（spec.ts OPERATOR）没有密码，谁也登不进去；它名下是院系主页、问题库和平台的检验机器。
import * as core from './core.ts'
import type { User } from './core.ts'
import { all, run } from './db.ts'
import { campusAmong, UNITS, unitOf } from './people.ts'

export const SCHOOL = 'tsinghua', LIBRARY = 'open'
// 学生科协的短名跟着院系走：cs 和 cs-sast，还没有人来的时候地址就定好了
export const SAST = '学生科协', sastOf = (unit: string) => `${unit}-sast`
// 站内地址的第一段和院系的短名，谁也不能注册成账号
for (const name of ['orgs', 'spaces', 'projects', 'problems', 'progress', 'outcomes', 'activities', 'meets', 'plaza', 'messages', 'recruits', 'channels', 'inbox', 'pins', 'resources', 'guide', 'in', 'call', 'join', 'connect', 'install', 'units', 'brand', 'clients', 'home', 'me', 'challenge', 'chronicle', 'compare',
  core.OPERATOR, SCHOOL, LIBRARY, ...UNITS.flatMap(u => [u.id, sastOf(u.id)])]) core.RESERVED.add(name)
// 平台自己来建这些保留的名字。建的那一小会儿名字是放开的，同时来注册同名账号的人会撞上「已被占用」，不会两边都成。
export const named = async <T>(name: string, make: () => Promise<T>) => { const held = core.RESERVED.delete(name); try { return await make() } finally { if (held) core.RESERVED.add(name) } }
export const operator = async () => await core.userByName(core.OPERATOR) ?? await named(core.OPERATOR, () => core.signupWithoutPassword(core.OPERATOR))
// 一条群通知发出去，同一个院系的头几个人会同时进来：同一个名字只建一次，后到的等先到的。只管这一个进程。
const making = new Map<string, Promise<User>>()
const make = (name: string, about: string) => { const p = making.get(name) ?? named(name, async () => core.createOrg(await operator(), name, about)).finally(() => making.delete(name)); making.set(name, p); return p }
const home = async (name: string, about: string) => await making.get(name) ?? await core.orgByName(name) ?? await make(name, about)

export async function school() {
  const org = await home(SCHOOL, '清华大学')
  await run(`INSERT INTO spaces (org_id, kind, title, line, sees, door, link, certified_at, created_at) VALUES (?, 'school', '清华大学', '', 'public', 'campus', 'https://www.tsinghua.edu.cn', ?, ?) ON CONFLICT DO NOTHING`, org.id, Date.now(), Date.now())
  return org
}
// 只给校内看的问题是问题库里不公开的仓库，清华大学的成员都能读（内核 org_readers）
core.adminReach.where = `r.private = 0 OR r.owner_id = (SELECT id FROM users WHERE name = '${LIBRARY}')` // 校级管理员管问题库，进不去别人的项目
export async function library() {
  const org = await home(LIBRARY, '水木研智的科学问题'), readers = await school()
  await run('INSERT INTO org_readers (org_id, reader_id) VALUES (?, ?) ON CONFLICT DO NOTHING', org.id, readers.id)
  return org
}
// 院系的主页一直都在；内核里的组织等第一个人来的时候才建，由操作员建，负责人来来去去都不会没人管
export async function unitOrg(id: string) {
  const unit = unitOf(id)!, org = await home(id, unit.name)
  await run(`INSERT INTO spaces (org_id, kind, form, title, unit, sees, door, certified_at, created_at) VALUES (?, 'unit', '院系', ?, ?, 'public', 'campus', ?, ?) ON CONFLICT DO NOTHING`, org.id, unit.name, id, Date.now(), Date.now())
  return org
}
// 一个人在学校和院系里的名单，照他的邮箱和写的院系归属来：验证了清华邮箱就在，换成别的邮箱就不在。负责人不动，那是另外点名的。
export async function settle(id: number) {
  const campus = (await campusAmong([id])).has(id), mine = await all<{ unit: string }>('SELECT unit FROM affiliations WHERE user_id = ?', id)
  const want = campus ? [await school(), ...await Promise.all(mine.filter(x => unitOf(x.unit)).map(x => unitOrg(x.unit)))] : []
  for (const org of want) await run("INSERT INTO org_members (org_id, user_id, role, state, note, by_id, at) VALUES (?, ?, 'member', 'active', '', ?, ?) ON CONFLICT (org_id, user_id) DO UPDATE SET state = 'active'", org.id, id, id, Date.now())
  const keep = want.map(o => o.id)
  await run(`DELETE FROM org_members WHERE user_id = ? AND role = 'member' AND org_id IN (SELECT org_id FROM spaces WHERE kind IN ('school', 'unit'))${keep.length ? ` AND org_id NOT IN (${keep.map(() => '?').join()})` : ''}`, id, ...keep)
}
export const isOperator = (u: Pick<User, 'name'>) => u.name.toLowerCase() === core.OPERATOR
