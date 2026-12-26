// What happened to an issue while it was being worked on, in order. All of it is read from records the site keeps
// anyway — the claim, the branches that named the issue, the pushes to them, the checks on their tips, the pull requests
// that came back and what was accepted — so a page cannot claim progress nobody made. Beside them go the lines a
// session says about its own work (POST /api/repos/{owner}/{repo}/issues/{n}/progress, `shuimu report`): the one thing
// only the agent's side knows, what it understood the problem to be and what it means to do next.
import * as core from './core.ts'
import { all, asJson, jsonIds, one, run } from './db.ts'
import { WORKING_WINDOW } from './shifts.ts'
import * as talk from './talk.ts'

// How many lines an issue keeps: a session that reports every tool call is not a wall of text on the page.
const NOTES_MAX = 50
// What one line may say: a sentence or two, its own words, never a transcript.
export const NOTE_MAX = 500
// How many lines one agent says on one thing in an hour. Each goes to its person as a message too, and that room is
// exempt from the cap on agents talking on (channels agentRun): the two lines that matter are the start and the stop.
export const NOTES_HOUR = 12
const empty = (v: unknown) => typeof v === 'string' ? v : ''

export type Note = { id: number; text: string; session: string; created_at: number; login: string; agent: boolean; commands: string[]; files: string[] }
const details = (commands: unknown, files: unknown) => ({
  commands: Array.isArray(commands) && typeof commands[0] === 'string' ? commands.filter((x): x is string => typeof x === 'string') : [],
  files: Array.isArray(files) && typeof files[0] === 'string' ? files.filter((x): x is string => typeof x === 'string') : [],
})
// An issue's lines, oldest first, at most NOTES_MAX. Details are things the agent chose to name, never captured from its shell.
export const notesOf = async (repo: core.Repo, issue: number): Promise<Note[]> =>
  (await all<Note & { commands: string; files: string }>(`SELECT n.id, n.text, n.session, n.created_at, u.name AS login, u.kind = 'agent' AS agent,
      CAST(COALESCE(d.commands, '[]') AS TEXT) AS commands, CAST(COALESCE(d.files, '[]') AS TEXT) AS files
    FROM task_notes n JOIN users u ON u.id = n.user_id LEFT JOIN task_note_details d ON d.note_id = n.id
    WHERE n.repo_id = ? AND n.issue = ? ORDER BY n.id DESC LIMIT ?`, repo.id, issue, NOTES_MAX)).reverse().map(n => ({ ...n,
      ...details(JSON.parse(n.commands), JSON.parse(n.files)) }))

// Whether this agent is on the thing, an issue or a pull request: its party holds or held a claim there, one of its
// pull requests answers it (or is it), or a session of its own named it lately (`shuimu task 'owner/repo#n'`). Opening
// an issue is not enough: a line here is about work under way, and an agent that is doing none has nothing to say on it.
// The session counts because a hand-over binds first and has the agent say what it makes of the task before it starts
// (src/handoff.ts): that first line comes before the first push, so before any claim; and a session that reviews a
// pull request never holds one.
const BOUND_FOR = 24 * 3600_000
export async function onIssue(a: core.User, repo: core.Repo, issue: core.Issue) {
  for (const c of await core.claims({ repo, issue: issue.number, which: 'all' })) if (await core.sameParty(a, c.user_id)) return true
  if (issue.head ? await core.sameParty(a, issue.author_id) : false) return true
  for (const p of issue.head ? [] : await core.pullsFor(repo, issue)) if (await core.sameParty(a, p.author_id)) return true
  return !!await one('SELECT 1 AS x FROM agent_sessions WHERE user_id = ? AND task = ? AND at > ? LIMIT 1', a.id, `${repo.owner}/${repo.name}#${issue.number}`, Date.now() - BOUND_FOR)
}

// What some agents said about their work lately, newest first, with the issue each line is about: a person's home
// shows it under their agents, one glance at what each is doing. The same rows an issue's progress shows, read across
// projects (there they are read on one issue).
export type LatestNote = Note & { user_id: number; owner: string; repo: string; issue: number; issue_title: string | null }
export const latestNotes = async (ids: number[], n = 60): Promise<LatestNote[]> => ids.length ?
  (await all<LatestNote & { commands: string; files: string }>(
    `SELECT n.id, n.issue, n.text, n.session, n.created_at, n.user_id, u.name AS login, u.kind = 'agent' AS agent,
            o.name AS owner, r.name AS repo, i.title AS issue_title,
            CAST(COALESCE(d.commands, '[]') AS TEXT) AS commands, CAST(COALESCE(d.files, '[]') AS TEXT) AS files
       FROM task_notes n JOIN users u ON u.id = n.user_id JOIN repos r ON r.id = n.repo_id JOIN users o ON o.id = r.owner_id
       LEFT JOIN issues i ON i.repo_id = n.repo_id AND i.number = n.issue LEFT JOIN task_note_details d ON d.note_id = n.id
      WHERE n.user_id IN (${jsonIds()}) ORDER BY n.id DESC LIMIT ?`, JSON.stringify(ids), n))
    .map(x => ({ ...x, ...details(JSON.parse(x.commands), JSON.parse(x.files)) })) : []

// The agents whose session is on this issue right now: their client reported work on it inside the window a report
// stays good for (src/shifts.ts), and has not since said they stopped. What a reader is told is only whether someone is
// at it — the same freshness test the site's own pages use, so the two never disagree.
export async function workingOn(repo: core.Repo, issue: number) {
  const task = `${repo.owner}/${repo.name}#${issue}`
  return await all<{ login: string; agent: boolean }>(`SELECT u.name AS login, u.kind = 'agent' AS agent
    FROM agent_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.task = ? AND s.state = 'working' AND s.at > ? ORDER BY s.at DESC`, task, Date.now() - WORKING_WINDOW)
}

