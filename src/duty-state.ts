// How the site's judge and its maintainer stand, and what waits for a person: one reading of the database, for whoever
// asks. The script that tells the operators' group (scripts/duty.ts) and the staff's page (/admin) both read it here, so
// the two never count differently. It starts nothing of the site: it is handed the function that reads (`all`, the
// site's own from src/db.ts or a read-only one from scripts/read-db.ts) and asks only what both databases answer alike.
//
// Two things, kept apart. Faults, which a machine or a setting mends: no runner of the operators online to judge or to
// read, checks and readings no runner has taken for `wait` minutes, readings that failed and stand on open pull
// requests. And what waits for a person, which no machine mends: pull requests the maintainer left to one, those it
// would take where no check gates, those nothing reads, rulings asked, rules nobody approved, batch jobs held for a
// maintainer to release, checks on open pull requests that stopped at a limit and will stop there again; and the days
// confirms it, and a week's prizes wait on every one of its days.
//
// Whose it counts: a check of a project of the operators' (the operator's own and the admins'), since those are what the
// site's runner judges, and a reading of anyone's, since the site's maintainer reads for every project that asks. A
// user's own project whose own runner is gone is theirs to mend, and is not a fault here (two such checks had waited
// 330 and 211 hours on the dev site, 11-30: counted with the rest they would have hidden the site's own queue).

import { readFileSync } from 'node:fs'

export type All = <T>(sql: string, ...params: (string | number)[]) => Promise<T[]>
// The label of a pull request the site's maintainer left to a person (src/jobs.ts NEEDS_PERSON; said here again so that
// this file starts nothing of the site).
const NEEDS_PERSON = 'needs-person'

// A check's run that stopped at a limit, from how it ended and its last line (runner/runner.ts writes that line): its
// runner's --disk ("DUE TO DISK LIMIT (20485 MB written, --disk 20480 MB)": Yang–Mills #79, #123 and #218 waited up to
// 32 hours on it, 12-08, and nobody was told), its time (TIMEOUT, "DUE TO TIME LIMIT", or the check's own guard: exit
// 124, "… took longer than N s") or its memory (its last line says so, or it was killed, exit 137, with nothing else to
// say why: Docker's --memory). Run again under the same limit, it stops there again. null for any other end; a run its
// runner lost (NODE_FAIL, Shutdown) is no limit, and the site queues it again itself (src/jobs.ts endJob). The disk limit
// is the runner's setting, not the problem's rules: these set time and memory (a check's #SBATCH, its partition).
export type Limit = { kind: 'disk' | 'time' | 'memory'; set: string; runner: string | null }
export function limitOf(j: { state: string; exit_code: number | null; summary: string | null; reason?: string | null; opts?: string | null; runner?: string | null }): Limit | null {
  if ((j.state !== 'FAILED' && j.state !== 'TIMEOUT') || j.reason === 'Shutdown') return null
  const last = (j.summary ?? '').trim(), code = j.exit_code == null ? null : Number(j.exit_code)
  let o: { time?: number; mem?: number } = {}
  try { o = JSON.parse(j.opts || '{}') } catch { /* no limits said */ }
  const disk = /DUE TO DISK LIMIT \(\d+ MB written, --disk (\d+) MB\)/.exec(last), guard = /took longer than (\d+) ?s\b/.exec(last)
  if (disk) return { kind: 'disk', set: `--disk ${disk[1]} MB`, runner: j.runner ?? null }
  if (guard) return { kind: 'time', set: `${guard[1]} s, the check’s own guard`, runner: null }
  if (j.state === 'TIMEOUT' || /DUE TO TIME LIMIT/.test(last) || code === 124) return { kind: 'time', set: o.time ? `--time ${Math.round(o.time / 60)} min` : 'its --time', runner: null }
  if (/out of memory|cannot allocate memory|bad_alloc/i.test(last) || code === 137) return { kind: 'memory', set: `${o.mem ? `--mem ${o.mem} MB` : 'its --mem'}${code === 137 ? ', killed: exit 137' : ''}`, runner: null }
  return null
}
// The limit as the site says it in English (the answer to a maintainer agent's review, the pull request, the duty list)
export const limitWords = (l: Limit) => l.kind === 'disk'
  ? `its runner’s disk limit (${l.set}${l.runner ? ` on ${l.runner}` : ''}), which is the runner’s setting, not the problem’s rules: on a runner with that limit it stops there again`
  : `its ${l.kind} limit (${l.set}), which the problem’s rules set: run again, it stops there again`

// ---- the house's maintainer agent on one project --------------------------------------------------------------------

