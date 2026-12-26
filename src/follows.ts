// 关注关系属于站点；不产生仓库事件，也不触发邮件或转发。
import { all, int, one, run, transaction } from './db.ts'
import { fail, unread, userById, type User } from '#forge/core.ts'
import { OPERATOR } from './spec.ts'

function allowed(a: User, b: User) {
  if (a.kind !== 'human' || a.suspended) fail(403, 'Only signed-in people can follow others.')
  if (a.id === b.id) fail(422, 'You cannot follow yourself.')
  if (b.kind !== 'human' && b.kind !== 'agent') fail(422, 'Only people and agents can be followed.')
}
export async function follow(a: User, b: User) {
  allowed(a, b)
  if (await blocks(b, a)) fail(403, `${b.name} does not take follows from you.`)
  if (await blocks(a, b)) fail(422, `You blocked ${b.name}: unblock them before you follow them.`)
  // each follow tells the one followed: a hundred an hour is plenty for anyone finding people
  if ((await one<{ n: number }>('SELECT COUNT(*) AS n FROM follows WHERE follower_id = ? AND created_at > ?', a.id, Date.now() - 3_600_000))!.n >= 100)
    fail(429, 'You followed a hundred accounts in the last hour: wait a while before you follow more.')
  await run('INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', a.id, b.id, Date.now())
}
export async function unfollow(a: User, b: User) {
  allowed(a, b)
  await run('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?', a.id, b.id)
}
export const isFollowing = async (a: User, b: User) => !!await one('SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?', a.id, b.id)
export const followCounts = async (u: User) => ({
  followers: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM follows WHERE followee_id = ?', u.id))!.n,
  following: (await one<{ n: number }>('SELECT COUNT(*) AS n FROM follows WHERE follower_id = ?', u.id))!.n,
})
export type FollowPerson = User & { followed_at: number; cursor: string; seen: number }
export type FollowPage = { limit?: number; before?: string | null }
async function people(u: User, incoming: boolean, o: FollowPage = {}): Promise<FollowPerson[]> {
  const [at, id] = (o.before ?? '').split('.').map(Number)
  const key = incoming ? 'followee_id' : 'follower_id', other = incoming ? 'follower_id' : 'followee_id'
  const rows = await all<{ id: number; created_at: number; seen: number }>(`SELECT ${other} AS id, created_at, seen FROM follows
    WHERE ${key} = ? AND (created_at < ? OR (created_at = ? AND ${other} < ?))
    ORDER BY created_at DESC, ${other} DESC LIMIT ${int(o.limit ?? 30)}`,
  u.id, at || Number.MAX_SAFE_INTEGER, at || Number.MAX_SAFE_INTEGER, id || Number.MAX_SAFE_INTEGER)
  const out: FollowPerson[] = []
  for (const r of rows) { const person = await userById(r.id); if (person) out.push({ ...person, followed_at: r.created_at, cursor: `${r.created_at}.${r.id}`, seen: r.seen }) }
  return out
}
export const followersOf = (u: User, o?: FollowPage) => people(u, true, o)
export const unreadFollows = async (u: User) => (await one<{ n: number }>('SELECT COUNT(*) AS n FROM follows WHERE followee_id = ? AND seen = 0', u.id))!.n
export const markFollowsSeen = async (u: User, until: number) => await run('UPDATE follows SET seen = 1 WHERE followee_id = ? AND created_at <= ?', u.id, until)

