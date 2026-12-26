// 组织办的活动：宣讲、组会、新人营、报告会。谁都能看到公开的；组会这类只给成员看。
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, one, run } from './db.ts'
import { isCampus } from './people.ts'
import { leads, type Space } from './spaces.ts'
import { tell } from './tells.ts'

export type Meet = { id: number; org_id: number; space: string; space_title: string; unit: string; title: string; body: string; place: string; starts_at: number; ends_at: number | null
  sees: 'members' | 'campus' | 'public'; seats: number; created_by: number | null; cancelled_at: number | null; coming: number }
const COLS = `SELECT m.*, u.name AS space, s.title AS space_title, s.unit, (SELECT COUNT(*) FROM meet_people x WHERE x.meet_id = m.id) AS coming FROM meets m JOIN spaces s ON s.org_id = m.org_id JOIN users u ON u.id = m.org_id`
type Param = string | number
export const meetsWhere = async (where: string, ...p: Param[]) => (await all<Meet>(`${COLS} WHERE ${where}`, ...p)).map(m => ({ ...m, starts_at: Number(m.starts_at), ends_at: m.ends_at == null ? null : Number(m.ends_at), coming: Number(m.coming) }))
// 谁看得到：m 是 meets
export async function meetsSeen(u: User | null | undefined): Promise<[string, Param[]]> {
  if (!u) return ["m.sees = 'public'", []]
  const id = u.kind === 'agent' ? u.owner_id ?? 0 : u.id
  return [`(m.sees = 'public'${await isCampus(u) || core.isAdmin(u) ? " OR m.sees = 'campus'" : ''} OR EXISTS (SELECT 1 FROM org_members o WHERE o.org_id = m.org_id AND o.user_id = ? AND o.state = 'active'))`, [id]]
}
// 接下来的：没取消、还没结束（没写结束时间的算两小时）
export const NEXT = 'm.cancelled_at IS NULL AND COALESCE(m.ends_at, m.starts_at + 7200000) > ?'
export async function coming(u: User | null | undefined, where = 'TRUE', p: Param[] = [], limit = 20) {
  const [seen, params] = await meetsSeen(u)
  return meetsWhere(`${seen} AND ${NEXT} AND ${where} ORDER BY m.starts_at LIMIT ${limit}`, ...params, Date.now(), ...p)
}
export async function meetFor(u: User | null | undefined, id: number) {
  const [seen, params] = await meetsSeen(u)
  return Number.isSafeInteger(id) ? (await meetsWhere(`${seen} AND m.id = ?`, ...params, id))[0] : undefined
}
export type MeetDraft = { title: string; body?: string; place?: string; starts: string; ends?: string; sees?: string; seats?: string }
// 页面上填的是北京时间
const at = (s: string | undefined) => { const t = Date.parse(`${(s ?? '').trim()}:00+08:00`); return Number.isFinite(t) ? t : null }
export async function saveMeet(u: User, s: Space, d: MeetDraft, m?: Meet) {
  if (!await leads(u, s)) fail(403, '由组织的负责人发布活动。')
  const title = d.title.trim().slice(0, 60), starts = at(d.starts), ends = at(d.ends)
  if ([...title].length < 2) fail(422, '写上活动的名称。')
  if (!starts) return fail(422, '写上开始的时间。')
  if (ends && ends <= starts) fail(422, '结束时间要在开始之后。')
  const v = [title, (d.body ?? '').trim().slice(0, 8000), (d.place ?? '').trim().slice(0, 100), starts, ends, d.sees === 'members' || d.sees === 'campus' ? d.sees : 'public', Math.max(0, Math.min(10_000, Math.trunc(Number(d.seats)) || 0))]
  if (m) {
    await run('UPDATE meets SET title = ?, body = ?, place = ?, starts_at = ?, ends_at = ?, sees = ?, seats = ? WHERE id = ?', ...v, m.id)
    if (starts !== m.starts_at || v[2] !== m.place) await tell(await peopleComing(m), u, `改了「${title}」的时间或地点`, `/meets/${m.id}`)
    return m.id
  }
  return Number((await one<{ id: number }>('INSERT INTO meets (title, body, place, starts_at, ends_at, sees, seats, org_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id', ...v, s.org_id, u.id, Date.now()))!.id)
}
const peopleComing = async (m: Pick<Meet, 'id'>) => (await all<{ user_id: number }>('SELECT user_id FROM meet_people WHERE meet_id = ?', m.id)).map(r => r.user_id)
export const comers = (m: Pick<Meet, 'id'>) => all<{ user_id: number; login: string; created_at: number }>('SELECT x.user_id, u.name AS login, x.created_at FROM meet_people x JOIN users u ON u.id = x.user_id WHERE x.meet_id = ? ORDER BY x.created_at', m.id)
export async function cancelMeet(u: User, m: Meet) {
  if (!await leads(u, m)) fail(403, '由组织的负责人取消。')
  await run('UPDATE meets SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL', Date.now(), m.id)
  await tell(await peopleComing(m), u, `取消了「${m.title}」`, `/meets/${m.id}`)
}
export const isComing = async (u: User | null | undefined, m: Pick<Meet, 'id'>) => !!u && !!await one('SELECT 1 FROM meet_people WHERE meet_id = ? AND user_id = ?', m.id, u.id)
export async function rsvp(u: User, m: Meet, yes: boolean) {
  if (!yes) return void await run('DELETE FROM meet_people WHERE meet_id = ? AND user_id = ?', m.id, u.id)
  if (m.cancelled_at || (m.ends_at ?? m.starts_at + 7_200_000) < Date.now()) fail(422, '这场活动已经结束或取消。')
  // 名额在同一条语句里数，两个人同时报最后一个名额只成一个
  const { changes } = await run(`INSERT INTO meet_people (meet_id, user_id, created_at) SELECT ?, ?, ? WHERE ? = 0 OR (SELECT COUNT(*) FROM meet_people WHERE meet_id = ?) < ? ON CONFLICT DO NOTHING`, m.id, u.id, Date.now(), m.seats, m.id, m.seats)
  if (!changes && !await isComing(u, m)) fail(422, '名额已经满了。')
}
const WHEN = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
export const when = (m: Pick<Meet, 'starts_at' | 'ends_at'>) => { const p = Object.fromEntries(WHEN.formatToParts(m.starts_at).map(x => [x.type, x.value])); const e = m.ends_at ? Object.fromEntries(WHEN.formatToParts(m.ends_at).map(x => [x.type, x.value])) : null
  return `${p.month} 月 ${p.day} 日 ${p.weekday} ${p.hour}:${p.minute}${e ? (e.day === p.day && e.month === p.month ? `至${e.hour}:${e.minute}` : ` 至 ${e.month} 月 ${e.day} 日`) : ''}` }