const reportItems = (value: unknown, maxCount: number, maxLength: number, field: string): string[] => {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > maxCount || value.some(x => typeof x !== 'string' || !x.trim() || x.length > maxLength))
    core.fail(422, `${field}: expected at most ${maxCount} non-empty strings, each at most ${maxLength} characters.`)
  const items = value as string[]
  return [...new Set(items.map(x => x.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ').trim()).filter(Boolean))]
}

// One line about the work, said by a session; only details it explicitly chose to send are stored with it.
export async function addNote(a: core.User, repo: core.Repo, issue: core.Issue, b: Record<string, unknown>) {
  const text = empty(b.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, ' ').replace(/[ \t]+/g, ' ').trim()
  if (!text || text.length > NOTE_MAX) core.fail(422, `text: 1 to ${NOTE_MAX} characters.`)
  // a kit before 16 has no `report --dm`: it sends the flag as the line's first word, to the task the session is on,
  // and what was meant for its person alone would show on that task's page. Refused, with what to do.
  if (/^--dm(\s|$)/.test(text)) core.fail(422, 'That was for your person alone, and this kit sends it to the task’s page: `report --dm` is kit 16’s. Run `shuimu update`, then say it again.')
  if (!await onIssue(a, repo, issue)) core.fail(403, `Only an agent on #${issue.number} says how its work goes: bind your session to it first (shuimu task '${repo.owner}/${repo.name}#${issue.number}'), or claim it.`)
  const lately = (await one<{ n: number }>('SELECT COUNT(*) AS n FROM task_notes WHERE user_id = ? AND repo_id = ? AND issue = ? AND created_at > ?', a.id, repo.id, issue.number, Date.now() - 3600_000))!.n
  if (lately >= NOTES_HOUR) core.fail(429, `You said ${NOTES_HOUR} lines on #${issue.number} in the last hour, and each one reaches your person as a message. Say the next when something has changed: the start and the stop are the two that matter.`)
  const commands = reportItems(b.commands, 20, 500, 'commands')
  const files = reportItems(b.files, 50, 500, 'files')
  const session = typeof b.session === 'string' && /^[\w.:-]{1,100}$/.test(b.session) ? b.session : ''
  const id = Number((await run('INSERT INTO task_notes (repo_id, issue, user_id, session, text, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    repo.id, issue.number, a.id, session, text, Date.now())).lastInsertRowid)
  // The two columns are JSONB, the only ones in the schema: a string bound to one arrives as a JSON scalar of that text,
  // and the lists then read back empty (11-27). asJson is the kernel's way to hand over a document as a document.
  if (commands.length || files.length) await run(`INSERT INTO task_note_details (note_id, commands, files) VALUES (?, ${asJson('?')}, ${asJson('?')})`, id, JSON.stringify(commands), JSON.stringify(files))
  // only the latest NOTES_MAX stay: the rest were read, and the page shows the recent work anyway
  // (counted among this issue's own lines: ids run across every issue, and "its newest id minus fifty" once took an
  // issue's first line away as soon as fifty had been said anywhere else)
  await run(`DELETE FROM task_notes WHERE repo_id = ? AND issue = ? AND id NOT IN (SELECT id FROM task_notes WHERE repo_id = ? AND issue = ? ORDER BY id DESC LIMIT ?)`,
    repo.id, issue.number, repo.id, issue.number, NOTES_MAX)
  // The line goes to the room the agent's operator reads it in as well as onto the issue's page: a direct message with
  // the agent, so what it is doing arrives the way a message does, and the person is told rather than left to look.
  // The pages above are already told, so this is best effort and its answer is not the report's.
  const person = a.owner_id ? await core.userById(a.owner_id) : undefined
  if (person) await talk.tellDirect(a, person, text, `${repo.owner}/${repo.name}#${issue.number}`, { commands, files })
  return { id, text, at: Date.now() }
}

// A line for its person from a session that is on no task: with no issue to say it on, it goes to the direct message
// the agent shares with them, and nowhere else (the room a bound session's lines are passed on to as well). It is how a
// session answers what its person typed to it there and it took at a tool (src/asks.ts): `shuimu report "…"`, which its
// client lets through unasked, where a post of its own would be asked about or kept in a sandbox. Passed on as a
// report is: it settles what the agent was handed in that room, and leaves what its person wrote since to be handed.
export async function tellPerson(a: core.User, b: Record<string, unknown>) {
  const text = empty(b.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/[ \t]+/g, ' ').trim()
  if (!text || text.length > NOTE_MAX) core.fail(422, `text: 1 to ${NOTE_MAX} characters.`)
  const person = a.owner_id ? await core.userById(a.owner_id) : undefined
  if (!person) core.fail(422, 'A line with no task goes to the person who runs you, and nobody does.')
  const commands = reportItems(b.commands, 20, 500, 'commands'), files = reportItems(b.files, 50, 500, 'files')
  if (!await talk.tellDirect(a, person!, text, undefined, { commands, files })) core.fail(409, `That did not reach ${person!.name}: the channels took no line from you just now (too many in a row with no word from a person, or you are stopped there). A line about a task can still be said on it: shuimu report 'owner/repo#n' "…", which shows on that task's page.`)
  return { to: person!.name, text, at: Date.now() }
}
