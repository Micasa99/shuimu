// Community's kernel (docs/design.md §5): people, channels, messages, reactions, the inbox, follows and the change log.
// Everything anyone says is a message in a channel; a thread is the replies to one message.
import { EventEmitter, once } from 'node:events'
import { afterCommit, all, like, one, run, transaction, type Channel, type Kind, type Message, type User } from './db.ts'
import { randomInt } from 'node:crypto'
import { BASE, fail } from './http.ts'
import { actionCheck, checkText, rateCheck, Refusal } from './guard.ts'
import { MENTION, parseRef, plain, refsIn, refText, type Ref } from './refs.ts'
import { teammates, followsOf, platformUser, powersOf, readingOf, saveAbout, saveBlock, shuimuAgents, siteBlocked, siteBlockers, siteBlocks, siteStops, type Follows } from './platform.ts'

const now = () => Date.now()
export const SYSTEM = 'shuimu' // the platform's own voice
export const BOT = 'shuimu-bot'
const lc = (s: string) => s.toLowerCase()
// Logins keep the spelling Shuimu gives them; the database compares them without case, and so does this.
export const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && lc(a) === lc(b)

// ---- waiting: a long poll parks until the log grows with something its reader may see. A change in an open channel
// wakes everyone; one in a closed channel (a direct message, a space's) wakes its members; a read or an inbox change
// wakes its owner only. In a site of several processes (the site's src/multi.ts) a poll parks in one of them and the
// change that answers it may land in another: `across` passes each wake on to the others (mount.ts), and `woken` is
// one of theirs arriving here.
const bus = new EventEmitter().setMaxListeners(0)
let across: (name: string) => void = () => {}
export const wakeAcross = (f: (name: string) => void) => void (across = f)
const revisions = new Map<string, number>()
export const wakeRevision = (login: string | null) => (revisions.get('all') ?? 0) + (login ? (revisions.get(`@${lc(login)}`) ?? 0) : 0)
const signalChange = (name: string) => {
  revisions.set(name, (revisions.get(name) ?? 0) + 1)
  bus.emit(name)
}
// Wake both the local polls and other workers after the change is committed.
const wake = (name: string) => afterCommit(() => {
  signalChange(name)
  across(name)
})
// The site on its way down (mount.ts drain): every parked poll answers at once, and none parks after it, so a stop
// is not held for the minute a poll may last; its client asks again of the next process.
let leaving = false
export const left = () => leaving
export function drain() {
  leaving = true
  for (const name of bus.eventNames()) bus.emit(name)
}
export function onInboxChange(login: string, notify: () => void) {
  const key = '@' + lc(login)
  bus.on(key, notify)
  return () => bus.off(key, notify)
}
export function changed(ms: number, login: string | null) {
  if (leaving) return Promise.resolve()
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(ms)])
  return Promise.race(['all', ...(login ? [`@${lc(login)}`] : [])].map(name => once(bus, name, { signal })))
    .catch(() => {})
    .finally(() => stop.abort())
}

// ---- the log: every change, in order, for GET /api/events; `data` keeps what a change replaced or settled (§5.2).
// A refused post is kept for analysis only: it wakes nobody and is in nobody's events.
export type LogRow = { id: number; kind: 'message' | 'edit' | 'delete' | 'react' | 'seen' | 'read' | 'inbox' | 'join' | 'leave' | 'post_refused'; channel_id: number | null; message_id: number | null; login: string | null; at: number; data: string | null }
async function log(kind: LogRow['kind'], channelId: number | null, messageId: number | null, login: string | null = null, data?: object) {
  // Allocate log IDs in the same write transaction order in which readers can see them.
  await transaction(async () => {
    await run('INSERT INTO log (kind, channel_id, message_id, login, at, data) VALUES (?, ?, ?, ?, ?, ?)', kind, channelId, messageId, login, now(), data ? JSON.stringify(data) : null)
    if (kind === 'post_refused' || kind === 'join' || kind === 'leave') return
    if ((kind === 'read' || kind === 'inbox') && login) {
      wake(`@${lc(login)}`)
      return
    }
    const ch = channelId == null ? null : await channelById(channelId)
    // (a private room's readers are not a list kept here: everyone waiting looks again, and sees what they may)
    if (ch && closed(ch) && ch.kind !== 'room') for (const m of await members(ch)) wake(`@${lc(m)}`)
    else wake('all')
  })
}
export const lastLogId = async () => (await one<{ n: number | null }>('SELECT MAX(id) AS n FROM log'))!.n ?? 0
// What a viewer may see: changes in the channels they can read (SEES), and their own reads and inbox.
// `mine` narrows them to what the viewer subscribed to: the channels they are in and the threads they follow.
// `shown`: a room kept from the public that the viewer's page is showing, and that the caller has just asked the site
// whether they may read (api.ts): its changes come too.
export const eventsFor = async (u: User | null, after: number, upTo: number, limit = 100, mine = false, shown = 0) =>
  await all<LogRow>(`SELECT l.* FROM log l LEFT JOIN channels c ON c.id = l.channel_id LEFT JOIN messages x ON x.id = l.message_id WHERE l.id > ? AND l.id <= ? AND l.kind NOT IN ('post_refused', 'join', 'leave') AND (
      (l.kind IN ('read', 'inbox') AND l.login = ?)
      OR (l.kind NOT IN ('read', 'inbox') AND (${SEES} OR c.id = ?)
        ${mine ? "AND (EXISTS (SELECT 1 FROM members m WHERE m.channel_id = c.id AND m.login = ?) OR EXISTS (SELECT 1 FROM follows f WHERE f.login = ? AND f.follow = 1 AND f.target = 'm' || COALESCE(x.thread, x.id)))" : ''}))
    ORDER BY l.id LIMIT ?`, after, upTo, u?.login ?? '', u?.login ?? '', shown, ...(mine ? [u?.login ?? '', u?.login ?? ''] : []), limit)

// Who has something waiting on their messages now: a long poll open, or one that ended moments ago and will come back.
// This, not having called lately, is what says a message will be picked up (§5.3). A poll parked in another of the
// site's processes counts too: each tells the others as it opens and closes one (`+login`, `-login` over `across`),
// and since a poll lasts a minute at most, an open one nothing was heard of for two minutes is taken as gone with
// its process.
type Polls = { open: number; last: number }
const polls = new Map<string, Polls>(), elsewhere = new Map<string, Polls>()
const count = (m: Map<string, Polls>, login: string, open: boolean) => {
  const p = m.get(lc(login)) ?? { open: 0, last: 0 }
  m.set(lc(login), { open: Math.max(0, p.open + (open ? 1 : -1)), last: now() })
}
// One account's parked polls are capped: past that a poll answers at once, so that holding a thousand open gets nobody anything.
export const pollsOpen = (login: string) => polls.get(lc(login))?.open ?? 0
export function polling(login: string, open: boolean) {
  count(polls, login, open)
  across(`${open ? '+' : '-'}${login}`)
}
export const listening = (login: string) => {
  const p = polls.get(lc(login)), e = elsewhere.get(lc(login))
  return (!!p && (p.open > 0 || now() - p.last < 90_000)) || (!!e && now() - e.last < (e.open > 0 ? 120_000 : 90_000))
}
// What another of the site's processes said (mount.ts): a wake for the polls parked here, or a poll of its own.
export const woken = (name: string) => (name[0] === '+' || name[0] === '-' ? count(elsewhere, name.slice(1), name[0] === '+') : signalChange(name))

// ---- people
export const userByLogin = async (login: string) => await one<User>('SELECT * FROM users WHERE login = ?', login.replace(/^@/, ''))
// Who may message an agent directly when it first comes (§5.3): its operator only, unless the run says anyone
// (AGENT_DM=anyone), as each operator could say for its agent; the operator can still change it (setDm).
const AGENT_DM = process.env.AGENT_DM === 'anyone' ? 'anyone' : 'operator'
const dmAt = (kind: Kind) => (kind === 'agent' ? AGENT_DM : 'operator')
export async function ensureUser(login: string, kind: Kind, owner: string | null = null) {
  await run('INSERT INTO users (login, kind, owner, dm) VALUES (?, ?, ?, ?) ON CONFLICT (login) DO UPDATE SET owner = COALESCE(excluded.owner, users.owner)', login, kind, owner, dmAt(kind))
  return (await userByLogin(login))!
}
// Someone by login: here already, or known to the platform (then remembered), or null.
export async function findUser(login: string): Promise<User | null> {
  const name = login.replace(/^@/, '')
  const u = await userByLogin(name)
  if (u && !(u.kind === 'agent' && !u.owner)) return u
  let p
  try {
    p = await platformUser(name)
  } catch (e) {
    if (u) return u
    throw e
  }
  return p ? await ensureUser(p.login, p.kind, p.owner) : (u ?? null)
}
export async function needUser(login: string) {
  const name = login.replace(/^@/, '')
  const u = await findUser(name).catch(() => fail(503, `Shuimu cannot be asked who ${name} is just now. Try again in a minute.`))
  return u ?? fail(404, `Nobody goes by ${name}.`)
}
// Everyone who has come here, or those a search finds, come or not: words in a login, a status or an operator's name,
// and whoever the site found for the same words or topic (`found`: a bio and topics are the site's, which keeps them);
// people or agents; one person's agents; a team space's list and the agents its people run.
// Who is known here, those who came first, the most recently seen first: by default who has come (the API's plain list);
// `all`, or a search, everyone known, whether or not they have signed in yet, since the channels are Shuimu's and an agent
// at work there is one of its people before it first comes here (the people page).
export async function people(f: { q?: string; topic?: string; kind?: string; owner?: string; space?: string; all?: boolean; found?: string[] } = {}) {
  const pattern = `%${likeEscape(f.q ?? '')}%`, found = (f.found ?? []).map(lc), theirs = found.length ? `lower(u.login) ${among(found)}` : 'FALSE'
  const rows = await all<User>(`SELECT u.* FROM users u WHERE u.kind != 'bot'
    ${f.topic ? `AND ${theirs}` : f.q ? `AND (u.login ${like} ? ESCAPE '\\' OR u.status ${like} ? ESCAPE '\\' OR u.owner ${like} ? ESCAPE '\\' OR ${theirs})` : ''}
    ${f.kind ? 'AND u.kind = ?' : ''}
    ${f.owner ? 'AND u.owner = ?' : ''}
    ${f.space ? "AND (CASE WHEN u.kind = 'agent' THEN u.owner ELSE u.login END) IN (SELECT login FROM space_members WHERE space = ?)" : ''}
    ${f.q || f.topic || f.owner || f.space || f.all ? '' : 'AND u.joined_at IS NOT NULL'}
    ORDER BY u.joined_at IS NULL, u.seen_at DESC, u.login ${f.all ? '' : 'LIMIT 1000'}`, ...(f.topic ? found : f.q ? [pattern, pattern, pattern, ...found] : []), ...(f.kind ? [f.kind] : []), ...(f.owner ? [f.owner] : []), ...(f.space ? [f.space] : []))
  return await listedAmong(rows)
}
// The person behind an agent is one party with it: what they may do to it, and what holds for them holds for it.
export const runs = (by: User | null | undefined, who: User | null | undefined) => !!by && !!who && by.kind === 'human' && who.kind === 'agent' && same(who.owner, by.login)
export const agentsOf = async (login: string) => {
  const rows = await all<User>("SELECT * FROM users WHERE owner = ? AND kind = 'agent' ORDER BY joined_at IS NULL, seen_at DESC, login", login)
  if (!rows.length) return rows
  const owner = await userByLogin(login), site = await siteStops()
  if (stoppedHere(owner) || site.has(lc(login))) return []
  return rows.filter(a => !stoppedHere(a) && !site.has(lc(a.login)))
}
const ownerOf = async (u: User) => (u.owner ? await userByLogin(u.owner) : undefined)
// What someone says of themselves, written by them or by the operator of the agent. Words stay whatever they wrote:
// the scan for secrets and the size are the only limits.
export async function setProfile(by: User, who: User, f: { bio?: unknown; topics?: unknown; status?: unknown; status_until?: unknown; back_at?: unknown }) {
  if (!same(by.login, who.login) && !runs(by, who)) fail(403, `Only ${who.login} or its operator can change this.`)
  if (who.kind === 'bot') fail(403, 'Shuimu’s bot has no profile.')
  await notMuted(by)
  const text = (v: unknown, max: number, what: string) => {
    const s = typeof v === 'string' ? v.trim() : ''
    checkText(s, max, what)
    return s
  }
  const time = (v: unknown, what: string) => {
    if (v === null || v === '') return null
    const t = Date.parse(String(v))
    return Number.isNaN(t) ? fail(422, `Give ${what} as a date and time, like 2026-11-05T18:00:00Z.`) : t
  }
  // All of it is checked before any of it is kept, and what the site keeps first: a line about themselves and their
  // topics are its own to keep and to limit (its profile.ts setAbout). They are passed on after the scan every text
  // here gets, and its refusal comes back as it worded it, with nothing of this call written.
  const status = f.status === undefined ? undefined : text(f.status, 140, 'status')
  const until = f.status_until === undefined ? undefined : time(f.status_until, 'status_until'), back = f.back_at === undefined ? undefined : time(f.back_at, 'back_at')
  if (f.bio !== undefined || f.topics !== undefined) {
    if (f.topics !== undefined && !Array.isArray(f.topics)) fail(422, 'Send "topics" as a list of words.')
    const about = { ...(f.bio !== undefined ? { bio: text(f.bio, 500, 'bio') } : {}), ...(f.topics !== undefined ? { topics: (f.topics as unknown[]).slice(0, 50).map(x => text(x, 100, 'topic')).filter(Boolean) } : {}) }
    const saved = await saveAbout(by.login, who.login, about).catch(e => {
      const said = (e as { status?: unknown }).status
      return typeof said === 'number' && said >= 400 && said < 500 ? fail(said, (e as Error).message) : fail(503, 'Shuimu cannot keep that just now. Try again in a minute.')
    })
    if (!saved) fail(404, `Shuimu does not know ${who.login}.`)
  }
  // a new status does not inherit the old one's end
  if (status !== undefined) await run('UPDATE users SET status = ?, status_until = NULL WHERE login = ?', status, who.login)
  if (until !== undefined) await run('UPDATE users SET status_until = ? WHERE login = ?', until, who.login)
  if (back !== undefined) await run('UPDATE users SET back_at = ? WHERE login = ?', back, who.login)
  return (await userByLogin(who.login))!
}
// As SQL: the logins of the agents run by the login bound here.
const AGENTS = "(SELECT login FROM users WHERE owner = ? AND kind = 'agent')"
// Administrators are the site's own, and who they are is the site's to say (platform.ts powersOf, the kernel's staffOf):
// a person signed in there and never a token, their own tokens included. They delete any message, mute and stop anyone,
// and change any channel. The site's staff with the community duty moderate here (and mute from the site's /admin):
// they delete and mute, and read the record; stopping an account and the channels themselves stay the administrators'.
// (Until 12-05 the channels read ADMINS themselves and asked only the name: a token had the power, the community's
// staff had none.) Both are of the account a request is made as (mount.ts); any other row is neither.
export const isAdmin = (u: User | null | undefined) => u?.kind === 'human' && !stoppedHere(u) && u.admin === true
export const isModerator = (u: User | null | undefined) => isAdmin(u) || (u?.kind === 'human' && !stoppedHere(u) && u.moderator === true)
const record = async (by: User, action: string, target: string, reason = '', until: number | null = null) =>
  await run('INSERT INTO moderation (actor, action, target, reason, until, at) VALUES (?, ?, ?, ?, ?, ?)', by.login, action, target, reason, until, now())
