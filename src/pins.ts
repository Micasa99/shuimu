// 最左边那一列，各人自己的一份。我参与的院系、团队、项目自己就在；别的凡是有自己几页的东西（科学问题和赛题、竞赛、我的智能体、
// 交流广场、没参加的院系），都由我固定上去，也由我拿下来。会过去的东西网站自己不往这里放，要放也是人放的。
// 每次都按现在的权限重新找一遍：看不到了的不出现，也不报错。
import { ownedAgents } from './agents.ts'
import { contests, type Contest } from './contests.ts'
import { fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { hrefOf, picture, problemsFor, type Problem } from './library.ts'
import { mark } from './parts.ts'
import { unitName, unitOf, UNITS } from './people.ts'
import { avatar, html, icon, type Html } from './render.ts'
import { mine, placeOf, spaces, visible, type Space } from './spaces.ts'
import { roomVisible } from './team-chat.ts'

export type Pin = { key: string; href: string; name: string; short: string; sort: string; pic: (size: number) => Html; space?: Space }
const MOST = 40, LAST = 500 // 没排过次序的排在排过的后面

// ---- 一样东西在左边是什么样子 ------------------------------------------------------------
const ofSpace = (s: Space): Pin => { const unit = unitOf(s.unit)?.short ?? '', t = s.title.replace(/（.*?）/g, '')
  return { key: `space:${s.name}`, href: `/${s.name}`, name: s.title, space: s, pic: n => mark(s, n), sort: s.kind === 'unit' ? '院系' : s.kind === 'project' ? ['项目', s.parent_title].filter(Boolean).join(' · ') : [s.form, unitName(s.unit)].filter(Boolean).join(' · '),
    short: s.kind === 'unit' ? unit || t : (unit && t.startsWith(unit) && t !== unit ? t.slice(unit.length) : t).replace(/(?<=..)(课题组|研究组|小组)$/, '组') } }
const ofProblem = (p: Problem): Pin => ({ key: `problem:${p.id}`, href: hrefOf(p), name: p.title, short: p.title.split(/[，。？！：,?!:]/)[0], sort: ['科学问题', unitName(p.unit)].filter(Boolean).join(' · '), pic: n => picture(p.cover, n) })
const ofContest = (x: Contest): Pin => ({ key: `contest:${x.id}`, href: `/activities/${x.id}`, name: x.title, short: x.title.match(/..赛$/)?.[0] ?? x.title, sort: '竞赛', pic: n => picture(x.cover, n) })
const ofAgent = (a: User): Pin => ({ key: `agent:${a.name}`, href: `/${a.name}`, name: a.name, short: a.name, sort: '我的智能体', pic: n => avatar(a.name, n, true) })
// 可以只固定征题邀请，和比赛分开排序、移除。
export const INVITATION: Pin = {
  key: 'invitation', href: '/challenge/invite', name: '征集题目', short: '征题', sort: '征题邀请 · 院系题卡与海报',
  pic: n => html`<i class="mk" style="width:${n}px;height:${n}px">${icon('megaphone', '', Math.round(n * .5))}</i>`
}
const PLAZA: Pin = { key: 'plaza', href: '/plaza', name: '交流广场', short: '广场', sort: '几个话题和私信', pic: n => html`<i class="mk" style="width:${n}px;height:${n}px">${icon('messages-square', '', Math.round(n * .48))}</i>` }

async function find(u: User, keys: string[]): Promise<Pin[]> {
  if (!keys.length) return []
  const of = (kind: string) => keys.filter(k => k.startsWith(`${kind}:`)).map(k => k.slice(kind.length + 1)), marks = (l: string[]) => l.map(() => '?').join()
  const names = of('space'), ids = of('problem'), runs = of('contest'), bots = of('agent'), [see, p] = await visible(u)
  const [places, problems, list, agents] = await Promise.all([names.length ? spaces(`WHERE ${see} AND s.state <> 'archived' AND s.kind <> 'school' AND u.name IN (${marks(names)})`, ...p, ...names) : [], ids.length ? problemsFor(u, `p.repo_id IS NOT NULL AND p.id IN (${marks(ids)})`, ...ids) : [], runs.length ? contests() : [], bots.length ? ownedAgents(u) : []])
  // 还没有人来过的院系，主页一样在
  const waiting = (await Promise.all(names.filter(n => !places.some(s => s.name === n)).map(placeOf))).filter((s): s is Space => !!s && !s.org_id)
  return [...[...places, ...waiting].map(ofSpace), ...problems.map(ofProblem), ...list.filter(x => runs.includes(x.id)).map(ofContest), ...agents.filter(a => bots.includes(a.name)).map(ofAgent), ...[PLAZA, INVITATION].filter(x => keys.includes(x.key))]
}

// ---- 我的这一列 ----------------------------------------------------------------------
// 没排过的时候按归属排：院系、它的团队、团队的项目，同一级按建立的先后，不随动静换位置。上一级不在我这里的，就排在最外面
function nest(mine: Space[]) {
  const list = mine.toSorted((a, b) => a.created_at - b.created_at)
  const names = new Set(list.map(s => s.name)), up = (s: Space) => { const to = s.kind === 'project' ? s.parent ?? '' : s.kind === 'team' ? s.unit : ''; return names.has(to) ? to : '' }
  const under = (name: string): Space[] => list.filter(s => up(s) === name).flatMap(s => [s, ...under(s.name)])
  return under('')
}
// 参与的地方多了，院系和团队都在，项目只放最近有动静的几个，其余的在「我的项目」里；固定过的一直在
const FEW = 6
export async function railOf(u: User): Promise<{ rail: Pin[]; own: Space[] }> {
  const [own, rows] = await Promise.all([mine(u), all<{ item: string; kept: number; pos: number }>('SELECT item, kept, pos FROM pins WHERE user_id = ?', u.id)])
  const at = new Map(rows.map(r => [r.item, r])), active = own.filter(s => s.state === 'active'), pos = (p: Pin) => at.get(p.key)?.pos ?? LAST
  const here = nest(active.filter((s, i) => active.length <= FEW || s.kind !== 'project' || i < FEW - 1)).map(ofSpace).filter(p => at.get(p.key)?.kept !== 0)
  const more = await find(u, rows.filter(r => r.kept && !here.some(p => p.key === r.item)).map(r => r.item))
  return { own, rail: [...here, ...more].sort((a, b) => pos(a) - pos(b)) }
}
export async function setPin(u: User, item: string, on: boolean) {
  const own = (await mine(u)).some(s => `space:${s.name}` === item)
  // 我参与的地方本来就在，拿下来要记一笔；别的拿下来就是划掉
  if (!on && !own) return await run('DELETE FROM pins WHERE user_id = ? AND item = ?', u.id, item)
  const [p] = await find(u, [item])
  if (!p && !own) fail(404, 'There is nothing by that name to pin.')
  if (on && Number((await one<{ n: number }>('SELECT COUNT(*) AS n FROM pins WHERE user_id = ? AND kept = 1', u.id))!.n) >= MOST) fail(422, `At most ${MOST} things can be pinned.`)
  await run(`INSERT INTO pins (user_id, item, kept, seen, pos) VALUES (?, ?, ?, ?, (SELECT GREATEST(COALESCE(MAX(pos), 0), ${LAST}) + 1 FROM pins WHERE user_id = ?)) ON CONFLICT (user_id, item) DO UPDATE SET kept = excluded.kept, pos = excluded.pos, seen = excluded.seen`, u.id, p?.key ?? item, on ? 1 : 0, Date.now(), u.id)
}
export async function orderPins(u: User, items: string[]) {
  const there = new Set((await railOf(u)).rail.map(p => p.key)), list = [...new Set(items)].filter(k => there.has(k))
  await transaction(async () => { for (const [i, k] of list.entries()) await run('INSERT INTO pins (user_id, item, kept, pos) VALUES (?, ?, 1, ?) ON CONFLICT (user_id, item) DO UPDATE SET kept = 1, pos = excluded.pos', u.id, k, i + 1) })
}

// 有新动静的：我在的团队和项目，群里有没读过的话；固定的问题，上次看过以后别人又做了什么
export const freshOf = async (u: User) => new Set((await all<{ item: string }>(`SELECT 'space:' || x.name AS item FROM org_members o JOIN users x ON x.id = o.org_id JOIN team_groups g ON g.org_id = o.org_id LEFT JOIN team_group_reads r ON r.group_id = g.id AND r.topic_id = 0 AND r.user_id = o.user_id
    WHERE o.user_id = ? AND o.state = 'active' AND ${roomVisible} AND EXISTS (SELECT 1 FROM team_messages m WHERE m.group_id = g.id AND m.author_id <> o.user_id AND m.id > COALESCE(r.last_read, 0) AND (r.last_read IS NOT NULL OR m.created_at >= o.at))
  UNION SELECT k.item FROM pins k JOIN problems p ON k.item = 'problem:' || p.id WHERE k.user_id = ? AND k.kept = 1 AND EXISTS (SELECT 1 FROM events e WHERE e.repo_id = p.repo_id AND e.created_at > k.seen AND e.actor_id <> k.user_id)`, u.id, u.id, u.id)).map(r => r.item))
export const looked = (u: User, item: string) => run('UPDATE pins SET seen = ? WHERE user_id = ? AND item = ?', Date.now(), u.id, item)

// ---- 可以放上去的 ----------------------------------------------------------------------
// 没写要找什么的时候，列和我有关的；写了就在全站找
export async function pickable(u: User, q: string): Promise<[label: string, list: Pin[]][]> {
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`, has = (...t: string[]) => t.some(x => x.toLowerCase().includes(q.toLowerCase())), [see, p] = await visible(u)
  const [agents, problems, runs, places] = await Promise.all([ownedAgents(u), problemsFor(u, `p.repo_id IS NOT NULL AND p.title ILIKE ? ORDER BY EXISTS (SELECT 1 FROM problem_follows f WHERE f.problem = p.id AND f.user_id = ?)::int DESC, p.opened_at DESC NULLS LAST LIMIT ${q ? 8 : 4}`, like, u.id), contests(),
    q ? spaces(`WHERE ${see} AND s.state = 'active' AND s.kind <> 'school' AND (s.title ILIKE ? OR u.name::text ILIKE ?) ORDER BY s.created_at LIMIT 8`, ...p, like, like) : mine(u, "s.state = 'active'")])
  const waiting = q ? (await Promise.all(UNITS.filter(x => has(x.name, x.short, x.english, x.id) && !places.some(s => s.name === x.id)).slice(0, 6).map(x => placeOf(x.id)))).filter((s): s is Space => !!s) : []
  return ([['征集', has(INVITATION.name, INVITATION.sort, '征集科学问题', '发起征题') ? [INVITATION] : []], ['我的智能体', agents.filter(a => has(a.name)).map(ofAgent)], ['科学问题', problems.map(ofProblem)], ['竞赛', runs.filter(x => has(x.title)).slice(0, 4).map(ofContest)], [q ? '院系、团队和项目' : '我的院系、团队和项目', [...places, ...waiting].slice(0, 12).map(ofSpace)], ['社区', has(PLAZA.name) ? [PLAZA] : []]] as [string, Pin[]][]).filter(([, l]) => l.length)
}
