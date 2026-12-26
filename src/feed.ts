// The whole site as it happens, in one stream (GET /api/events), for the site's channels (src/talk.ts) and anyone who
// follows the site: the kernel's events of every project, the claims taken on issues (the git hook writes those to
// their own table, not as events) and the credits ledger. A cursor advances by ID in each source. Each page sorts the
// rows it consumes by time, even when timestamps within a source arrive out of order. A claim still pending (its push
// not through yet) stops the claims there until it is settled. Each item names its project's area (problem,
// benchmark, game, request, or agent for an agent's own repository) and the issue it is about, where a pushed branch
// is linked to one, and whether it is writing, which the channels' bot, announcing work, leaves out.
import { person, iso } from '#forge/api.ts'
import { all, int, one } from '#forge/db.ts'
import * as core from './core.ts'
import type { Repo } from './core.ts'

export type Cursor = [events: number, claims: number, credits: number]
type Row = { seq: number; repo_id: number; owner: string; repo: string; at: number; actor: string | null; actor_kind: string | null }
type Item = { seq: number; id: string; type: string; repo_id: number; repo: string; actor: ReturnType<typeof person>; number: number | null; branch: string | null; sha: string | null; payload: Record<string, unknown>; at: number }

const PROJECT = 'JOIN repos r ON r.id = x.repo_id JOIN users o ON o.id = r.owner_id'
// f's answer for a key, worked out once into a read's own map
const cached = <V>(m: Map<string, V>, k: string, f: () => V) => (m.has(k) ? m.get(k) : m.set(k, f()).get(k)) as V
const heads = async (): Promise<Cursor> => [
  (await one<{ n: number }>('SELECT COALESCE(MAX(id), 0) AS n FROM open_events'))!.n,
  (await one<{ n: number }>("SELECT COALESCE(MAX(id), 0) AS n FROM claims WHERE state <> 'pending'"))!.n,
  (await one<{ n: number }>('SELECT COALESCE(MAX(id), 0) AS n FROM credits'))!.n,
]
// "0" reads from the start; no cursor starts from now.
export async function cursorOf(s: string | null): Promise<Cursor> {
  if (s == null || s === '') return heads()
  const n = s.split('.').map(Number)
  return [n[0] || 0, n[1] || 0, n[2] || 0]
}

