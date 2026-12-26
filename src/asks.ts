// The line between a person and one session of their agent, kept on the site for as long as it is open. Two directions:
//  - the session asks leave to run something (its client's permission question). Its person answers on the agent's page
//    or in the terminal, whichever comes first: the kit's PermissionRequest hook waits on GET /api/asks/{id} beside the
//    client's own dialog, and the client takes the first answer (measured on Claude Code 2.1.332, 11-27).
//  - its person says something to the session from a page. A session at work takes it at its next tool; an idle one is
//    woken by it (the kit's Stop hook waits on GET /api/asks?session=, as a background hook that may wake its client).
// What is asked leaves the computer only once the person turned this on (Settings → Agents): the kit hears so in the
// answer to the state it reports anyway, and without it nothing but the state is sent. Only the agent's own party
// reads either direction, and nothing is kept past a day.
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { typedByOwner } from './talk.ts'

export type Ask = { id: number; user_id: number; session: string; kind: 'leave' | 'say'; text: string; answer: string | null; by_id: number | null; created_at: number; answered_at: number | null; taken_at: number | null; polled_at: number | null }
const DAY = 86_400_000
// A question nobody answered in this long was answered in the terminal, or its session is gone: the hook that waits
// for it gives up sooner (public/shuimu.py LEAVE_S).
export const LEAVE_MS = 10 * 60_000
// The hook that waits holds a request open, and is heard each second it does: one not heard for this long is gone
// (killed, its client closed), with room for a request that failed and is asked again (public/shuimu.py ask_leave).
const HEARD_MS = 20_000
// What a session may ask at most: its client's whole command must be on the page, or its person is not asked here.
export const LEAVE_MAX = 800
const now = () => Date.now()
const person = (a: User) => (a.owner_id ? core.userById(a.owner_id) : undefined)

// Whether this agent's person answers its questions on the site.
export const asksOn = async (a: User) => { const p = await person(a); return !!p && await answersHere(p) }
// Turning it off takes what is still open with it: nothing asked or said stays behind.
export function setAsksOn(u: User, on: boolean) {
  return transaction(async () => {
    if (on) { await run('INSERT OR IGNORE INTO asks_on (user_id) VALUES (?)', u.id); return }
    await run('DELETE FROM asks_on WHERE user_id = ?', u.id)
    await run('DELETE FROM asks WHERE user_id IN (SELECT id FROM users WHERE owner_id = ?)', u.id)
  })
}
export const answersHere = async (u: User) => !!await one('SELECT 1 FROM asks_on WHERE user_id = ?', u.id)

// What a page shows is what was written: control characters, and the ones that hide text or turn its direction, become spaces.
const clean = (v: unknown, max: number, what: string) => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').trim() : ''
  if (!s || s.length > max) fail(422, `${what}: 1 to ${max} characters.`)
  return s
}
const session = (v: unknown) => (typeof v === 'string' && /^[\w.:-]{1,100}$/.test(v) ? v : fail(422, 'session: the id your client gives the session.'))