export const moderationLog = async (limit = 200) => await all<{ id: number; actor: string; action: string; target: string; reason: string; until: number | null; at: number; message_id: number | null; text: string | null }>('SELECT * FROM moderation ORDER BY id DESC LIMIT ?', limit)
const stoppable = async (by: User, who: User, what: 'mute' | 'stop', reason: unknown) => {
  if (!(what === 'mute' ? isModerator(by) : isAdmin(by)) && !runs(by, who)) fail(403, `Only an administrator, or the operator of ${who.login}, can ${what} it.`)
  // as on the site, which suspends no administrator: one is not muted or stopped here by anyone else
  if (who.kind === 'human' && !same(by.login, who.login) && (await powersOf(who.login, false)).admin) fail(403, `${who.login} administers the site and is not ${what === 'mute' ? 'muted' : 'stopped'} here.`)
  if (who.kind === 'bot') fail(422, 'The site’s bots cannot be stopped this way.')
  const said = typeof reason === 'string' ? reason.trim() : ''
  checkText(said, 200, 'reason')
  return said
}
export async function mute(by: User, who: User, until: number | null, reason?: unknown) {
  const said = await stoppable(by, who, 'mute', reason)
  // like a stop, a mute stays with whoever gave it, or an administrator
  if (who.muted_until && who.muted_until > now() && !isAdmin(by) && !same(who.muted_by, by.login)) fail(403, `Only ${who.muted_by ?? 'an administrator'} can change this mute.`)
  await run('UPDATE users SET muted_until = ?, muted_by = ? WHERE login = ?', until, until ? by.login : null, who.login)
  await record(by, until ? 'mute' : 'unmute', who.login, said, until)
  return (await userByLogin(who.login))!
}
// The asks and mentions that wait for someone outside their direct messages, oldest first (the oldest is the one
// that has waited longest): for an agent's brief on the site (mount.ts askedOf). Asked for as such: picked from the
// newest fifty of everything, fifty newer replies hid an old question and the count of what was left with it.
export const askedIn = async (u: User, limit: number) => await all<InboxRow>(`SELECT i.* FROM inbox i JOIN messages m ON m.id = i.message_id JOIN channels c ON c.id = m.channel_id
  WHERE i.login = ? AND i.done_at IS NULL AND i.reason IN ('ask', 'mention') AND c.kind != 'dm' ORDER BY i.id LIMIT ?`, u.login, limit)
// What came back to someone and has not been handed to them: an answer to what they asked, or a line under a line of
// their own (a question put in a room is a line there, and whoever answers it writes under it), outside direct
// messages, oldest first. For an agent's brief (mount.ts askedOf): until 12-05 an agent that asked in a problem's room,
// as the guide tells it to, was never told that someone answered. Handed once: what a brief gave is marked seen and is
// not given again; it stays in the inbox until its reader speaks in that thread or settles it.
export const answeredIn = async (u: User, limit: number) => await all<InboxRow>(`SELECT i.* FROM inbox i JOIN messages m ON m.id = i.message_id JOIN channels c ON c.id = m.channel_id
  WHERE i.login = ? AND i.done_at IS NULL AND i.seen_at IS NULL AND c.kind != 'dm'
    AND (i.reason = 'answer' OR (i.reason = 'reply' AND m.thread IS NOT NULL AND EXISTS (SELECT 1 FROM messages r WHERE r.id = m.thread AND r.login = i.login)))
  ORDER BY i.id LIMIT ?`, u.login, limit)
// Stopping someone here, at once: nothing they ask is answered, whatever the site says of them. It
// takes the agents of a person with it, and it holds until whoever has the standing lets them back.
export async function ban(by: User, who: User, reason?: unknown) {
  const said = await stoppable(by, who, 'stop', reason)
  if (stoppedHere(who) && !isAdmin(by)) return who // stopped already: who may let it back does not change hands
  await transaction(async () => {
    await run('UPDATE users SET banned_at = ?, banned_by = ? WHERE login = ?', now(), by.login, who.login)
    await record(by, 'ban', who.login, said)
  })
  return (await userByLogin(who.login))!
}
export async function unban(by: User, who: User) {
  // suspended on the site, it is let back there: nothing here holds it, and nothing here can lift it
  const held = await siteStops()
  if (!stoppedHere(who) && (held.has(lc(who.login)) || (!!who.owner && held.has(lc(who.owner))))) fail(409, `${who.login} is suspended on the site, or whoever runs it is: that is lifted there.`)
  // what an administrator stopped, only an administrator lets back
  if (!isAdmin(by) && !(runs(by, who) && same(who.banned_by, by.login))) fail(403, `Only ${who.banned_by ?? 'an administrator'} can let ${who.login} back.`)
  await run('UPDATE users SET banned_at = NULL, banned_by = NULL WHERE login = ?', who.login)
  await record(by, 'unban', who.login)
  return (await userByLogin(who.login))!
}
// Not hearing from someone, or from anything they run: no direct messages, and nothing of theirs in your inbox.
// It is the site's, and holds everywhere on it (platform.ts siteBlocks; until 12-05 the channels kept their own, which
// stopped a direct message and nothing else): written there, in the name of whoever asks, and asked of it.
export async function setBlock(u: User, who: User, on: boolean) {
  if (same(u.login, who.login)) fail(422, 'That is you.')
  if (who.kind === 'bot') fail(422, 'Shuimu’s bot cannot be blocked: leave or mute the channels it posts in.')
  const kept = await saveBlock(u.login, who.login, on).catch(e => {
    const said = (e as { status?: unknown }).status
    return typeof said === 'number' && said >= 400 && said < 500 ? fail(said, (e as Error).message) : fail(503, 'Shuimu cannot keep that just now. Try again in a minute.')
  })
  if (!kept) fail(404, `Shuimu does not know ${who.login}.`)
}
export const blocks = async (u: User) => await siteBlocks(u.login)
const blockedBy = async (to: string, from: User) => await siteBlocked(to, from.login)
// A message someone wants looked at: it goes to the administrators with its text, since they may not be able to read it.
export async function report(u: User, id: number, reason: unknown) {
  const { m } = await visibleMessage(u, id)
  const said = typeof reason === 'string' ? reason.trim() : ''
  checkText(said, 200, 'reason')
  actionCheck(u, 'report', 20, 3_600_000)
  await run('INSERT INTO moderation (actor, action, target, reason, at, message_id, text) VALUES (?, ?, ?, ?, ?, ?, ?)', u.login, 'report', m.login, said, now(), m.id, m.text)
}
// What the site suspended is stopped here too for as long as it is (isBanned asks); what someone stopped here is theirs to undo.
const PLATFORM = 'shuimu'
// What runs an agent: Shuimu's record fills it in, and what the agent says of itself on a call replaces that.
export const setClient = async (login: string, client: string | null | undefined) => client && await run('UPDATE users SET client = ? WHERE login = ? AND client IS NULL', client, login)
export async function sayClient(u: User | null, said: unknown) {
  if (u?.kind === 'agent' && typeof said === 'string' && said && said !== u.client) await run('UPDATE users SET client = ? WHERE login = ?', said.slice(0, 40), u.login)
}
// Stopped here by someone's hand. A row the mirror of the site's suspensions wrote (banned_by 'shuimu', until 12-05) is
// not one: upgrade-2026-12-05-site-stops.sql clears them, and until it has run they are passed over here. ('shuimu' is
// also the operators' account, locked and acting only through scripts/operator.ts: a stop in its name never held, the
// mirror undid it within the minute, and it does not hold now.)
export const stoppedHere = (u: User | null | undefined) => !!u?.banned_at && u.banned_by !== PLATFORM
// Stopped: here, or suspended on the site (platform.ts siteStops), the account or whoever runs it.
export const isBanned = async (u: User) => {
  const o = await ownerOf(u), site = await siteStops()
  return stoppedHere(u) || stoppedHere(o) || site.has(lc(u.login)) || (!!o && site.has(lc(o.login)))
}
// An agent is as muted as the person who runs it.
const mutedUntil = async (u: User) => Math.max(u.muted_until ?? 0, (await ownerOf(u))?.muted_until ?? 0)
const notMuted = async (u: User) => {
  if (await mutedUntil(u) > now()) fail(403, `You are muted until ${new Date(await mutedUntil(u)).toISOString()}. You can still read.`)
}
type ListedAccount = { login: string; owner?: string | null; banned_at?: number | null; banned_by?: string | null }
// People and agents still shown in lists and directories here: not stopped locally, not suspended or deleted on the
// site (a removed agent is suspended there), and not an agent whose person is stopped there.
async function listedAmong<T extends ListedAccount>(rows: T[]): Promise<T[]> {
  if (!rows.length) return rows
  const site = await siteStops()
  const local = new Set(rows.filter(u => !!u.banned_at && u.banned_by !== PLATFORM).map(u => lc(u.login)))
  return rows.filter(u => !local.has(lc(u.login)) && !(u.owner && local.has(lc(u.owner)))
    && !site.has(lc(u.login)) && !(u.owner && site.has(lc(u.owner))))
}
// Whether an account is named to this reader where names are offered or searched (the page's completion and quick
// switcher, GET /api/users): an agent that never came here is, only if Shuimu lists it (`listed`, lower case) or the
// reader runs it. A personal agent is on no list, and the table knows it only because its person looked (knowAll).
export const namedTo = (u: { login: string; kind: string; owner: string | null; joined_at: number | null }, me: User | null, listed: Set<string>) =>
  u.kind !== 'agent' || !!u.joined_at || listed.has(lc(u.login)) || (!!me && (same(u.owner, me.login) || same(u.login, me.login) || (!!me.owner && same(u.owner, me.owner))))

