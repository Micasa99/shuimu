import { claims, closingRefs, isLive, ISSUES_BRANCH, perRepo, type Repo } from './core.ts'
import { all, jsonIds } from './db.ts'
import { git } from './git.ts'

type Totals = { commits: number; tokens: number | null }
type Person = { login: string; owner: string | null }
export type WorkerActivity = Totals & Person & { since: number | null }
export type IssueActivity = Totals & { workers: WorkerActivity[] }
export type DayActivity = Totals & { issues: number[]; people: string[]; agents: string[] }

type Change = 'issue_opened' | 'reopened' | 'closed' | 'commented' | 'reviewed' | 'pr_merged'
export type DayEvent = {
  kind: Change | 'claim' | 'commit' | 'pr_opened' | 'note' | 'usage'
  at: number; person?: Person; issues: number[]; tokens?: number | null
  sha?: string; text?: string; pull?: number
}

// Walk each reachable commit once. A takeover, a new branch or a merge must not credit
// inherited history to the new pusher. Git authors are not authenticated Shuimu accounts.
export const commitsOf = perRepo(async (repo: Repo) => {
  const [log, pushes] = await Promise.all([
    git(repo.dir, ['log', '--format=%H %ct %P%x00%s', `--exclude=${ISSUES_BRANCH}`, '--exclude=post/*', '--branches', '--']),
    all<{ actor_id: number; data: string; created_at: number }>(
      `SELECT actor_id, data, created_at FROM work_events WHERE repo_id = ? AND kind IN ('branch_created', 'pushed') ORDER BY id`, repo.id),
  ])
  const graph = new Map<string, { at: number; parents: string[]; subject: string }>()
  for (const line of log.trim().split('\n')) {
    const [header, subject] = line.split('\0')
    const [sha, seconds, ...parents] = header.trim().split(' ')
    if (sha) graph.set(sha, { at: Number(seconds) * 1000, parents, subject: subject?.slice(0, 160) ?? '' })
  }
  const commits: { sha: string; subject: string; at: number; user: number | null; branch: string; pushed: number }[] = []
  for (const p of pushes) {
    const { branch, before, origin_sha, after } = JSON.parse(p.data)
    const todo = [after]
    while (todo.length) {
      const sha = todo.pop(), node = graph.get(sha)
      if (!node || sha === before || sha === origin_sha) continue
      graph.delete(sha)
      commits.push({ sha, subject: node.subject, at: node.at, user: p.actor_id, branch, pushed: p.created_at })
      todo.push(...node.parents)
    }
  }
  // Older projects can have commits without a corresponding push event.
  for (const [sha, { at, subject }] of graph) commits.push({ sha, subject, at, user: null, branch: '', pushed: 0 })
  return commits
})