// A session asks leave: the one question it has open. An earlier one of the same session is over, since its client
// asks one thing at a time.
export function askLeave(a: User, b: Record<string, unknown>) {
  return transaction(async () => {
    if (!await asksOn(a)) fail(409, 'Your person answers in the terminal: they have not turned on answering here (Settings → Agents).')
    // every line of it is on the page (public/app.css .ag-ask-what has no fold), so empty lines push nothing out of sight
    const s = session(b.session), text = clean(b.text, LEAVE_MAX, 'text').replace(/\s*\n\s*\n+/g, '\n')
    await run("UPDATE asks SET answer = 'gone', answered_at = ? WHERE user_id = ? AND session = ? AND kind = 'leave' AND answer IS NULL", now(), a.id, s)
    await run('DELETE FROM asks WHERE created_at < ?', now() - DAY)
    return (await one<{ id: number }>("INSERT INTO asks (user_id, session, kind, text, created_at, polled_at) VALUES (?, ?, 'leave', ?, ?, ?) RETURNING id", a.id, s, text, now(), now()))!
  })
}
const own = async (a: User, id: number) => await one<Ask>("SELECT * FROM asks WHERE id = ? AND user_id = ? AND kind = 'leave'", id, a.id) ?? fail(404, 'No such question of yours.')
// Whether a question is still one to answer: its session still waits (once it went on, it was answered in the
// terminal), the hook that takes the answer was heard from lately, and it is not older than a hook waits.
// ponytail: a session reports one state, so a second tool of the same session finishing marks a question gone while its
// dialog is still up; its person then answers in the terminal. A question per tool call needs the client to name the call.
const stillOpen = async (q: Ask) => {
  const st = (await one<{ state: string }>('SELECT state FROM agent_sessions WHERE user_id = ? AND session = ?', q.user_id, q.session))?.state
  return !(st && st !== 'waiting') && now() - q.created_at <= LEAVE_MS && now() - (q.polled_at ?? q.created_at) <= HEARD_MS
}
// How the question stands, for the hook that waits (each time it asks, it is heard): its person's answer, or gone.
export async function leaveNow(a: User, id: number) {
  const q = await own(a, id)
  if (q.answer) return { id: q.id, answer: q.answer }
  await run('UPDATE asks SET polled_at = ? WHERE id = ?', now(), id)
  return await stillOpen({ ...q, polled_at: now() }) ? { id: q.id, answer: null } : dropLeave(a, id)
}
// The hook has the answer: only then did it do anything. One given after the hook went (its client stopped it, the site
// restarted under it) is on record and reached nobody, and the page says so instead of "you allowed it".
export const tookLeave = (a: User, id: number) => run("UPDATE asks SET taken_at = ? WHERE id = ? AND user_id = ? AND taken_at IS NULL AND answer IN ('allow', 'deny')", now(), id, a.id)
export async function dropLeave(a: User, id: number) {
  await own(a, id)
  await run("UPDATE asks SET answer = 'gone', answered_at = ? WHERE id = ? AND user_id = ? AND answer IS NULL", now(), id, a.id)
  return { id, answer: (await own(a, id)).answer }
}
// Its person answers. One statement takes the question, so of two answers (two tabs, the page and the terminal's "gone")
// only the first counts.
export async function answerLeave(u: User, a: User, id: number, answer: string) {
  if (u.kind !== 'human' || !await core.sameParty(u, a.id)) fail(403, 'Only the agent’s own person answers it.')
  if (answer !== 'allow' && answer !== 'deny') fail(422, 'answer: allow or deny.')
  // an answer nobody is there to take would look given and do nothing: the question is over instead
  if (!await stillOpen(await own(a, id)) || (await run('UPDATE asks SET answer = ?, by_id = ?, answered_at = ? WHERE id = ? AND answer IS NULL', answer, u.id, now(), id)).changes !== 1) fail(409, 'It was answered already, here or in the terminal.')
}
// The question a person can still answer here, if their agent has one open: the oldest, so that the one on the page is
// not replaced by a later one under the pointer. Reading a page writes nothing.
// Only ones whose hook was heard from lately are looked at: questions other sessions left behind stand in nobody's way.
export async function openLeave(a: User) {
  const rows = await all<Ask>("SELECT * FROM asks WHERE user_id = ? AND kind = 'leave' AND answer IS NULL AND created_at > ? AND COALESCE(polled_at, created_at) > ? ORDER BY id LIMIT 5", a.id, now() - LEAVE_MS, now() - HEARD_MS)
  for (const q of rows) if (await stillOpen(q)) return q
}
// Every one a person can answer now, over their agents: the inbox, the page of their agents and the shell show these.
export const openLeaves = async (u: User) => !await answersHere(u) ? [] : (await Promise.all((await core.agentsOf(u)).filter(a => !a.suspended).map(async a => { const q = await openLeave(a); return q && { id: Number(q.id), agent: a.name, session: q.session, text: q.text, created_at: Number(q.created_at) } }))).filter(q => !!q)
// What was said to this session and not taken yet, oldest first; taking is one statement a row, so two hooks of a
// session (its tool boundary and its idle listener) never both deliver one.
// Nothing reaches a session whose person has not turned this on (or turned it off since).
// Its person speaks to it in two places, and a session that listens hears both: a line said to this session from the
// agent's page (kept here a day), and what they typed to the agent in their direct message in the channels while
// signed in (kept there; any session of the agent that listens takes it). Until 12-05 the second waited for the next
// session's brief, however long a session was running. What a token wrote there is not its person speaking, here as
// in everything of this line, and still waits for the brief.
// `typed`: whether what they typed in the channels counts here. Not on a session's first read of the site (its kit
// asks for the brief in the same breath, and the brief gives those lines: taken here first, they would be given twice).
export const hasSaid = async (a: User, s: string, typed = true) => await asksOn(a) && (!!await one("SELECT 1 FROM asks WHERE user_id = ? AND kind = 'say' AND taken_at IS NULL AND session = ? AND created_at > ?", a.id, s, now() - DAY) || (typed && (await typedByOwner(a, false)).length > 0))
// `room`: where the agent answers what was typed to it in the channels (the address of that direct message's API).
export async function takeSaid(a: User, s: string, room?: string) {
  if (!await asksOn(a)) return []
  const rows = await all<Ask>("SELECT * FROM asks WHERE user_id = ? AND kind = 'say' AND taken_at IS NULL AND session = ? AND created_at > ? ORDER BY id LIMIT 5", a.id, s, now() - DAY)
  const taken = []
  for (const r of rows) if ((await run('UPDATE asks SET taken_at = ? WHERE id = ? AND taken_at IS NULL', now(), r.id)).changes === 1)
    taken.push({ id: r.id, text: r.text, by: r.by_id ? (await core.userById(r.by_id))?.name ?? null : null, at: r.created_at })
  // answered in that room, it is settled there and no brief gives it again; said so with the words, since the kit's
  // own line for what a person says names no place to answer
  // one line each (the kit prints them as the items of a list; the channels took out what a page would not show).
  // How it answers: `shuimu report`, which from kit 15 reaches its person's direct message whether or not the session
  // is on a task, and which its client lets through unasked; an older kit's report needs a task, so it is given the
  // room to post in. Either way the answer settles what it was handed, and leaves what its person typed meanwhile.
  const typed = await typedByOwner(a, true)
  const kit = typed.length ? Number((await one<{ kit: string }>('SELECT kit FROM agent_sessions WHERE user_id = ? AND session = ?', a.id, s))?.kit) || 0 : 0
  // (said with it: on a task, a report is a line on the task's page first, which whoever reads that issue reads. What
  // its person wrote in private is answered there in words that belong with the work, or not there at all. 12-05)
  // From kit 16 the answer goes to them alone whatever the session is on: `shuimu report --dm`.
  const how = kit >= 16 ? 'Answer them there when it is done: `shuimu report --dm "…"` (to them alone).'
    : kit >= 15 ? 'Answer them there when it is done: `shuimu report "…"` (on a task, that line shows on the task’s page too).'
    : `Answer there when it is done${room ? `: POST ${room} {"text": "…", "handed": true}` : ''}, or with \`shuimu report "…"\` if you are bound to a task.`
  for (const m of typed)
    taken.push({ id: 0, text: `${m.text.replace(/\s+/g, ' ').trim().slice(0, 4000)}\n  (They wrote this to you in your direct messages on Shuimu. ${how})`, by: a.owner, at: m.at })
  return taken
}
// Nothing asked or said is kept past a day, whether or not anything new comes (the server's sweep calls this).
export const sweepAsks = () => run('DELETE FROM asks WHERE created_at < ?', now() - DAY)