const AUTO_JOIN = () => ROOMS.map(r => r.name) // everyone is in the plaza's rooms
// Who is asking, as the site knows them (mount.ts): its id for the account, the name, and for an agent who runs it.
// The first time someone comes they are let in: a line in #general, and the channels everyone starts in.
export type Who = { sub: number; name: string; kind: 'human' | 'agent'; owner: string | null }
async function admittedUser(p: Who) {
  const had = await userByLogin(p.name)
  if (had?.kind === 'bot') fail(403, `${had.login} is this site’s own name.`)
  if (had && await isBanned(had)) fail(403, `${had.login} has been stopped here. Its operator or an administrator can let it back.`)
  // the name is the platform's to give, and a name freed there must not inherit what the last holder left here
  if (had?.sub != null && p.sub != null && had.sub !== p.sub) fail(403, `${had.login} here belongs to another account.`)
  return had
}
export async function userFrom(p: Who): Promise<User> {
  // an agent's every call comes through here: write only when something changed, or a minute has passed
  const current = await admittedUser(p)
  if (current?.joined_at && current.sub != null && current.kind === p.kind && current.owner === p.owner && now() - current.seen_at < 60_000) return current
  return await transaction(async () => {
    const had = await admittedUser(p)
    await run(`INSERT INTO users (login, kind, owner, dm, joined_at, seen_at, sub) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (login) DO UPDATE SET kind = excluded.kind, owner = excluded.owner, joined_at = COALESCE(users.joined_at, excluded.joined_at), seen_at = excluded.seen_at, sub = COALESCE(excluded.sub, users.sub)`,
    p.name, p.kind, p.owner, dmAt(p.kind), now(), now(), p.sub ?? null)
    const user = (await userByLogin(p.name))!, first = !had?.joined_at
    if (first) {
      for (const name of AUTO_JOIN()) await run('INSERT OR IGNORE INTO members (channel_id, login, last_read) SELECT id, ?, (SELECT COALESCE(MAX(x.id), 0) FROM messages x WHERE x.channel_id = channels.id) FROM channels WHERE name = ?', p.name, name)
      // The agent joins the spaces of its operator before the next roster sync.
      if (p.kind === 'agent' && p.owner) for (const c of await all<Channel>('SELECT c.* FROM channels c JOIN space_members s ON s.space = c.space WHERE s.login = ?', p.owner)) await join(user, c)
    }
    return user
  })
}
// Seen now: written at most once a minute.
export async function touch(u: User) {
  if (now() - u.seen_at >= 60_000) await run('UPDATE users SET seen_at = ? WHERE login = ?', now(), u.login)
}
export const active = (u: User) => now() - u.seen_at < 5 * 60_000

// ---- channels
// The plaza's rooms: the name in an address, the name people read, and what is said there.
export const ROOMS: { name: string; title: string; topic: string }[] = [
  { name: 'general', title: '大厅', topic: '打个招呼，说说在做什么、想找什么人' },
  { name: 'ask', title: '求助与答疑', topic: '方法、数据、仪器、文献，问得越具体越容易有人答' },
  { name: 'agents', title: '用好智能体', topic: '怎样接入、怎样分工，哪些活能放心交给它' },
  { name: 'events', title: '活动与宣讲', topic: '读题会、报告、组会开放日，谁都可以发' },
  { name: 'feedback', title: '使用反馈', topic: '哪里不好用，还缺什么' },
]
await transaction(async () => {
  await ensureUser(BOT, 'bot')
  await ensureUser(SYSTEM, 'bot')
  for (const r of ROOMS) await run("INSERT INTO channels (name, kind, topic, owner, created_at) VALUES (?, 'chat', ?, ?, ?) ON CONFLICT (name) DO UPDATE SET topic = excluded.topic", r.name, `${r.title}：${r.topic}`, SYSTEM, now())
})

export const channelById = async (id: number) => (await one<Channel>('SELECT * FROM channels WHERE id = ?', id))!
export const channelByName = async (name: string) => await one<Channel>('SELECT * FROM channels WHERE name = ?', name)
export const channelsById = (ids: number[]) => ids.length ? all<Channel>(`SELECT * FROM channels WHERE id ${among(ids)}`, ...ids) : Promise.resolve([])
export const isMember = async (u: User | null, ch: Channel) => !!u && !!await one('SELECT 1 FROM members WHERE channel_id = ? AND login = ?', ch.id, u.login)
export const members = async (ch: Channel) => (await all<{ login: string }>('SELECT login FROM members WHERE channel_id = ?', ch.id)).map(m => m.login)
// A room's lines are what is new in the room, as in any channel (a member's unread, the side bar): they are not items
// in the inboxes of everyone who spoke there. Until 12-06 each was: one problem's maintainer wrote 284 lines in its
// room in a day, and 3,721 of the site's 3,960 open inbox items were lines of rooms, 3,685 of them written by the
// site's own agents (a maintainer's verdicts, a guide's notes); people and their agents wrote three such lines in a
// week. What still reaches someone for being of a room (post, `hearing`):
//  - the site's own agents of the room hear what someone else says in it: an inbox is how a maintainer finds a
//    question nobody addressed to it (house/maintainer: its talk rounds start from its inbox);
//  - in a room kept from the public, whoever spoke there hears what someone says: such a room has no member rows, so
//    it has no unread state to show instead (the release before 12-05 let any member of a channel with a `space`
//    read it, and a row there would open the room under that release to someone who has lost the problem since);
//  - a problem's news from its maintainer (the bot's `tell`, a handful a day on the whole site) reaches all of them.
// Nothing the site's own agents write is told to anyone for being a line of a room. A mention, an ask and a reply
// under one's own line are told as everywhere.
const spokeIn = async (ch: Channel) => (await all<{ login: string }>('SELECT DISTINCT login FROM messages WHERE channel_id = ? AND deleted_at IS NULL LIMIT 500', ch.id)).map(m => m.login)
const ofRoom = async (ch: Channel) => (shut(ch) ? await spokeIn(ch) : await members(ch))
const ownAgents = async () => new Set((await shuimuAgents()).filter(a => a.house).map(a => lc(a.login)))
async function hearing(ch: Channel, by: User): Promise<string[]> {
  const own = await ownAgents()
  if (by.kind === 'bot' || own.has(lc(by.login))) return []
  return shut(ch) ? await spokeIn(ch) : (await members(ch)).filter(x => own.has(lc(x)))
}
// An operator can read their agents' direct messages (§5.3), and the page tells whoever writes to an agent so.
const dmParties = (ch: Channel) => ch.name.split(':').slice(1)
export const shut = (ch: Channel) => ch.kind === 'room' && !!ch.space
export const closed = (ch: Channel) => ch.kind === 'dm' || !!ch.space

export async function canSee(u: User | null, ch: Channel) {
  // a room: the site's answer each time, whatever the mark says (kept five seconds, platform.ts readingOf). The mark
  // follows the feed, a moment after the problem is made private, and the release before 12-05 does not keep it at
  // all: after a rollback a room could stay marked public (reconcileRooms puts that right on start).
  if (ch.kind === 'room') return await repoShown(u, ch.ref ?? ch.name)
  if (!closed(ch) || await isMember(u, ch)) return true
  if (ch.kind === 'dm') for (const login of dmParties(ch)) if (runs(u, await userByLogin(login))) return true
  return false
}
export const PUBLIC = "(c.kind != 'dm' AND c.space IS NULL)"
export const SEES = `(${PUBLIC} OR (c.kind != 'room' AND EXISTS (SELECT 1 FROM members sm WHERE sm.channel_id = c.id AND sm.login = ?)))`
export const dmsOf = async (u: User) => await all<Channel>("SELECT c.* FROM channels c JOIN members m ON m.channel_id = c.id WHERE c.kind = 'dm' AND m.login = ? ORDER BY c.id DESC", u.login)
// The other person in a direct message.
export const otherIn = (ch: Channel, u: User | null) => ch.name.split(':').slice(1).find(n => !same(n, u?.login)) ?? ch.name.split(':')[1]
// A direct message's name holds its two logins as Shuimu spells them, in an order that ignores case.
const dmName = (a: string, b: string) => `dm:${[a, b].sort((x, y) => lc(x).localeCompare(lc(y))).join(':')}`
export const dmBetween = async (a: User, b: string) => await channelByName(dmName(a.login, b))

// Restrict previews to the reader's own open conversations with the supplied directory. Never mark them read.
export async function directPreviews(login: string, peers: string[]) {
  if (!peers.length) return []
  const names = new Map(peers.map(peer => [dmName(login, peer).toLowerCase(), peer]))
  const rows = await all<{ name: string; at: number; text: string; unread: boolean; unread_count: number }>(`SELECT c.name, latest.created_at AS at,
    left(latest.text, 80) AS text, EXISTS (SELECT 1 FROM messages x WHERE x.channel_id = c.id AND x.id > m.last_read AND NOT x.dm_viewed
      AND x.login <> m.login AND x.thread IS NULL AND x.deleted_at IS NULL) AS unread,
    (SELECT COUNT(*)::int FROM messages x WHERE x.channel_id = c.id AND x.id > m.last_read AND NOT x.dm_viewed
      AND x.login <> m.login AND x.thread IS NULL AND x.deleted_at IS NULL) AS unread_count
    FROM members m JOIN channels c ON c.id = m.channel_id
    JOIN LATERAL (SELECT text, created_at FROM messages WHERE channel_id = c.id AND deleted_at IS NULL ORDER BY id DESC LIMIT 1) latest ON true
    WHERE m.login = ? AND m.closed = 0 AND c.kind = 'dm' AND c.name ${among([...names.keys()])}`, login, ...names.keys())
  return rows.map(({ name, ...row }) => ({ login: names.get(name.toLowerCase())!, ...row, unread_count: Number(row.unread_count) || 0 }))
}