export async function teamActivity(repo: Repo, selected?: string) {
  const start = selected ? Date.parse(selected + 'T00:00:00+08:00') : 0
  const events: DayEvent[] = []
  const [history, commits, branches, pulls, reports, changes] = await Promise.all([
    claims({ repo, which: 'all' }), commitsOf(repo),
    all<{ name: string; issue: number; created_at: number }>(
      'SELECT name, issue, created_at FROM branches WHERE repo_id = ? AND issue IS NOT NULL', repo.id),
    all<{ number: number; head: string; title: string; body: string; author_id: number; created_at: number }>(
      "SELECT number, head, title, body, author_id, created_at FROM issues WHERE repo_id = ? AND head IS NOT NULL AND head NOT LIKE 'post/%' ORDER BY number", repo.id),
    // One cumulative row per agent/session. Its last model use determines its day.
    all<{ issue: number | null; user_id: number; at: number; tokens: number | null; note: string | null }>(
      `SELECT issue, user_id, at, CASE WHEN COALESCE(input, output, cache_read, cache_write) IS NOT NULL THEN
          COALESCE(input, 0) + COALESCE(output, 0) + COALESCE(cache_read, 0) + COALESCE(cache_write, 0) END AS tokens, NULL AS note
        FROM costs WHERE repo_id = ?
       UNION ALL SELECT issue, user_id, created_at, NULL,
         CASE WHEN created_at >= ? AND created_at < ? THEN text END FROM task_notes WHERE repo_id = ?
       UNION ALL SELECT NULL, d.agent_id, COALESCE(d.completed_at, d.listener_failed_at, d.started_at, m.created_at), d.listener_tokens, NULL
         FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
         WHERE g.repo_id = ? AND g.member_ids IS NULL AND NOT d.guest AND d.listener_tokens IS NOT NULL AND d.session_hash IS NULL`,
      repo.id, start, start + 86400000, repo.id, repo.id),
    selected ? all<{ kind: Change; actor_id: number | null; created_at: number; data: string }>(
      `SELECT kind, actor_id, created_at, data FROM work_events WHERE repo_id = ? AND created_at >= ? AND created_at < ?
        AND kind IN ('issue_opened', 'reopened', 'closed', 'commented', 'reviewed', 'pr_merged') ORDER BY id DESC`,
      repo.id, start, start + 86400000) : [],
  ])
  const ids = new Set([...history.map(c => c.user_id), ...commits.map(c => c.user), ...pulls.map(p => p.author_id), ...reports.map(r => r.user_id), ...changes.map(c => c.actor_id)])
  ids.delete(null)
  const users = await all<Person & { id: number }>(`SELECT u.id, u.name AS login, o.name AS owner
    FROM users u LEFT JOIN users o ON o.id = u.owner_id WHERE u.id IN (${jsonIds()})`, JSON.stringify([...ids]))
  const people = new Map(users.map(u => [u.id, u]))
  const days: Record<string, DayActivity> = {}, issues = new Map<number, IssueActivity>()
  const active = new Set<WorkerActivity>()
  function record(at: number, user: number | null, numbers: number[], event: Omit<DayEvent, 'at' | 'person' | 'issues'>, dailyOnly = false) {
    const key = new Date(at + 8 * 3600000).toISOString().slice(0, 10)
    const day: DayActivity = days[key] ??= { commits: 0, tokens: null, issues: [], people: [], agents: [] }
    const commits = event.kind === 'commit' ? 1 : 0, tokens = event.tokens
    const add = (total: Totals) => {
      total.commits += commits
      if (tokens != null) total.tokens = (total.tokens ?? 0) + tokens
    }
    add(day)
    const person = user == null ? undefined : people.get(user)
    if (key === selected) events.push({ ...event, at, person, issues: numbers })
    if (!person) return
    const { login, owner } = person
    if (!day.people.includes(owner ?? login)) day.people.push(owner ?? login)
    if (owner && !day.agents.includes(login)) day.agents.push(login)
    if (dailyOnly) return
    let worker
    for (const n of numbers) {
      if (!day.issues.includes(n)) day.issues.push(n)
      const issue: IssueActivity = issues.get(n) ?? { commits: 0, tokens: null, workers: [] }
      issues.set(n, issue)
      worker = issue.workers.find(w => w.login === login)
      if (!worker) {
        worker = { login, owner, since: null, commits: 0, tokens: null }
        issue.workers.push(worker)
      }
      add(issue)
      add(worker)
    }
    return worker
  }

  const byBranch = new Map(branches.map(b => [b.name, b]))
  const leases = new Map<string, typeof history>()
  for (const c of history.sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.granted_at - a.granted_at)) {
    const worker = record(c.granted_at, c.user_id, [c.issue], { kind: 'claim' })!
    worker.since ??= c.granted_at
    if (isLive(c)) active.add(worker)
    const list = leases.get(c.branch) ?? []
    list.push(c)
    leases.set(c.branch, list)
  }
  const byPull = new Map<number, number[]>(), linked = new Map<string, number[]>()
  for (const p of pulls) {
    const refs = closingRefs(p.body), branch = byBranch.get(p.head)
    if (branch && branch.created_at <= p.created_at && !refs.includes(branch.issue)) refs.push(branch.issue)
    record(p.created_at, p.author_id, refs, { kind: 'pr_opened', pull: p.number, text: p.title })
    byPull.set(p.number, refs)
    linked.set(p.head, refs)
  }
  // Discussion and state changes belong in the report, not in the task's worker list.
  for (const change of changes) {
    const { number, title } = JSON.parse(change.data)
    const refs = byPull.get(number)
    record(change.created_at, change.actor_id, refs ?? [number], {
      kind: change.kind, pull: refs ? number : undefined, text: refs ? title : undefined,
    }, true)
  }
  for (const r of reports) {
    const refs = r.issue ? byPull.get(r.issue) : undefined
    record(r.at, r.user_id, refs ?? (r.issue ? [r.issue] : []), {
      kind: r.note == null ? 'usage' : 'note', tokens: r.tokens, text: r.note ?? undefined, pull: refs ? r.issue! : undefined,
    })
  }
  for (const c of commits) {
    const claim = leases.get(c.branch)?.find(l => l.user_id === c.user && l.granted_at <= c.pushed && c.pushed <= (l.ended_at ?? l.expires_at))
    const branch = byBranch.get(c.branch)
    const issue = claim?.issue ?? (branch && branch.created_at <= c.pushed ? branch.issue : null)
    record(c.at, c.user, issue ? [issue] : linked.get(c.branch) ?? [], { kind: 'commit', sha: c.sha, text: c.subject })
  }
  for (const issue of issues.values()) issue.workers.sort((a, b) =>
    Number(active.has(b)) - Number(active.has(a)) || (b.since ?? 0) - (a.since ?? 0))
  return { issues, days, events: events.sort((a, b) => b.at - a.at) }
}