// The agents the operator runs on featured problems (house/maintainer/, made by scripts/operator.ts maintainer), one a
// problem: each reproduces what pull requests claim and answers in rounds, and ends each round with one comment on its
// project's issue "Maintainer log". From the site's records alone: when its last round ended (that comment), when the
// next is due by the rule its run.sh starts rounds by (after `every` minutes once someone else has done something here
// since, after `idle` hours whatever happened; someone writing to it is answered by its talk rounds within minutes,
// which nothing here can foresee), and what waits for a person (open issues and pull requests labelled needs-person).
// null where it has never been and nothing waits. HOUSE: the agent of a problem the schedule names none for (Goldbach's).
export const HOUSE = 'shuimu-maintainer', HOUSE_LOG = 'Maintainer log'
// The schedule its cron walks (house/maintainer/schedule.json: a problem's agent, its own settings, then its kind's), as
// run.sh reads it. Read once: the file is the deployed version's.
type Schedule = { talk?: unknown; kinds?: Record<string, { every?: number; idle_hours?: number }>; problems?: Record<string, { agent?: string; kind?: string; every?: number; idle_hours?: number; off?: boolean }> }
let schedule: Schedule | undefined
const scheduled = () => schedule ??= (() => { try { return JSON.parse(readFileSync(process.env.MAINTAINER_SCHEDULE || new URL('../house/maintainer/schedule.json', import.meta.url), 'utf8')) as Schedule } catch { return {} } })()
// A problem's maintainer agent: its own account, which keeps that problem and no other
export const maintainerOf = (project: string) => scheduled().problems?.[project]?.agent || HOUSE
// Who keeps a problem, in the words an agent that asks is given (the project's JSON, its field and status text): its
// maintainer agent, how to reach it and its room; null where the schedule keeps none (12-02 r2: the project's
// "maintainers": ["shuimu"] read as "@shuimu" by 3 of 26 sessions asked who keeps it)
export function keeperOf(repo: { owner: string; name: string }) {
  const project = `${repo.owner}/${repo.name}`
  if (!houseCadence(project).kept) return null
  const agent = maintainerOf(project)
  return { agent, room: `/channels/ref/${project}`, said: `its maintainer agent @${agent} keeps this problem and answers when addressed: write @${agent} on an issue or in the problem’s room, /channels/ref/${project}` }
}
// How often its rounds come to a problem, the environment's MAINTAINER_* over the schedule; `kept` is whether the
// schedule names the problem at all; `desk` whether talk rounds answer within minutes (the name is the 12-02 desk's,
// one lane for all problems then, each problem's own talk rounds since)
export function houseCadence(project: string): { every: number; idle: number; kept: boolean; desk: boolean } {
  const s = scheduled(), own = s.problems?.[project], kind = s.kinds?.[own?.kind ?? '']
  return { every: Number(process.env.MAINTAINER_EVERY) || own?.every || kind?.every || 120, idle: Number(process.env.MAINTAINER_IDLE_HOURS) || own?.idle_hours || kind?.idle_hours || 12, kept: !!own && !own.off, desk: !!s.talk }
}
// `said`: the first line of its last round's comment, one sentence of what the round found (house/maintainer/CLAUDE.md)
export type HouseState = { agent: string; last: number | null; log: number | null; item: number | null; said: string; next: number | null; quiet: boolean; every: number; kept: boolean; waits: { number: number; title: string; pull: boolean }[] }
export async function houseState(all: All, repo: { id: number; owner: string; name: string }): Promise<HouseState | null> {
  const pace = houseCadence(`${repo.owner}/${repo.name}`), every = pace.every * 60_000, idle = pace.idle * 3_600_000, agent = maintainerOf(`${repo.owner}/${repo.name}`)
  const [log] = await all<{ number: number; item: number | null; at: number | null; body: string | null }>(`SELECT i.number, t.id AS item, t.created_at AS at, t.body FROM issues i JOIN users u ON u.id = i.author_id
    LEFT JOIN timeline t ON t.issue_id = i.id AND t.kind = 'comment' AND t.actor_id = i.author_id
    WHERE i.repo_id = ? AND i.head IS NULL AND i.title = ? AND u.name = ? ORDER BY t.id DESC LIMIT 1`, repo.id, HOUSE_LOG, agent)
  const waits = (await all<{ number: number; title: string; pull: number | boolean }>(`SELECT i.number, i.title, i.head IS NOT NULL AS pull FROM issues i
    WHERE i.repo_id = ? AND i.state = 'open' AND (',' || i.labels || ',') LIKE ? ORDER BY i.number`, repo.id, `%,${NEEDS_PERSON},%`)).map(w => ({ number: Number(w.number), title: w.title, pull: !!w.pull }))
  if (!log) return waits.length || pace.kept ? { agent, last: null, log: null, item: null, said: '', next: null, quiet: true, every: pace.every, kept: pace.kept, waits } : null
  const last = log.at == null ? null : Number(log.at)
  const [did] = last == null ? [] : await all<{ n: number }>(`SELECT COUNT(*) AS n FROM events e JOIN users u ON u.id = e.actor_id
    WHERE e.repo_id = ? AND e.created_at > ? AND u.name NOT IN (?, 'swarmforge', 'shuimu-replay')`, repo.id, last, agent)
  const quiet = !Number(did?.n ?? 0)
  const said = (log.body ?? '').trim().split('\n')[0].replace(/^[#>*\s]+|\*+$/g, '').trim().slice(0, 280)
  return { agent, last, log: Number(log.number), item: log.item == null ? null : Number(log.item), said, next: last == null ? null : last + (quiet ? idle : every), quiet, every: pace.every, kept: pace.kept, waits }
}