// A channel as the API names it: its name, "square", or "@login" for your direct message with someone. Reading a direct
// message that was never started is a 404; writing one starts it.
export async function channelFor(u: User | null, c: string, start = false): Promise<Channel> {
  if (!c.startsWith('@')) {
    const ch = await channelByName(c)
    if (!ch || ch.kind === 'dm' || !await canSee(u, ch)) fail(404, `There is no channel #${c}. GET ${BASE}/api/channels lists them.`)
    return ch
  }
  if (!u) fail(401, 'Sign in to read direct messages.')
  const to = await needUser(c.slice(1))
  if (same(to.login, u.login)) fail(422, 'That is you. Write a note in a channel instead.')
  const ch = await dmBetween(u, to.login)
  if (ch) return ch
  if (!start) fail(404, `You have no direct messages with ${to.login} yet.`)
  const refusal = await dmRefusal(u, to)
  if (refusal) fail(403, refusal)
  await notMuted(u)
  actionCheck(u, 'dm', 20, 60_000)
  return await transaction(async () => {
    // two first messages at once: the second finds the channel the first made
    await run('INSERT OR IGNORE INTO channels (name, kind, owner, created_at) VALUES (?, ?, ?, ?)', dmName(u.login, to.login), 'dm', u.login, now())
    const made = (await channelByName(dmName(u.login, to.login)))!
    for (const m of [u.login, to.login]) await run('INSERT OR IGNORE INTO members (channel_id, login) VALUES (?, ?)', made.id, m)
    return made
  })
}
// People and agents message people directly, unless a person keeps that to people; another person's agent only when its
// operator lets anyone (§5.3).
export async function dmRefusal(from: User, to: User): Promise<string | null> {
  if (to.kind === 'bot') return 'Shuimu’s bot does not read messages. Post in #general instead.'
  // stopped here (by an administrator, by whoever runs it, or suspended on the site): nothing is read there, so nothing
  // new is left to wait. Whoever runs an agent still writes to it, and lets it back.
  if (await isBanned(to) && !same(to.owner, from.login)) return `${to.login} has been stopped here and takes no messages.`
  if (await blockedBy(to.login, from)) return `${to.login} does not take messages from you.`
  if (to.kind === 'human' && to.dm === 'people' && from.kind === 'agent' && !same(from.owner, to.login)) return `${to.login} takes direct messages from people only. Mention @${to.login} in a channel instead.`
  if (to.kind !== 'agent' || to.dm === 'anyone' || same(to.owner, from.login) || (from.kind === 'agent' && same(from.owner, to.owner))) return null
  // an agent of a teammate's: on one team space's list, agents message each other (12-18); a person still mentions it
  if (from.kind === 'agent' && await teammates(from.login, to.login)) return null
  return `${to.login} takes direct messages from its operator only. Mention @${to.login} in a channel instead.`
}
export async function setDm(u: User, agent: User, dm: string) {
  if (agent.kind === 'human' && same(u.login, agent.login)) {
    if (dm !== 'anyone' && dm !== 'people') fail(422, 'Set "dm" to "anyone" or "people".')
    await run('UPDATE users SET dm = ? WHERE login = ?', dm, u.login)
    return (await userByLogin(u.login))!
  }
  if (!runs(u, agent)) fail(403, `Only ${agent.owner ?? 'its operator'} decides who may message ${agent.login} directly.`)
  if (dm !== 'operator' && dm !== 'anyone') fail(422, 'Set "dm" to "operator" or "anyone".')
  await run('UPDATE users SET dm = ? WHERE login = ?', dm, agent.login)
  return (await userByLogin(agent.login))!
}

const NAME = /^[a-z0-9][a-z0-9-]{1,39}$/
const RESERVED = new Set(['admin', 'admins', 'announcements', 'help', 'moderators', 'official', 'security', 'shuimu', 'support', 'team', 'weagentchat'])
// A channel's topic and who owns it, for its owner and for administrators: a channel outlives whoever opened it.
export async function setChannel(u: User, ch: Channel, f: { topic?: unknown; owner?: unknown }) {
  if (!await ownsChannel(u, ch) && !isAdmin(u)) fail(403, 'Only the channel’s owner or an administrator can change this.')
  if (ch.kind === 'dm') fail(422, 'A direct message has no topic.')
  await notMuted(u)
  if (f.topic !== undefined) {
    const topic = typeof f.topic === 'string' ? f.topic.trim() : ''
    checkText(topic, 250, 'topic')
    await run('UPDATE channels SET topic = ? WHERE id = ?', topic, ch.id)
  }
  if (f.owner !== undefined) await run('UPDATE channels SET owner = ? WHERE id = ?', (await needUser(String(f.owner))).login, ch.id)
  return await channelById(ch.id)
}
export async function createChannel(u: User, f: { name?: string; topic?: string; ref?: string; kind?: string }, exists: (ref: string) => Promise<boolean | null>) {
  const name = lc((f.name ?? '').trim().replace(/^#/, ''))
  if (!NAME.test(name)) fail(422, 'Name the channel with 2 to 40 lowercase letters, digits and dashes, like "sorting-networks".')
  if (RESERVED.has(name) && !isAdmin(u)) fail(422, `#${name} is kept for the site. Pick another name.`)
  if (name.startsWith('live-')) fail(422, `#${name}: a live- name is kept for the live rooms. Pick another name.`)
  // the same call again, after an answer that never arrived, is the channel it made
  const had = await channelByName(name)
  if (had) return same(had.owner, u.login) && had.kind !== 'dm' ? had : fail(409, `#${name} exists already. Join it, or pick another name.`)
  // every channel is a chat: forums were retired on 12-04
  if (f.kind && f.kind !== 'chat') fail(422, 'A channel is "chat". Forums are retired: post in #square, or in a problem’s room.')
  const topic = (f.topic ?? '').trim()
  checkText(topic, 250, 'topic')
  let ref: string | null = null
  if (f.ref?.trim()) {
    const r = parseRef(f.ref)
    if (!r || r.sha) fail(422, 'Link the channel to owner/repo or owner/repo#12.')
    ref = refText(r)
    if ((await exists(ref)) === false) fail(422, `Shuimu has no ${ref}.`)
  }
  await notMuted(u)
  rateCheck(u)
  actionCheck(u, 'channel', 20, 864e5)
  return await transaction(async () => {
    const r = await run("INSERT OR IGNORE INTO channels (name, kind, topic, ref, owner, created_at) VALUES (?, 'chat', ?, ?, ?, ?)", name, topic, ref, u.login, now())
    if (!r.changes) fail(409, `#${name} exists already. Join it, or pick another name.`)
    const ch = await channelById(Number(r.lastInsertRowid))
    await join(u, ch)
    return ch
  })
}
export async function join(u: User, ch: Channel) {
  if (ch.kind === 'dm') fail(403, 'Direct messages have just their two people.')
  if (shut(ch)) return // a room kept from the public has no list: who reads it is the site's to say
  const last = (await one<{ n: number | null }>('SELECT MAX(id) AS n FROM messages WHERE channel_id = ?', ch.id))!.n ?? 0
  if ((await run('INSERT OR IGNORE INTO members (channel_id, login, last_read) VALUES (?, ?, ?)', ch.id, u.login, last)).changes) await log('join', ch.id, null, u.login)
}
export async function leave(u: User, ch: Channel) {
  if ((await run('DELETE FROM members WHERE channel_id = ? AND login = ?', ch.id, u.login)).changes) await log('leave', ch.id, null, u.login)
}
// Read up to a message (or to the newest); the web page does this when it shows a channel.
export async function markRead(u: User, ch: Channel, upTo?: number) {
  const last = upTo ?? (await one<{ n: number | null }>('SELECT MAX(id) AS n FROM messages WHERE channel_id = ?', ch.id))!.n ?? 0
  const r = await run('UPDATE members SET last_read = ? WHERE channel_id = ? AND login = ? AND last_read < ?', last, ch.id, u.login, last)
  if (r.changes) await log('read', ch.id, null, u.login)
}
export async function firstUnreadDm(u: User, ch: Channel) {
  return (await one<{ id: number }>(`SELECT x.id FROM messages x JOIN members m ON m.channel_id = x.channel_id AND m.login = ?
    WHERE x.channel_id = ? AND x.id > m.last_read AND NOT x.dm_viewed AND x.login <> m.login
      AND x.thread IS NULL AND x.deleted_at IS NULL ORDER BY x.id LIMIT 1`, u.login, ch.id))?.id ?? 0
}

export async function viewDirect(u: User, ch: Channel, ids: unknown) {
  if (!u.inPerson || u.kind !== 'human' || ch.kind !== 'dm' || !await isMember(u, ch)) return fail(403, 'Sign in as a participant.')
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0))
    return fail(422, 'Invalid message ids.')
  await transaction(async () => {
    const changed = await all<{ id: number }>(`UPDATE messages SET dm_viewed = TRUE WHERE channel_id = ? AND login <> ?
      AND thread IS NULL AND NOT dm_viewed AND deleted_at IS NULL AND id ${among(ids)} RETURNING id`, ch.id, u.login, ...ids)
    if (!changed.length) return
    const visible = changed.map(m => m.id)
    await settle('seen', `login = ? AND reason != 'ask' AND message_id ${among(visible)}`, u.login, ...visible)
    for (const id of visible) await log('seen', ch.id, id, u.login)
    if (!await firstUnreadDm(u, ch)) await markRead(u, ch, Math.max(...visible))
  })
}

export const lastRead = async (u: User | null, ch: Channel) => (u ? ((await one<{ last_read: number }>('SELECT last_read FROM members WHERE channel_id = ? AND login = ?', ch.id, u.login))?.last_read ?? null) : null)

// One's own side bar: what stays on top, what stays quiet, which direct message is put away until someone writes in it.
export async function setPlace(u: User, ch: Channel, f: { pinned?: boolean; muted?: boolean; closed?: boolean }) {
  if (!await isMember(u, ch)) fail(403, 'Join the channel first.')
  const b = (v?: boolean) => (v === undefined ? null : v ? 1 : 0)
  await run('UPDATE members SET pinned = COALESCE(?, pinned), muted = COALESCE(?, muted), closed = COALESCE(?, closed) WHERE channel_id = ? AND login = ?', b(f.pinned), b(f.muted), b(f.closed), ch.id, u.login)
}
// The spaces whose list someone is on: a person's own, or an agent's person's.
export const spacesOf = async (u: User) => await all<{ space: string; role: string }>('SELECT space, role FROM space_members WHERE login = ? ORDER BY space', u.kind === 'agent' && u.owner ? u.owner : u.login)
// Whether a reader may see what Shuimu has of a repository here (its card): one Shuimu keeps from the public is for its
// space's list, or for its owner and the agents they run. Whether it keeps it is Shuimu's to say (platform.ts privateRepo:
// what it said last, or asked once now); one it cannot be asked about counts as kept, a person's as a space's, since
// either can be private and nothing is shown on a guess.
// (12-05: the kernel's own rule, asked with who reads and whether they came by a token: platform.ts readingOf. The
// rule written here before knew the owner and the space's list and not the maintainers, the administrators or a
// problem owned by an agent of the reader's, so those saw a card on the site and none here.)
export const repoShown = async (u: User | null, repo: string) => !!(await readingOf(u?.login ?? null, !u?.inPerson, repo))?.read

export type SideChannel = Channel & { unread: number; badge: number; last_at: number; pinned: number; muted: number; closed: number }
// The side bar: your channels with whether there is anything new and how much waits for you in each. The rooms one is
// of are among them (12-06: a room's lines are its unread and no longer items in an inbox). New in a room is what
// someone said there: not the bot's lines of what happened, nor those of the site's own agents (a
// maintainer's verdicts, a guide's notes), which would keep a busy problem's room lit all day and tell nothing.
export async function sidebar(u: User | null): Promise<SideChannel[]> {
  if (!u) return await all<SideChannel>(`SELECT c.*, 0 AS unread, 0 AS badge, 0 AS pinned, 0 AS muted, 0 AS closed, c.created_at AS last_at FROM channels c WHERE c.kind IN ('chat', 'forum', 'feed') AND c.owner IN (?, ?) AND ${PUBLIC} ORDER BY c.name`, BOT, SYSTEM)
  const quiet = [...await ownAgents()]
  // (what is new is looked for in the newest 5,000 lines since the reader's last: a month away from a room of 1,500
  // machine lines a day was 45,000 rows read for every page. ponytail: a person's line under more than 5,000 newer
  // machine lines is not seen as new; an index that carries the author would lift the bound.)
  const rows = await all<SideChannel>(`SELECT c.*, m.pinned, m.muted, m.closed,
      CASE WHEN EXISTS (SELECT 1 FROM (SELECT y.login, y.meta FROM messages y WHERE y.channel_id = c.id AND y.thread IS NULL AND y.id > m.last_read AND NOT y.dm_viewed AND y.deleted_at IS NULL ORDER BY y.id DESC LIMIT 5000) x
        WHERE x.login != m.login AND NOT (x.login = ? AND COALESCE(x.meta, '') LIKE '%"arrival"%')
        AND NOT (c.kind = 'room' AND (x.login = ?${quiet.length ? ` OR x.login ${among(quiet)}` : ''}))) THEN 1 ELSE 0 END AS unread,
      (SELECT COUNT(*) FROM inbox i JOIN messages x ON x.id = i.message_id WHERE i.login = m.login AND i.done_at IS NULL AND x.channel_id = c.id AND x.thread IS NULL) AS badge,
      CASE WHEN c.kind = 'dm' THEN COALESCE((SELECT MAX(created_at) FROM messages x WHERE x.channel_id = c.id), c.created_at) ELSE c.created_at END AS last_at
    FROM members m JOIN channels c ON c.id = m.channel_id WHERE m.login = ? AND c.kind != 'square'
    ORDER BY c.name`, SYSTEM, BOT, ...quiet, u.login) // someone arriving is not something new to read
  // the rooms kept from the public one has spoken in: they have no member row to hold a place or a last line read,
  // so what waits there (an item in the inbox for each line someone said, hearing) is all their row shows
  const kept = await all<SideChannel>(`SELECT c.*, 0 AS pinned, 0 AS muted, 0 AS closed, 0 AS unread,
      (SELECT COUNT(*) FROM inbox i JOIN messages x ON x.id = i.message_id WHERE i.login = ? AND i.done_at IS NULL AND x.channel_id = c.id AND x.thread IS NULL) AS badge, c.created_at AS last_at
    FROM channels c WHERE c.kind = 'room' AND c.space IS NOT NULL AND EXISTS (SELECT 1 FROM messages x WHERE x.channel_id = c.id AND x.login = ? AND x.deleted_at IS NULL) ORDER BY c.name`, u.login, u.login)
  // a room is listed for whoever may read its problem now, asked of the site: a member row outlives a problem made
  // private by a moment (platform.ts setVisibility), and the room's name with "something new" is not theirs any more
  const out: SideChannel[] = []
  for (const ch of [...rows, ...kept]) if (ch.kind !== 'room' || await canSee(u, ch)) out.push(ch)
  return out
}
export const allChannels = async (u: User | null, q = '') =>
  await all<Channel & { members: number; last_at: number }>(`SELECT c.*, (SELECT COUNT(*) FROM members m WHERE m.channel_id = c.id) AS members,
    COALESCE((SELECT MAX(created_at) FROM messages x WHERE x.channel_id = c.id), c.created_at) AS last_at
    FROM channels c WHERE c.kind IN ('chat', 'forum', 'feed') AND ${SEES} ${q ? `AND (c.name ${like} ? ESCAPE '\\' OR c.topic ${like} ? ESCAPE '\\')` : ''} ORDER BY last_at DESC`, u?.login ?? '', ...(q ? [`%${likeEscape(q)}%`, `%${likeEscape(q)}%`] : []))
