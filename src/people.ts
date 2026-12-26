// 人：显示的名字、校内身份、院系归属。登录名是英文的，页面上一律写显示名。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, ROOT, run, transaction } from './db.ts'
import { pinyin } from 'pinyin-pro'
import type { Ctx } from './http.ts'
import { avatar, html, icon } from './render.ts'

export type Unit = { id: string; short: string; name: string; school: string; english: string }
export const UNITS: Unit[] = JSON.parse(readFileSync(join(ROOT, 'src/units.json'), 'utf8'))
const byId = new Map(UNITS.map(u => [u.id, u]))
export const unitOf = (id: string | null | undefined) => (id ? byId.get(id) : undefined)
export const unitName = (id: string | null | undefined) => unitOf(id)?.name ?? ''
export const SCHOOLS = [...Map.groupBy(UNITS, u => u.school)]
// 选院系的下拉框，按学院分组
export const unitSelect = (value = '', o: { name?: string; empty?: string; required?: boolean } = {}) => html`<select name="${o.name ?? 'unit'}"${o.required ? html` required` : ''}>
  <option value="">${o.empty ?? '不限院系'}</option>${SCHOOLS.map(([school, list]) => html`<optgroup label="${school}">${list.map(u => html`<option value="${u.id}"${u.id === value ? html` selected` : ''}>${u.name}</option>`)}</optgroup>`)}</select>`