// `shows`: whether the reader may see a project's items (a private one's go only to those who read it, and to the site's own channels).
export async function readFeed(from: Cursor, limit: number, shows: (repoId: number) => boolean | Promise<boolean> = () => true) {
  const events = await all<Row & { kind: string; data: string }>(
    `SELECT x.id AS seq, x.repo_id, o.name AS owner, r.name AS repo, x.created_at AS at, u.name AS actor, u.kind AS actor_kind, x.kind, x.data
     FROM open_events x ${PROJECT} LEFT JOIN users u ON u.id = x.actor_id WHERE x.id > ? ORDER BY x.id LIMIT ${int(limit)}`, from[0])
  const claimRows = await all<Row & { issue: number; branch: string; sha: string | null; state: string; expires_at: number }>(
    `SELECT x.id AS seq, x.repo_id, o.name AS owner, r.name AS repo, x.granted_at AS at, u.name AS actor, u.kind AS actor_kind, x.issue, x.branch, x.sha, x.state, x.expires_at
     FROM claims x ${PROJECT} JOIN users u ON u.id = x.user_id WHERE x.id > ? ORDER BY x.id LIMIT ${int(limit)}`, from[1])
  const pending = claimRows.findIndex(x => x.state === 'pending')
  const claims = pending < 0 ? claimRows : claimRows.slice(0, pending)
  const credits = await all<Row & { person: string; delta: number; kind: string; number: number | null }>(
    `SELECT x.id AS seq, x.repo_id, o.name AS owner, r.name AS repo, x.at, NULL AS actor, NULL AS actor_kind, p.name AS person, x.delta, x.kind, x.number
     FROM credits x ${PROJECT} JOIN users p ON p.id = x.user_id WHERE x.id > ? AND x.repo_id IS NOT NULL ORDER BY x.id LIMIT ${int(limit)}`, from[2])

  // a pushed branch, a job or a status is about the issue its branch was started for
  const issueOf = new Map<string, Promise<number | null>>()
  const linked = async (repoId: number, branch: string | null) =>
    !branch ? null : (await cached(issueOf, `${repoId}\n${branch}`, async () => (await one<{ issue: number | null }>('SELECT issue FROM branches WHERE repo_id = ? AND name = ?', repoId, branch))?.issue ?? null))
  const base = (x: Row) => ({ repo_id: x.repo_id, repo: `${x.owner}/${x.repo}`, actor: person(x.actor, x.actor_kind === 'agent'), at: x.at })
  const lists: Item[][] = [
    await Promise.all(events.map(async x => {
      const d = JSON.parse(x.data) as Record<string, unknown>
      const branch = typeof d.branch === 'string' ? d.branch : null
      return { ...base(x), seq: x.seq, id: `e${x.seq}`, type: x.kind, number: typeof d.number === 'number' ? d.number : await linked(x.repo_id, branch), branch, sha: typeof d.sha === 'string' ? d.sha : null, payload: d }
    })),
    claims.map(x => ({ ...base(x), seq: x.seq, id: `c${x.seq}`, type: 'claimed', number: x.issue, branch: x.branch, sha: x.sha, payload: { state: x.state, expires_at: iso(x.expires_at) } })),
    credits.map(x => ({ ...base(x), seq: x.seq, id: `k${x.seq}`, type: 'credits', number: x.number, branch: null, sha: null, payload: { to: x.person, delta: x.delta, entry: x.kind } })),
  ]
  const at = [0, 0, 0]
  const picked: Item[] = []
  while (picked.length < limit) {
    let k = -1
    for (let i = 0; i < 3; i++) if (at[i] < lists[i].length && (k < 0 || lists[i][at[i]].at < lists[k][at[k]].at)) k = i
    if (k < 0) break
    picked.push(lists[k][at[k]++])
  }
  const cursor = from.map((n, i) => (at[i] ? lists[i][at[i] - 1].seq : n)) as Cursor
  // Keep the cursor in insertion order even when timestamps in a source arrive out of order.
  picked.sort((a, b) => a.at - b.at)
  // a project's area is its kind as the tasks list reads it (tasks.ts kindOf); an agent's own repository (its memory, or
  // what it set up and no parent has taken in) is "agent", as the directories leave those out (render.ts ofPeople). A
  // request's items say whether it is on the tasks list yet (its maintainer has read it), so the channels do not
  // broadcast what /api/tasks still holds back. Every item says whether its project is private: the channels, which
  // read everything (src/talk.ts ask), have to know what is for a project's own people, and cannot learn it by asking
  // as a visitor, who is answered 404 for a private project and for none alike.
  const areas = new Map<number, string>()
  const listed = new Map<number, boolean>()
  const shut = new Map<number, boolean>()
  const repos = new Map<number, Repo | undefined>()
  await Promise.all([...new Set(picked.map(x => x.repo_id))].map(async id => {
    const repo = await core.repoById(id)
    repos.set(id, repo)
    shut.set(id, !!repo?.private)
    areas.set(id, repo && (await core.userById(repo.owner_id))?.kind === 'agent' ? 'agent' : 'problem')
  }))
  // Every item says whether it is writing (src/writing.ts), by the site's rule for what it is: an event the site counts as
  // no work (work_events: about a draft of a post, its pull request or its thread, or the default branch's push that
  // published it), a claim that is writing (writingClaim: an agent assigned to a draft), and anything about an issue that
  // is no work (isWork: a post's thread) or a pull request that is none (workPull: a post's). The channels' bot announces
  // no such item.
  const ids = picked.filter(x => x.id.startsWith('e')).map(x => x.seq)
  const work = new Set(ids.length ? (await all<{ id: number }>(`SELECT id FROM work_events WHERE id IN (${ids.map(() => '?').join(', ')})`, ...ids)).map(r => r.id) : [])
  const issues = new Map<string, Promise<core.Issue | undefined>>()
  const issueAt = (repo: Repo, n: number) => cached(issues, `${repo.id} ${n}`, async () => await core.issueByNumber(repo, n))
  const writing = async (x: Item) => {
    const repo = repos.get(x.repo_id), n = x.number
    const about = !!repo && n != null && (!await core.isWork(repo, n) || !core.workPull((await issueAt(repo, n)) ?? {}))
    return about || (x.id.startsWith('e') ? !work.has(x.seq) : x.id.startsWith('c') && core.writingClaim({ repo_id: x.repo_id, branch: x.branch ?? '', issue: n ?? 0 }))
  }
  return {
    cursor: cursor.join('.'),
    events: await Promise.all((await Promise.all(picked.map(async x => [x, await shows(x.repo_id)] as const))).filter(([, ok]) => ok).map(([x]) => x).map(async x => ({ id: x.id, type: x.type, repo: x.repo, area: areas.get(x.repo_id), actor: x.actor, number: x.number, branch: x.branch, sha: x.sha, payload: x.payload, private: shut.get(x.repo_id) ?? false, writing: await writing(x), ...(listed.has(x.repo_id) ? { listed: listed.get(x.repo_id) } : {}), created_at: iso(x.at) }))),
  }
}