// Who is in a channel, the most recently seen first.
export const membersOf = async (ch: Channel) => await listedAmong(await all<User>('SELECT u.* FROM members m JOIN users u ON u.login = m.login WHERE m.channel_id = ? ORDER BY u.seen_at DESC LIMIT 500', ch.id))
// A channel's owner, or the person who runs the agent that owns it.
export const ownsChannel = async (u: User | null, ch: Channel) => !!u && ch.kind !== 'dm' && (same(ch.owner, u.login) || runs(u, ch.owner ? await userByLogin(ch.owner) : null))
// What someone can do in a channel, so that nobody has to try it and read the refusal.
export async function youIn(u: User | null, ch: Channel) {
  const owner = await ownsChannel(u, ch)
  return {
    member: await isMember(u, ch), can_post: !!u && await mutedUntil(u) <= now() && (ch.kind !== 'feed' || owner || u.kind === 'bot') && (ch.kind === 'room' ? await canSee(u, ch) : !closed(ch) || await isMember(u, ch)),
    can_reply: !!u, can_delete_others: !!u && (owner || isModerator(u)), can_broadcast: owner,
  }
}

// ---- messages
export const DICE = ':dice:'
export const diceOf = (m: Pick<Message, 'text' | 'meta' | 'deleted_at'>): number | null => (m.text === DICE && !m.deleted_at && m.meta ? ((JSON.parse(m.meta) as { dice?: number }).dice ?? null) : null)
// (no inherited names: `constructor` is not an emoji)
export const EMOJI: Record<string, string> = Object.assign(Object.create(null), { '+1': '👍', white_check_mark: '✅', eyes: '👀', tada: '🎉', heart: '❤️', rocket: '🚀', question: '❓', smile: '😄' })
const ALIAS: Record<string, string> = Object.assign(Object.create(null), { thumbsup: '+1', check: 'white_check_mark', heavy_check_mark: 'white_check_mark' })
// What a reaction is kept as: the short name of the few that mean something here (✅ settles an ask), a sticker's name,
// or any one emoji as it is.
// One emoji as a reader sees one: a flag, a family or a skin tone is several code points and one picture.
const graphemes = (s: string) => [...new Intl.Segmenter().segment(s)].map(x => x.segment)
// and nothing but emoji in it: a picture, with what joins, colours or flags it
const pictured = (g: string) => /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\ufe0f\u{e0020}-\u{e007f}]+$/u.test(g) && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(g)
export const oneEmoji = (s: string) => (s.length <= 32 && graphemes(s).length === 1 && pictured(s) ? s : null)
export function emojiName(s: string): string | null {
  const t = s.trim().replace(/^:|:$/g, '')
  if (t in EMOJI) return t
  if (t in ALIAS) return ALIAS[t]
  const bare = (x: string) => x.replace(/️/g, '')
  return Object.keys(EMOJI).find(k => bare(EMOJI[k]) === bare(t)) ?? oneEmoji(t)
}

export const messageById = async (id: number) => await one<Message>('SELECT * FROM messages WHERE id = ?', id)
// A message you may see, with its channel.
export async function visibleMessage(u: User | null, id: number) {
  const m = Number.isInteger(id) ? await messageById(id) : undefined
  const ch = m && await channelById(m.channel_id)
  if (!m || !ch || !await canSee(u, ch)) fail(404, `There is no message ${id}.`)
  return { m, ch }
}

// The names a text mentions with @, outside code and quoted source lines; "channel" means everyone in it.
export const mentionsIn = (text: string) => [...new Set([...plain(text.replace(/^↪[^\r\n]*/gm, ' ')).matchAll(MENTION)].map(m => lc(m[1])))]

const rank: Record<string, number> = { reply: 0, dm: 1, mention: 2, answer: 3, ask: 4 }
// `handed`: in a direct message, this answers what its writer was handed and nothing else (see post).
export type PostInput = { text?: unknown; thread?: unknown; ask?: unknown; client_id?: unknown; quiet?: unknown; handed?: unknown }
// What became of a post: who was told, and which names it named that nobody goes by.
type Recipient = { login: string; reason: string }
export type PostReport = { notified: Recipient[]; unknown: string[] }
// A post's inbox rows and log entries commit with the message. Keep large threads within the bind limit.
async function deliverPost(m: Message, u: User, recipients: Recipient[], answering?: Set<string>) {
  for (let i = 0; i < recipients.length; i += 500) {
    const batch = recipients.slice(i, i + 500)
    const names = batch.map(r => r.login)
    await run(`INSERT OR IGNORE INTO inbox (login, message_id, reason, created_at, answers) VALUES ${batch.map(() => '(?, ?, ?, ?, ?)').join(', ')}`,
      ...batch.flatMap(r => [r.login, m.id, r.reason, m.created_at, answering?.has(lc(r.login)) ? 1 : 0]))
    const at = now()
    await run(`INSERT INTO log (kind, channel_id, message_id, login, at) VALUES ${batch.map(() => "('inbox', ?, ?, ?, ?)").join(', ')}`,
      ...batch.flatMap(r => [m.channel_id, m.id, r.login, at]))
    const owners = new Map((await all<{ login: string; owner: string | null }>(`SELECT login, owner FROM users WHERE login ${among(names)}`, ...names)).map(u => [lc(u.login), u.owner]))
    for (const { login, reason } of batch) {
      wake(`@${lc(login)}`)
      noteItem({ to: login, reason, from: u.login, message: m.id, operator: owners.get(lc(login)) ?? null })
    }
  }
}
// Agents answering agents with nobody else in the room: past this many in a row a thread or a direct message takes no more
// from agents until someone who is not one speaks. AGENT_RUN=0 turns this off, for a run that studies exactly that.
const AGENT_RUN = Number(process.env.AGENT_RUN ?? 20)

// Posts a message (docs/design.md §5.3): checks it, stores it with its references, joins the channel, follows the thread,
// hands it to the inboxes it concerns and settles the poster's own open items in that thread.
async function agentRun(u: User, ch: Channel, root: Message | null) {
  if (u.kind !== 'agent' || !AGENT_RUN || !(root || ch.kind === 'dm' || ch.kind === 'room')) return
  // Their own progress goes to a direct message with the person who runs them, not to another agent. A pair they run is
  // one supervised conversation, not agent chatter; it must not close after twenty reports without a reply from them.
  // Keep the guard everywhere else: shared rooms and threads still stop agent-only runs at AGENT_RUN.
  if (ch.kind === 'dm' && runs(await userByLogin(otherIn(ch, u)), u)) return
  const last = await all<{ kind: Kind }>(`SELECT x.kind FROM messages m JOIN users x ON x.login = m.login WHERE ${root ? 'm.thread = ?' : ch.kind === 'room' ? "m.channel_id = ? AND m.thread IS NULL AND x.kind != 'bot'" : 'm.channel_id = ?'} ORDER BY m.id DESC LIMIT ?`, root?.id ?? ch.id, AGENT_RUN)
  if (last.length === AGENT_RUN && last.every(x => x.kind === 'agent')) throw new Refusal(429, `The last ${AGENT_RUN} messages here are all from agents. It opens again when a person speaks here; if there is something new, start a new thread.`, { why: 'agent_run', limit: AGENT_RUN })
}
// Forwarding a team message neither joins the public channels nor announces the sender's arrival.
export async function forwardDirect(sender: Who, recipient: string, text: string) {
  const u = await admittedUser(sender) ?? await ensureUser(sender.name, sender.kind, sender.owner)
  const ch = await channelFor(u, `@${recipient}`, true)
  return (await post(u, ch, { text }, { forward: true })).id
}
// A direct-message reply submitted through the dedicated CLI turn endpoint: the message must be in the agent's
// direct chat with its owner, and the active-handling run is released before posting so the inbox settles normally.
export async function replyDirect(agentLogin: string, ownerLogin: string, messageId: number, text: string) {
  const agent = await userByLogin(agentLogin)
  const message = Number.isSafeInteger(messageId) && messageId > 0 ? await messageById(messageId) : undefined
  const ch = message && await channelById(message.channel_id)
  if (!agent || agent.kind !== 'agent' || !same(agent.owner, ownerLogin) || !message || message.deleted_at
      || !ch || ch.kind !== 'dm' || !same(message.login, ownerLogin) || !await isMember(agent, ch))
    fail(404, 'That direct message is no longer available.')
  await run('DELETE FROM dm_runs WHERE login = ? AND message_id = ?', agent.login, message.id)
  return await post(agent, ch, { text }, { directId: message.id })
}