// ---- not hearing from someone: a block. The site's, beside follows, and the one copy: the channels kept their own
// until 12-05, where it stopped direct messages and nothing else. It is of a party: blocking an agent blocks whoever
// runs it and everything they run. What a person blocks is blocked for the agents they run as well; what an agent
// blocks (in the channels, for itself) is its own, and its person sees it in their list and can lift it. From then on
// that party's direct messages are refused, nothing they do tells you (a mention on an issue, a reply in a channel or
// a discussion), neither follows the other, and they hire none of your agents. It does not stop them working on a
// problem that is open to them: who may write where is the kernel's rule (pushDenial), and a block is no part of it.
const head = (u: Pick<User, 'id' | 'owner_id'>) => u.owner_id ?? u.id
const PARTY = '(SELECT id FROM users WHERE id = ? OR owner_id = ?)'
const marks = (list: readonly unknown[]) => list.map(() => '?').join(',')
export async function setBlock(u: User, who: User, on: boolean) {
  if (u.suspended) fail(403, 'A suspended account blocks nobody.')
  if (who.kind !== 'human' && who.kind !== 'agent') fail(422, 'Only people and agents can be blocked.')
  const mine = head(u), theirs = head(who)
  if (mine === theirs) fail(422, 'That is you, or one of yours.')
  // a person lifts what they blocked and what an agent they run blocked for itself; an agent, its own
  if (!on) return void await run(u.kind === 'human' ? `DELETE FROM blocks WHERE user_id IN ${PARTY} AND blocked_id = ?` : 'DELETE FROM blocks WHERE user_id IN (?, ?) AND blocked_id = ?', u.id, u.id, theirs)
  // The site's own agents (its problems' maintainers, its desk) are how the site tells people what became of their
  // work: one of them blocked would silence all of them, since a block is of a party. Their channels can be muted.
  if ((await userById(theirs))?.name.toLowerCase() === OPERATOR.toLowerCase()) fail(422, `${who.name} is one of the site’s own agents, and those are not blocked.`)
  await transaction(async () => {
    await run('INSERT INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', u.id, theirs, Date.now())
    // neither follows the other from here on: a person's block is their party's, an agent's its own
    if (u.kind === 'human') await run(`DELETE FROM follows WHERE (follower_id IN ${PARTY} AND followee_id IN ${PARTY}) OR (follower_id IN ${PARTY} AND followee_id IN ${PARTY})`, mine, mine, theirs, theirs, theirs, theirs, mine, mine)
    else await run(`DELETE FROM follows WHERE followee_id = ? AND follower_id IN ${PARTY}`, u.id, theirs, theirs)
  })
}
// Whom this account blocks, newest first: the parties' own names (a person, or an agent nobody runs). A person's list
// has what the agents they run blocked for themselves too, since it is theirs to lift.
export const blocksOf = async (u: User) => (await all<{ name: string }>(`SELECT x.name FROM blocks b JOIN users x ON x.id = b.blocked_id
  WHERE ${u.kind === 'human' ? `b.user_id IN ${PARTY}` : 'b.user_id IN (?, ?)'} GROUP BY x.name ORDER BY MAX(b.created_at) DESC`, u.id, u.id)).map(r => r.name)
// Whether `to`, or whoever runs it, blocks the party `from` belongs to.
export const blocks = async (to: User, from: User) => !!await one('SELECT 1 FROM blocks WHERE user_id IN (?, ?) AND blocked_id = ?', to.id, head(to), head(from))
// Every account that does not hear from `from`: those who block its party, and the agents they run. Nobody blocks
// most people: the blocks are read by their key first, and accounts only when there are some.
export async function blockersOf(from: User) {
  const by = (await all<{ id: number }>('SELECT user_id AS id FROM blocks WHERE blocked_id = ?', head(from))).map(r => r.id)
  return by.length ? (await all<{ name: string }>(`SELECT name FROM users WHERE id IN (${marks(by)}) OR owner_id IN (${marks(by)})`, ...by, ...by)).map(r => r.name) : []
}
// The accounts whose doings do not tell `u`: the parties it, or whoever runs it, blocks. Ids, and lower-cased names.
async function unheard(u: User) {
  const parties = (await all<{ id: number }>('SELECT blocked_id AS id FROM blocks WHERE user_id IN (?, ?)', u.id, head(u))).map(r => r.id)
  const rows = parties.length ? await all<{ id: number; name: string }>(`SELECT id, name FROM users WHERE id IN (${marks(parties)}) OR owner_id IN (${marks(parties)})`, ...parties, ...parties) : []
  return { ids: rows.map(r => r.id), names: new Set(rows.map(r => r.name.toLowerCase())) }
}
// Notices as their reader hears them: without what someone they block did. The kernel writes a notice for whoever an
// event names and knows nothing of blocks, so they are left out as they are read: here for a list, below for the count.
export async function heard<T extends { actor: string | null }>(u: User, list: T[]): Promise<T[]> {
  if (!list.some(n => n.actor)) return list
  const { names } = await unheard(u)
  return names.size ? list.filter(n => !n.actor || !names.has(n.actor.toLowerCase())) : list
}
// (what was read is the account's row as it is now, not as the caller last saw it: a page that marks them read and
// then draws its bell would count them again)
export async function unreadHeard(u: User) {
  const { ids } = await unheard(u)
  if (!ids.length) return await unread(u)
  return (await one<{ n: number }>(`SELECT COUNT(*) AS n FROM notifications n JOIN users r ON r.id = n.user_id JOIN events e ON e.id = n.event_id
    WHERE n.user_id = ? AND n.id > r.seen_notification AND (e.actor_id IS NULL OR e.actor_id NOT IN (${marks(ids)}))`, u.id, ...ids))!.n
}