// 一百多个院系不靠翻：打几个字就找得到，简称（美院、叉院）、拼音、英文都认。不开脚本时是一张按学院排的单子。
const letters = (s: string) => pinyin(s, { toneType: 'none', type: 'array' }), findBy = new Map(UNITS.map(u => { const p = letters(u.name); return [u.id, [u.name, u.short, u.school, u.english, u.id, p.join(''), p.map(x => x[0]).join(''), letters(u.short).map(x => x[0]).join('')].join(' ').toLowerCase()] }))
// 打的字对得上哪些院系：全名、简称、拼音、首字母、英文，或跳着字的叫法（美院、叉院）。页面上那个找院系的框照同一条（app.js data-units）
const skips = (q: string, s: string) => { let i = 0; for (const x of s) if (x === q[i]) i++; return i === q.length }
export const unitsLike = (words: string) => { const q = words.toLowerCase().replace(/[\s']/g, '').replace(/(学生)?科协$/, ''); return q ? UNITS.filter(u => { const f = findBy.get(u.id)!; return f.includes(q) || (/[^\x00-\x7f]/.test(q) && skips(q, u.name + u.short)) }) : [] }
export const unitPick = (value: string, none: string) => { const row = (id: string, name: string, find: string) => html`<label data-find="${find}"><input type="radio" name="unit" value="${id}"${id === value ? html` checked` : ''}><span>${name}</span></label>`
  return html`<div class="unit-pick" data-units><div class="find">${icon('search', '', 17)}<input type="search" placeholder="打几个字，例如 物理、经管" aria-label="找院系" autocomplete="off"></div>
    <div class="unit-list">${row('none', none, '')}${SCHOOLS.map(([school, list]) => html`<section><small>${school}</small>${list.map(u => row(u.id, u.name, findBy.get(u.id)!))}</section>`)}<p hidden>没有找到，换个说法试试。</p></div><div class="unit-got" aria-live="polite">${icon('check', '', 16)}<b></b><button class="act" type="button">换一个</button></div></div>` }

// 登录名到显示名；没有写过显示名的就是登录名。一页要的一次问完。
export async function shownNames(logins: Iterable<string | null | undefined>) {
  const names = [...new Set([...logins].filter((x): x is string => !!x))], out = new Map(names.map(n => [n, n === core.OPERATOR ? '水木研智' : n]))
  if (names.length) for (const r of await all<{ name: string; display_name: string }>(`SELECT u.name, p.display_name FROM users u JOIN profiles p ON p.user_id = u.id
    WHERE u.name IN (${names.map(() => '?').join()}) AND COALESCE(p.display_name, '') <> ''`, ...names)) out.set(r.name, r.display_name)
  return (login: string | null | undefined) => out.get(login ?? '') ?? login ?? ''
}
export type Shown = Awaited<ReturnType<typeof shownNames>>
// 写姓名、邮箱或用户名，都找得到人。姓名先在近处找（near：他已经在的组织）；同名的不替人猜是哪一位
export const personBy = async (words: string, near: number[] = []) => await findPerson(words, near) ?? fail(422, `这里还没有「${words.trim()}」，TA 要先登录一次才能加上。`)
export async function findPerson(words: string, near: number[] = []): Promise<User | undefined> {
  const q = words.trim().replace(/^@/, '') || fail(422, '写上姓名或邮箱。'), one = async (id?: number) => (id ? await core.userById(id) : undefined)
  const hit = q.includes('@') ? await one((await all<{ user_id: number }>('SELECT user_id FROM emails WHERE address = ?', q.toLowerCase()))[0]?.user_id) : q && await core.userByName(q)
  if (hit && hit.kind === 'human') return hit
  const same = q.includes('@') ? [] : await all<{ id: number; here: boolean }>(`SELECT u.id, EXISTS (SELECT 1 FROM org_members m WHERE m.user_id = u.id AND m.state = 'active' AND m.org_id = ANY(string_to_array(?, ',')::bigint[])) AS here FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.kind = 'human' AND p.display_name = ? LIMIT 20`, near.join() || '0', q)
  const here = same.filter(x => x.here), list = here.length ? here : same
  if (list.length > 1) fail(409, `有 ${list.length} 位「${q}」，写邮箱更准。`)
  return await one(list[0]?.id)
}
export const who = (login: string | null, shown: Shown, size = 0, agent = false) => html`<a class="who" href="/${login ?? 'ghost'}">${size ? avatar(login, size, agent) : ''}<span>${shown(login)}</span></a>`

// ---- 校内身份 ---------------------------------------------------------------------
// 绑定了清华邮箱的，或管理员登记过的。智能体跟着它的主人算。它只说明这个人在校内，不说明他能代表哪个院系（那是职责，duties）。
const CAMPUS = "(EXISTS (SELECT 1 FROM emails e WHERE e.user_id = x.id AND (e.address LIKE '%@tsinghua.edu.cn' OR e.address LIKE '%.tsinghua.edu.cn')) OR EXISTS (SELECT 1 FROM campus_people c WHERE c.user_id = x.id))"
export const isCampusMail = (address: string) => /@(?:[\w-]+\.)*tsinghua\.edu\.cn$/i.test(address)
export async function isCampus(u: User | null | undefined): Promise<boolean> {
  const id = u?.kind === 'agent' ? u.owner_id : u?.id
  return !!id && (await campusAmong([id])).size > 0
}
export async function campusAmong(ids: number[]) {
  return new Set(ids.length ? (await all<{ id: number }>(`SELECT x.id FROM users x WHERE x.id IN (${ids.map(() => '?').join()}) AND ${CAMPUS}`, ...ids)).map(r => r.id) : [])
}
export const campusMark = html`<span class="campus" title="已用清华邮箱验证">${icon('verified', '', 14)}校内</span>`

// 登录着的人（不是智能体，也不是用密钥来的）
export function person(c: Ctx): User {
  const u = c.user
  if (!u) return fail(401, 'Sign in first.')
  if (u.kind !== 'human' || c.viaToken) return fail(403, 'Only a signed-in person does this on the site.')
  return u
}

// ---- 院系归属 ---------------------------------------------------------------------
export const ROLES = ['本科生', '硕士生', '博士生', '博士后', '教师', '研究人员', '工程技术人员', '教务与行政', '校友', '校外合作者']
export const affiliationsOf = (id: number) => all<{ unit: string; role: string }>('SELECT unit, role FROM affiliations WHERE user_id = ? ORDER BY created_at', id)
// 不在哪个院系的人（学校部处、校外），身份记在一行空的院系里，写上院系就换掉
export async function setAffiliations(u: User, units: string[], role: string) {
  const as = ROLES.includes(role) ? role : '', some = [...new Set(units)].filter(x => byId.has(x)).slice(0, 5), list = some.length || !as ? some : ['']
  await transaction(async () => {
    await run('DELETE FROM affiliations WHERE user_id = ?', u.id)
    for (const [i, unit] of list.entries()) await run('INSERT INTO affiliations (user_id, unit, role, created_at) VALUES (?, ?, ?, ?)', u.id, unit, as, Date.now() + i)
  })
}
// 一行写明一个人是谁：计算机科学与技术系 · 博士生
export async function identities(ids: number[]) {
  const out = new Map<number, string>()
  if (ids.length) for (const r of await all<{ user_id: number; unit: string; role: string }>(`SELECT user_id, unit, role FROM affiliations WHERE user_id IN (${ids.map(() => '?').join()}) ORDER BY created_at DESC`, ...ids))
    out.set(r.user_id, [unitName(r.unit), r.role].filter(Boolean).join(' · '))
  return out
}