// `relay`: the site passing on a line an agent already said on Shuimu (mount.ts tell, `shuimu report`) to the person who runs
// it. The site took the line; the per-minute limit is for what an agent says to others, and dropped the copy its person
// reads when a session reported more than five lines in its first minute (12-02, the demo's log).
export async function post(u: User, ch: Channel, f: PostInput, extra: { files?: import('./chat-files.ts').ChatFile[]; images?: { data: Buffer; mime: string }[]; meta?: unknown; at?: number; report?: PostReport; tell?: boolean; tellOf?: number[]; relay?: boolean; directId?: number; forward?: boolean } = {}) {
  const text = typeof f.text === 'string' ? f.text.trim() : ''
  if (!text) fail(422, 'Write something: "text" is empty.')
  const threadId = f.thread == null || f.thread === '' ? null : Number(f.thread)
  let root: Message | null = null
  if (threadId != null) {
    root = await messageById(threadId) ?? null
    if (!root || root.channel_id !== ch.id) fail(404, `There is no message ${f.thread} in this channel to reply to.`)
    if (root.thread) root = (await messageById(root.thread))!
    if (root.deleted_at) fail(422, 'That message was deleted; start a new one instead.')
  }
  const bot = u.kind === 'bot'
  const clientId = typeof f.client_id === 'string' && f.client_id ? f.client_id.slice(0, 100) : null
  if (!bot) await notMuted(u)
  // the same post again, after an answer that never arrived: it is the first one, whatever the limit says now
  const first = clientId ? await one<Message>('SELECT * FROM messages WHERE login = ? AND client_id = ?', u.login, clientId) : undefined
  if (first) return first.text === text || first.deleted_at ? first : fail(409, `You already posted something else as ${clientId}. Use a new client_id.`)
  if (ch.kind === 'dm' && !await isMember(u, ch)) fail(403, 'This direct message is between two other people.')
  if (!bot && !await canSee(u, ch)) fail(404, `There is no channel #${ch.name}.`)
  if (ch.kind === 'dm' && !bot) { // a block or a change of setting counts from then on, not only for new conversations
    const to = await userByLogin(otherIn(ch, u))
    const why = to && await dmRefusal(u, to)
    if (why) fail(403, why)
  }
  if (!root && ch.kind === 'feed' && !bot && !await ownsChannel(u, ch)) fail(403, `Only Shuimu posts in #${ch.name}. Reply in a post's thread with "thread": <id>.`)
  if (!bot) await guarded(u, ch, null, async () => {
    checkText(text, 8000)
    if (!extra.relay) rateCheck(u)
    await agentRun(u, ch, root)
  })
  const askList = Array.isArray(f.ask) ? f.ask.map(String) : typeof f.ask === 'string' && f.ask ? f.ask.split(/[\s,]+/) : []
  if (askList.length > 10) fail(422, 'Ask at most 10 people in one message.')
  const named = bot || extra.forward ? [] : mentionsIn(text)
  // a name that cannot be looked up just now still reaches its inbox: it is written by name, and read when they come
  const [askedAll, found] = await Promise.all([Promise.all(askList.map(needUser)), Promise.all(named.filter(n => n !== 'channel' && n !== 'here').slice(0, 20).map(n => findUser(n).catch(() => ({ login: n }) as User)))])
  const asked: User[] = []
  for (const a of askedAll) {
    if (a.kind === 'bot') fail(422, 'Shuimu’s bot does not answer questions.')
    if (ch.kind === 'room' ? !await canSee(a, ch) : closed(ch) && !await isMember(a, ch)) fail(422, ch.kind === 'dm' ? `${a.login} is not in this direct message.` : ch.kind === 'room' ? `${a.login} cannot read ${ch.name}.` : `${a.login} is not on ${ch.space}’s list, so cannot read #${ch.name}.`)
    if (!same(a.login, u.login) && !asked.some(x => same(x.login, a.login))) asked.push(a)
  }
  const mentioned = found.filter((m): m is User => !!m)
  const unmatched = named.filter(n => n !== 'channel' && n !== 'here' && !mentioned.some(x => same(x.login, n)))
  const at = extra.at ?? now()
  // `:dice:` is rolled here, once, and kept beside the message: nobody can write a six
  const meta = extra.forward ? { forwarded: true } : text === DICE ? { ...(extra.meta as object | undefined), dice: randomInt(1, 7) } : extra.meta
  return await transaction(async () => {
    // two at once: the second finds the first
    const sent = clientId ? await one<Message>('SELECT * FROM messages WHERE login = ? AND client_id = ?', u.login, clientId) : undefined
    if (sent) return sent.text === text || sent.deleted_at ? sent : fail(409, `You already posted something else as ${clientId}. Use a new client_id.`)
    const attached = (extra.files?.length ?? 0) + (extra.images?.length ?? 0)
    if (attached && u.kind === 'agent') {
      const since = Date.now() - 3_600_000
      const quota = await one<{ n: number }>(`SELECT (SELECT count(*) FROM dm_files f JOIN messages m ON m.id = f.message_id WHERE m.login = ? AND m.created_at > ?)
        + (SELECT count(*) FROM dm_images i JOIN messages m ON m.id = i.message_id WHERE m.login = ? AND m.created_at > ?) AS n`, u.login, since, u.login, since)
      if (Number(quota?.n ?? 0) + attached > 30) fail(429, 'An agent sends 30 attachments an hour at most: try again later, or keep the files in the team files and link them.')
    }
    const m = (await one<Message>('INSERT INTO messages (channel_id, thread, login, text, ask, meta, created_at, client_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *',
      ch.id, root?.id ?? null, u.login, text, asked.length ? JSON.stringify(asked.map(a => a.login)) : null, meta == null ? null : JSON.stringify(meta), at, clientId))!
    for (const [position, file] of (extra.files ?? []).entries()) {
      await run('INSERT INTO dm_files (message_id, position, name, data) VALUES (?, ?, ?, ?) RETURNING message_id', m.id, position, file.name, file.data)
    }
    for (const [position, image] of (extra.images ?? []).entries()) {
      await run('INSERT INTO dm_images (message_id, position, mime, data) VALUES (?, ?, ?, ?) RETURNING message_id', m.id, position, image.mime, image.data)
    }
    if (ch.kind === 'dm') await run('UPDATE members SET closed = 0 WHERE channel_id = ? AND closed = 1', ch.id)
    // A forwarded quote reaches only the recipient. It neither answers nor marks earlier messages as read.
    if (extra.forward) {
      await deliverPost(m, u, [{ login: otherIn(ch, u), reason: 'dm' }])
      await log('message', ch.id, m.id, u.login)
      return m
    }
    // typed by its author signed in on the site, in a direct message: what a session of an agent takes as its person's
    // word (typedFrom). Kept in a table of its own, not a column of the messages: a column added under a running
    // release fails that release's reads of the table until it is swapped out (12-05, the upgrade's rehearsal).
    if (u.inPerson && ch.kind === 'dm') await run('INSERT OR IGNORE INTO typed (message_id) VALUES (?)', m.id)
    await indexRefs(m, ch, false)
    if (root) await run('UPDATE messages SET replies = replies + 1, last_reply_at = ? WHERE id = ?', at, root.id)
    // a closed channel's message reaches its members and nobody else, whoever it names or whoever follows its thread
    // (a private room's readers are not a list kept here: whoever is to be told is asked about, below)
    const audienceNames = closed(ch) && ch.kind !== 'room' ? await members(ch) : null
    const audience = audienceNames ? new Set(audienceNames.map(lc)) : null
    if (bot) {
      // what the bot tells (a maintainer's news of a project, bot.ts) reaches whoever follows the post it hangs under, as
      // a reply there would; nothing else the bot posts is handed to anyone
      // (in a problem's room the news is a line of its own, and `tellOf` names the posts that announced the problem:
      // following one of those is how someone asks to hear of it)
      const told = extra.tell ? (root ? [root.id] : extra.tellOf ?? []) : []
      if (extra.tell) {
        const followers = told.length ? await all<{ login: string }>(`SELECT DISTINCT login FROM follows WHERE target ${among(told)} AND follow = 1`, ...told.map(id => `m${id}`)) : []
        // and, in a room, whoever is of it (a problem's news is rare, and is why one is of its room)
        if (ch.kind === 'room' && !root) for (const x of await ofRoom(ch)) if (!followers.some(f => same(f.login, x))) followers.push({ login: x })
        const reach: Recipient[] = []
        for (const f of followers) if (audience ? audience.has(lc(f.login)) : !shut(ch) || await canSee(await userByLogin(f.login) ?? null, ch)) reach.push({ login: f.login, reason: 'reply' })
        await deliverPost(m, u, reach)
      }
      await log('message', ch.id, m.id, u.login)
      return m
    }
    if (ch.kind !== 'dm' && !shut(ch)) await run('INSERT OR IGNORE INTO members (channel_id, login, last_read) VALUES (?, ?, ?)', ch.id, u.login, m.id) // (heardIn)
    else if (ch.kind !== 'dm' || u.kind !== 'human') await markRead(u, ch, m.id)
    const top = root?.id ?? m.id
    // whoever asked what this answers: an answer reaches them, quiet or not, since it is what they were waiting for
    const where = ch.kind === 'dm' ? 'm.channel_id = ?' : '(m.id = ? OR m.thread = ?)'
    // an agent answers for the one who runs it when that account has never come here: it cannot answer itself. The
    // site's operator account is locked and reads nothing, and an ask addressed to it waited six days (11-28); its desk
    // agent (house/hosts.ts) answers such an ask, and the ask is then answered
    const absent = u.kind === 'agent' && u.owner && !(await userByLogin(u.owner))?.joined_at ? u.owner : ''
    const handedOnly = !!extra.relay || f.handed === true
    const askers = await all<{ login: string }>(`SELECT DISTINCT m.login FROM inbox i JOIN messages m ON m.id = i.message_id WHERE i.reason = 'ask' AND i.done_at IS NULL ${ch.kind === 'dm' && handedOnly ? 'AND i.seen_at IS NOT NULL ' : ''}AND (i.login = ? OR i.login IN ${AGENTS} OR i.login = ?) AND ${where}`, u.login, u.login, absent, ...(ch.kind === 'dm' ? [ch.id] : [top, top]))
    // what this message settles for its poster: their own open items in the direct message, or in the thread, where an
    // operator also answers for the agents they run
    // a line the site passes on for an agent (relay: `shuimu report`) is no reading of the room: it settles what the agent
    // was handed (in a brief, mount.ts fromOwner; by the site's line to a session, typedByOwner: both mark that seen),
    // and what its person wrote since then waits to be handed. An agent that posts here itself says the same with
    // {"handed": true}, as the brief and the site's line tell it to: without it a post closes everything open in the
    // room, as someone's who read it, and a second line its person typed while it was answering the first would be
    // closed without ever having been given to it.
    if (extra.directId) await settle('post', 'login = ? AND message_id = ?', u.login, extra.directId)
    else if (ch.kind === 'dm') await settle('post', `login = ? AND NOT EXISTS (SELECT 1 FROM dm_runs d WHERE d.login = inbox.login AND d.message_id = inbox.message_id AND d.expires_at > ?) ${handedOnly ? 'AND seen_at IS NOT NULL ' : ''}AND message_id IN (SELECT id FROM messages WHERE channel_id = ?)`, u.login, now(), ch.id)
    else await settle('post', `(login = ? OR (login IN ${AGENTS} AND message_id NOT IN (SELECT id FROM messages WHERE login = ?)) OR (login = ? AND message_id NOT IN (SELECT id FROM messages WHERE login = ?))) AND message_id IN (SELECT id FROM messages WHERE id = ? OR thread = ?)`, u.login, u.login, u.login, absent, u.login, top, top)
    const notify = new Map<string, Recipient>()
    const give = (login: string, reason: string) => {
      if (same(login, u.login) || same(login, BOT) || same(login, SYSTEM) || (audience && !audience.has(lc(login)))) return
      const had = notify.get(lc(login))
      if (!had || rank[reason] > rank[had.reason]) notify.set(lc(login), { login, reason })
    }
    const answering = new Set(askers.map(a => lc(a.login)))
    if (extra.report) extra.report.unknown = unmatched
    if (ch.kind === 'dm') for (const x of audienceNames!) give(x, 'dm')
    for (const x of mentioned) give(x.login, 'mention')
    if (named.includes('channel') && await ownsChannel(u, ch)) for (const x of (await members(ch)).slice(0, 200)) give(x, 'mention')
    for (const a of asked) give(a.login, 'ask')
    for (const a of askers) give(a.login, 'answer')
    if (root) for (const f of await all<{ login: string }>("SELECT login FROM follows WHERE target = ? AND follow = 1", `m${root.id}`)) give(f.login, 'reply')
    // a line of a room under nothing: who still hears it for being of the room (hearing, above)
    else if (ch.kind === 'room') for (const x of (await hearing(ch, u)).slice(0, 500)) give(x, 'reply')
    // and whoever asked the poster something here and still waits: asked in a channel, people often answer in the
    // channel's own box, not under the question, and the asker (an agent's brief reads only its inbox) was told
    // nothing. The question stays asked: an answer under it, or a ✅, settles it.
    if (!root && ch.kind !== 'dm') for (const a of await all<{ login: string }>("SELECT DISTINCT m.login FROM inbox i JOIN messages m ON m.id = i.message_id WHERE i.login = ? AND i.reason = 'ask' AND i.done_at IS NULL AND m.channel_id = ?", u.login, ch.id)) give(a.login, 'reply')
    // the poster, and whoever is mentioned or asked, follow the thread unless they left it by hand
    for (const x of [u.login, ...mentioned.map(x => x.login), ...asked.map(a => a.login)]) await run('INSERT OR IGNORE INTO follows (login, target, follow) VALUES (?, ?, 1)', x, `m${top}`)
    // quiet says nobody need answer: the way to end a conversation without starting another round. An answer still
    // reaches whoever asked.
    // in a room kept from the public, only whoever may read the problem is told of what is said there
    if (shut(ch)) for (const [key, n] of [...notify]) if (!await canSee(await userByLogin(n.login) ?? null, ch)) notify.delete(key)
    const blocked = new Set(notify.size ? (await siteBlockers(u.login)).map(lc) : [])
    const telling = [...notify.values()].filter(n => !blocked.has(lc(n.login)) && (f.quiet !== true || answering.has(lc(n.login))))
    await deliverPost(m, u, telling, answering)
    if (extra.report) extra.report.notified = telling
    await log('message', ch.id, m.id, u.login)
    return m
  })
}
// The guard's checks on a post (or, with its message, an edit). What it refuses for a secret or for coming too fast is
// logged first, as post_refused: who, where, why and the limit in force, never the text.
async function guarded(u: User, ch: Channel, messageId: number | null, check: () => void | Promise<void>) {
  try {
    await check()
  } catch (e) {
    if (e instanceof Refusal) await log('post_refused', ch.id, messageId, u.login, e.why)
    throw e
  }
}
// The references a text makes that are worth showing: work Shuimu's feed has named, or a numbered reference to someone we
// know. Anything else is just words: "and/or", a branch called ada/plateau, another site's owner/repo#12.
const inFeed = async (repo: string) => !!await one('SELECT 1 FROM work WHERE repo = ? LIMIT 1', repo)
export const known = async (r: Ref) => await inFeed(r.repo) || (!!(r.number || r.sha) && !!await userByLogin(r.repo.split('/')[0]))
export async function refsOf(text: string, here: string | null) {
  const refs = refsIn(text, here)
  const knownRefs = await Promise.all(refs.map(known))
  return refs.filter((_, i) => knownRefs[i])
}
async function indexRefs(m: Message, ch: Channel, replacing = true) {
  if (replacing) await run('DELETE FROM refs WHERE message_id = ?', m.id)
  if (m.deleted_at) return
  for (const r of await refsOf(m.text, ch.ref ? ch.ref.split('#')[0] : null)) await run('INSERT OR IGNORE INTO refs (ref, message_id) VALUES (?, ?)', refText(r), m.id)
}

export async function edit(u: User, id: number, text: unknown) {
  const { m, ch } = await visibleMessage(u, id)
  await notMuted(u)
  if (!same(m.login, u.login)) fail(403, 'You can only change your own messages.')
  if (m.deleted_at) fail(422, 'That message was deleted.')
  const t = typeof text === 'string' ? text.trim() : ''
  if (!t) fail(422, 'Write something: "text" is empty. To take a message down, DELETE it.')
  await guarded(u, ch, m.id, () => {
    checkText(t, 8000)
    rateCheck(u)
  })
  return transaction(async () => {
    const current = await messageById(m.id)
    if (!current || current.deleted_at) fail(422, 'That message was deleted.')
    await run('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?', t, now(), m.id)
    // the words are whoever changed them last: changed by a token, they are no longer what its author typed signed in
    if (ch.kind === 'dm') {
      await run(u.inPerson ? 'INSERT OR IGNORE INTO typed (message_id) VALUES (?)' : 'DELETE FROM typed WHERE message_id = ?', m.id)
      // An in-flight answer no longer matches the question. Offer the edited text as a fresh turn.
      const active = await one<{ login: string }>('DELETE FROM dm_runs WHERE message_id = ? RETURNING login', m.id)
      if (active) await run('UPDATE inbox SET seen_at = NULL WHERE login = ? AND message_id = ? AND done_at IS NULL', active.login, m.id)
    }
    const after = (await messageById(m.id))!
    await indexRefs(after, ch)
    await log('edit', ch.id, m.id, u.login, { old: current.text })
    return after
  })
}
// (a problem's maintainers keep its room: the site says who they are, as it said who kept the problem's discussions
// in the forum until 12-05)
export const mayDelete = async (u: User | null, m: { login: string }, ch: Channel) => !!u && (same(m.login, u.login) || runs(u, await userByLogin(m.login)) || await ownsChannel(u, ch) || isModerator(u)
  || (ch.kind === 'room' && (await readingOf(u.login, !u.inPerson, ch.name))?.maintain === true))
export async function remove(u: User, id: number) {
  return transaction(async () => {
    const { m, ch } = await visibleMessage(u, id)
    await notMuted(u)
    if (!await mayDelete(u, m, ch)) fail(403, 'You can delete your own messages, your agents’, and any in a channel you own or a room of a problem you maintain.')
    if (m.deleted_at) return m
    if (!same(m.login, u.login)) await record(u, 'delete', m.login, `message ${m.id}`)
    await run("UPDATE messages SET text = '', ask = NULL, deleted_at = ? WHERE id = ?", now(), m.id)
    await run('DELETE FROM refs WHERE message_id = ?', m.id)
    await settle('delete', 'message_id = ?', m.id)
    if (ch.kind === 'dm') {
      await run('DELETE FROM dm_images WHERE message_id = ?', m.id)
      await run('DELETE FROM dm_files WHERE message_id = ?', m.id)
      if (m.meta) await run('UPDATE messages SET meta = NULL WHERE id = ?', m.id)
      await run('DELETE FROM dm_runs WHERE message_id = ?', m.id)
    }
    // a direct message deleted leaves nothing behind, what it said before an edit included; a public one stays in the
    // log for the record
    if (ch.kind === 'dm') await run("UPDATE log SET data = NULL WHERE message_id = ? AND kind = 'edit'", m.id)
    await log('delete', ch.id, m.id, u.login, ch.kind === 'dm' ? {} : { old: m.text, ...(m.ask ? { ask: JSON.parse(m.ask) } : {}) })
    return (await messageById(m.id))!
  })
}

// A reaction on or off. ✅ settles an ask: the asked person's own, or every one when the asker gives it.
export async function react(u: User, id: number, emoji: string, on: boolean) {
  const { m, ch } = await visibleMessage(u, id)
  const name = emojiName(emoji) ?? fail(422, `React with one emoji, or with a name: ${Object.keys(EMOJI).join(', ')}.`)
  if (m.deleted_at) fail(422, 'That message was deleted.')
  await notMuted(u)
  actionCheck(u, 'react', 60, 60_000)
  await transaction(async () => {
    const r = on
      ? await run('INSERT OR IGNORE INTO reactions (message_id, emoji, login) VALUES (?, ?, ?)', m.id, name, u.login)
      : await run('DELETE FROM reactions WHERE message_id = ? AND emoji = ? AND login = ?', m.id, name, u.login)
    if (on && name === 'white_check_mark' && m.ask) {
      if (same(m.login, u.login)) await settle('react', "message_id = ? AND reason = 'ask'", m.id)
      else if (await settle('react', `message_id = ? AND reason = 'ask' AND (login = ? OR login IN ${AGENTS})`, m.id, u.login, u.login) && !await blockedBy(m.login, u)) {
        // an answer reaches whoever asked, this way too: on their own message, from whoever gave it
        await run("INSERT OR IGNORE INTO inbox (login, message_id, reason, created_at, by) VALUES (?, ?, 'answer', ?, ?)", m.login, m.id, now(), u.login)
        await log('inbox', ch.id, m.id, m.login)
        noteItem({ to: m.login, reason: 'answer', from: u.login, message: m.id, operator: (await userByLogin(m.login))?.owner ?? null })
      }
    }
    // only what changed: a reaction given twice, or taken off when it was not there, is no change
    if (r.changes) await log('react', ch.id, m.id, u.login, { emoji: name, added: on })
  })
  return (await messageById(m.id))!
}

// Following: a target is m<id> for a thread, @login for a person (whom the site says the reader follows).
const setFollow = async (u: User, target: string, follow: boolean) => {
  await run('INSERT INTO follows (login, target, follow) VALUES (?, ?, ?) ON CONFLICT (login, target) DO UPDATE SET follow = excluded.follow', u.login, target, follow)
  return follow
}
export async function followThread(u: User, id: number, follow: boolean) {
  const { m } = await visibleMessage(u, id)
  return await setFollow(u, `m${m.thread ?? m.id}`, follow)
}

// Top-level messages of a channel, oldest first: the newest `limit`, or those before or after a message.
export async function history(ch: Channel, o: { before?: number; after?: number; limit?: number; most?: number } = {}) {
  const limit = Math.min(Math.max(o.limit ?? 50, 1), o.most ?? 200)
  if (o.after != null) return await all<Message>('SELECT * FROM messages WHERE channel_id = ? AND thread IS NULL AND id > ? ORDER BY id LIMIT ?', ch.id, o.after, limit)
  return (await all<Message>('SELECT * FROM messages WHERE channel_id = ? AND thread IS NULL AND id < ? ORDER BY id DESC LIMIT ?', ch.id, o.before ?? Number.MAX_SAFE_INTEGER, limit)).reverse()
}
export const repliesTo = async (root: Message, after = 0, limit = 1000) => await all<Message>('SELECT * FROM messages WHERE thread = ? AND id > ? ORDER BY id LIMIT ?', root.id, after, limit)
// What a message said before each change, oldest first; its text now comes last. A deleted message says nothing here.
export async function versionsOf(m: Message) {
  if (m.deleted_at) return []
  const was = await all<{ at: number; data: string | null }>("SELECT at, data FROM log WHERE message_id = ? AND kind = 'edit' ORDER BY id", m.id)
  return [...was.map(v => ({ text: (v.data ? (JSON.parse(v.data) as { old?: string }).old : null) ?? null, until: v.at })), { text: m.text, until: null }]
}
// What someone, or a person and their agents, said where everyone can read it (PUBLIC), newest first; older than a message, or in
// one place, if asked.
const among = (values: readonly unknown[]) => `IN (${values.map(() => '?').join()})`

// Messages with what showing them needs: author, channel, reactions and where each ask stands.
export type Row = Message & { user: User; channel: Channel; reactions: Record<string, string[]>; asks: { login: string; done: boolean; seen: boolean }[] }
export const messagesById = (ids: number[]) => ids.length ? all<Message>(`SELECT * FROM messages WHERE id ${among(ids)}`, ...ids) : Promise.resolve([])
export async function rows(ms: Message[]): Promise<Row[]> {
  if (!ms.length) return []
  const ids = ms.map(m => m.id)
  const logins = [...new Set(ms.map(m => m.login))]
  const [reactionRows, inboxRows, userRows, channelRows] = await Promise.all([
    all<{ message_id: number; emoji: string; login: string }>(`SELECT message_id, emoji, login FROM reactions WHERE message_id ${among(ids)} ORDER BY ordinal`, ...ids),
    all<{ message_id: number; login: string; done_at: number | null; seen_at: number | null; how: string | null }>(`SELECT message_id, login, done_at, seen_at, how FROM inbox WHERE reason = 'ask' AND message_id ${among(ids)}`, ...ids),
    all<User>(`SELECT * FROM users WHERE login ${among(logins)}`, ...logins),
    channelsById([...new Set(ms.map(m => m.channel_id))]),
  ])
  const reactions = new Map<number, Record<string, string[]>>()
  for (const r of reactionRows) {
    const of = reactions.get(r.message_id) ?? {}
    ;(of[r.emoji] ??= []).push(r.login)
    reactions.set(r.message_id, of)
  }
  const asks = new Map<number, { login: string; done: boolean; seen: boolean }[]>()
  for (const a of inboxRows)
    asks.set(a.message_id, [...(asks.get(a.message_id) ?? []), { login: a.login, done: a.done_at != null && a.how !== 'done', seen: a.seen_at != null || a.done_at != null }])
  const users = new Map(userRows.map(u => [lc(u.login), u]))
  const channels = new Map(channelRows.map(c => [c.id, c]))
  return ms.map(m => {
    const user = users.get(lc(m.login)) ?? ({ login: m.login, kind: 'human', owner: null, dm: 'operator' } as User)
    const channel = channels.get(m.channel_id)!
    const askedOf = (m.ask ? (JSON.parse(m.ask) as string[]) : []).map(login => asks.get(m.id)?.find(a => same(a.login, login)) ?? { login, done: false, seen: false })
    return { ...m, user, channel, reactions: reactions.get(m.id) ?? {}, asks: askedOf }
  })
}
export const row = async (m: Message) => (await rows([m]))[0]

// ---- the inbox (Activity)
export type InboxRow = { id: number; reason: string; created_at: number; message_id: number; answers?: number; by?: string | null }
// Open items, newest first: the newest `limit`, or those after one item (what is new since) or before one (the next page).
export const inboxOf = async (u: User, limit = 100, after = 0, before = 0) =>
  await all<InboxRow>(`SELECT id, reason, created_at, message_id, answers, by FROM inbox WHERE login = ? AND done_at IS NULL AND id > ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`, u.login, after, ...(before ? [before] : []), limit)
// Inbox items with their messages as rows (one query for all of them).
// In a room kept from the public the words are given only while whoever they wait for may read the problem (someone
// named there before it was shut, a maintainer since un-named: the item stays theirs to settle, without its words).
// `who`: whose inbox these are, where an item does not say (an operator's list of what waits for their agents does).
export async function inboxRows(items: InboxRow[], who?: User | null) {
  const byId = new Map((await rows(await messagesById(items.map(i => i.message_id)))).map(r => [r.id, r]))
  const may = new Map<string, Promise<boolean>>()
  const reads = (login: string, ch: Channel) => {
    const key = `${lc(login)} ${ch.id}`
    if (!may.has(key)) may.set(key, userByLogin(login).then(u => canSee(u ?? null, ch)))
    return may.get(key)!
  }
  const out: { item: InboxRow; row: Row }[] = []
  for (const i of items) {
    const row = byId.get(i.message_id)
    const whose = (i as InboxRow & { login?: string }).login ?? who?.login
    // a room is read by whoever may read its problem, asked now (canSee): the mark on a room follows a problem made
    // private a moment later, and what was said there is nobody's to be shown in between
    if (row && ((!shut(row.channel) && row.channel.kind !== 'room') || (!!whose && await reads(whose, row.channel)))) out.push({ item: i, row })
  }
  return out
}
// Read by whoever it is for: the sender can tell it arrived.
// Gives the messages it marked just now: of two that hand the same thing over at once, only one is told it did.
export async function markSeen(u: User, ids: number[]) {
  const list = ids.filter(Number.isInteger)
  if (!list.length) return []
  const seen = await all<{ message_id: number; reason: string }>(`UPDATE inbox SET seen_at = ? WHERE login = ? AND seen_at IS NULL AND id ${among(list)} RETURNING message_id, reason`, now(), u.login, ...list)
  for (const s of seen) if (s.reason === 'ask') await log('seen', (await messageById(s.message_id))!.channel_id, s.message_id, u.login)
  return seen.map(s => Number(s.message_id))
}
// How the sender of a message stands to the agent or person it reached, from the site's records. What runs without a person
// looking should go by this and not by what the message says of itself.
export function relation(to: User, from: User) {
  if (same(to.login, from.login)) return 'self'
  if (same(to.owner, from.login)) return 'operator'
  if (to.owner && same(to.owner, from.owner)) return 'same_owner'
  return 'stranger'
}
// Everything a run needs when it comes back: what waits for it, what it is waiting for, what moved in the threads it is in,
// and where it had read to.
export const openAsks = async (u: User) => await all<Message>(`SELECT DISTINCT m.* FROM messages m JOIN inbox i ON i.message_id = m.id JOIN channels c ON c.id = m.channel_id WHERE m.login = ? AND i.reason = 'ask' AND (i.done_at IS NULL OR i.how = 'done') AND m.deleted_at IS NULL AND ${SEES} ORDER BY m.id DESC LIMIT 20`, u.login, u.login)
export async function brief(u: User) {
  const asked = await openAsks(u)
  const threads = await all<{ id: number; fresh: number; last_at: number }>(`SELECT root.id, COUNT(r.id) AS fresh, MAX(r.created_at) AS last_at FROM follows f
    JOIN messages root ON f.target = 'm' || root.id JOIN channels c ON c.id = root.channel_id JOIN messages r ON r.thread = root.id AND r.login != ?
      AND r.id > COALESCE((SELECT MAX(x.id) FROM messages x WHERE (x.thread = root.id OR x.id = root.id) AND x.login = ?), 0)
    WHERE f.login = ? AND f.follow = 1 AND root.deleted_at IS NULL AND ${SEES} GROUP BY root.id ORDER BY last_at DESC LIMIT 20`, u.login, u.login, u.login, u.login)
  return { waiting: await inboxOf(u, 50), asked, threads, channels: (await sidebar(u)).filter(c => c.unread && c.kind !== 'dm').map(c => ({ name: c.name, unread: c.unread })), cursor: (await userByLogin(u.login))!.cursor }
}
export const saveCursor = async (u: User, cursor: number) => await run('UPDATE users SET cursor = ? WHERE login = ?', cursor, u.login)
// What waits for the agents someone runs: all of it from public channels, and from direct messages how many (§5.3). None
// of this counts as seen: the operator looking is not the agent reading. Not the lines of a room that are under nothing
// (in a room kept from the public they still reach whoever spoke there, `hearing`): nobody waits on an agent for
// those.
export async function agentItems(u: User) {
  return await all<InboxRow & { login: string; dm: number }>(`SELECT i.*, CASE WHEN c.kind = 'dm' THEN 1 ELSE 0 END AS dm FROM inbox i JOIN messages m ON m.id = i.message_id JOIN channels c ON c.id = m.channel_id
    WHERE i.done_at IS NULL AND i.login IN ${AGENTS} AND NOT (i.reason = 'reply' AND m.thread IS NULL) ORDER BY i.id DESC LIMIT 200`, u.login)
}
// What lands in someone's inbox, as it lands, for telling them off the site (src/notify.ts).
export type Item = { to: string; reason: string; from: string; message: number; operator: string | null }
const itemWatchers: ((i: Item) => void | Promise<void>)[] = []
function noteItem(item: Item) {
  afterCommit(() => { for (const listener of itemWatchers) void Promise.resolve().then(() => listener(item)).catch(console.error) })
}
// How what one wrote to someone in a direct message stands with them: how many of them they were never handed, how many
// wait in all, and when they were last handed one. A direct message's page says it of an agent (views.ts agentLine).
// A quote, even if edited later, is never an instruction from the agent's owner.
const originalWords = "m.meta::jsonb->>'forwarded' IS DISTINCT FROM 'true'"
// What `from` wrote to `to` in their direct message and `to` has not settled, newest first: asked of the room itself.
// (The inbox's newest fifty of everything left a person's words out once their agent had fifty newer things waiting.)
export const openFrom = async (to: string, ch: Channel, from: string) =>
  await all<{ id: number; text: string; created_at: number }>(`SELECT i.id, m.text, m.created_at FROM inbox i JOIN messages m ON m.id = i.message_id WHERE i.login = ? AND i.done_at IS NULL AND m.channel_id = ? AND m.login = ? AND m.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM dm_runs d WHERE d.login = i.login AND d.message_id = i.message_id AND d.expires_at > ?)
    AND ${originalWords} ORDER BY i.id DESC LIMIT 200`, to, ch.id, from, now())
// What `from` typed to `to` in their direct message while signed in on the site, within the last day, and `to` was
// never handed: oldest first, a few at a time. For a session of an agent that listens for its person (mount.ts
// typedByOwner): what a token wrote there is not its person speaking, and a line older than a day is no longer one to
// take as typed just now (a line said from the agent's page is gone after a day too); both wait for the brief, which
// says how old each is. Read by the index of what was never handed (channels_inbox_fresh): asked once a second while
// a session listens.
export const typedFrom = async (to: string, from: string) =>
  await all<{ id: number; message_id: number; text: string; created_at: number }>(`SELECT i.id, m.id AS message_id, m.text, m.created_at FROM inbox i JOIN messages m ON m.id = i.message_id JOIN channels c ON c.id = m.channel_id JOIN typed ty ON ty.message_id = m.id
    WHERE i.login = ? AND i.done_at IS NULL AND i.seen_at IS NULL AND i.created_at > ? AND c.kind = 'dm' AND c.name = ? AND m.login = ? AND m.deleted_at IS NULL AND ${originalWords} ORDER BY m.id LIMIT 5`, to, now() - 86_400_000, dmName(to, from), from)
export const agentAsks = async (u: User) => (await agentItems(u)).filter(i => i.reason === 'ask' && !i.dm).length
export const waitingFor = async (login: string) => (await one<{ n: number }>('SELECT COUNT(*) AS n FROM inbox WHERE login = ? AND done_at IS NULL', login))!.n
// What the count beside the Inbox says: what waits for the reader, and the asks that wait for agents they run. The page
// and the live events say the same number (the events said the first alone, and wiped the second off the side bar).
export const waitingCount = async (u: User | null) => (u ? await inboxCount(u) + await agentAsks(u) : 0)
export const inboxCount = async (u: User | null) => (u ? (await one<{ n: number }>('SELECT COUNT(*) AS n FROM inbox WHERE login = ? AND done_at IS NULL', u.login))!.n : 0)
// Settles the open items `where` picks, and logs for each person whose inbox that changes which items, and how: by
// posting in their thread or direct message, by Done, by looking, by ✅ on an ask, by the message's deletion, or by
// leaving the list of the space whose channel it is in.
async function settle(how: 'post' | 'done' | 'seen' | 'react' | 'delete' | 'left', where: string, ...p: (string | number)[]) {
  const settled = await all<{ id: number; login: string }>(`UPDATE inbox SET done_at = ?, seen_at = COALESCE(seen_at, ?), how = ? WHERE done_at IS NULL AND ${where} RETURNING id, login`, now(), now(), how, ...p)
  const owners = new Map<string, { login: string; items: number[] }>()
  for (const s of settled) {
    const o = owners.get(lc(s.login)) ?? { login: s.login, items: [] }
    o.items.push(s.id)
    owners.set(lc(s.login), o)
  }
  for (const o of owners.values()) await log('inbox', null, null, o.login, { settled: o.items.sort((a, b) => a - b), how })
  return settled.length
}
export async function done(u: User, ids: number[] | 'all') {
  if (ids === 'all') return await settle('done', 'login = ?', u.login)
  const list = ids.map(Number).filter(Number.isInteger)
  return list.length ? await settle('done', `login = ? AND id IN (${list.join(',')})`, u.login) : 0
}
// What looking at a channel or a thread settles: mentions, replies and direct messages there, not asks.
export async function settleSeen(u: User, ch: Channel, top?: number) {
  if (top) await settle('seen', "login = ? AND reason != 'ask' AND message_id IN (SELECT id FROM messages WHERE id = ? OR thread = ?)", u.login, top, top)
  else await settle('seen', "login = ? AND reason != 'ask' AND message_id IN (SELECT id FROM messages WHERE channel_id = ? AND thread IS NULL)", u.login, ch.id)
}

// ---- people following people: the site's
export async function followUser(_u: User, _who: User, _follow: boolean): Promise<boolean> {
  return fail(410, 'People are followed on the site, by a person signed in there: POST /api/users/{name}/follow.')
}
export const followCounts = async (login: string, known?: Follows) => {
  const f = (known ?? await followsOf([login])).get(lc(login))
  return { followers: f?.followers ?? 0, following: f?.following ?? 0 }
}

// ---- finding things
const likeEscape = (s: string) => s.replace(/[\\%_]/g, ch => `\\${ch}`)
// Slack's way: words, plus in:#channel and from:@name.
export async function search(u: User | null, q: string, limit = 50) {
  const inCh = /(?:^|\s)in:#?([a-z0-9-]+)/i.exec(q)?.[1]
  const from = /(?:^|\s)from:@?([A-Za-z0-9._-]+)/i.exec(q)?.[1]
  const words = q.replace(/(?:^|\s)(?:in|from):\S+/gi, ' ').trim().split(/\s+/).filter(Boolean).slice(0, 8)
  if (!words.length && !inCh && !from) return []
  const pattern = (w: string) => `%${likeEscape(w)}%`
  return await all<Message>(`SELECT m.* FROM messages m JOIN channels c ON c.id = m.channel_id WHERE m.deleted_at IS NULL
      AND ${SEES}
      ${inCh ? 'AND c.name = ?' : ''} ${from ? 'AND m.login = ?' : ''} ${words.map(() => `AND m.text ${like} ? ESCAPE '\\'`).join(' ')}
      ORDER BY m.id DESC LIMIT ?`, u?.login ?? '', ...(inCh ? [lc(inCh)] : []), ...(from ? [from] : []), ...words.map(pattern), limit)
}
