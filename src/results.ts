// What Shuimu keeps of results, to compare and show them. swarmforge reads none of it, and nothing here decides what is
// adopted: maintainers do, from the evidence. A result is a score in the project's own metric ({score, cost?, subtasks?},
// see spec.ts): one that a project's check measured on a commit and wrote to the file it declares (verified, see
// jobs.ts), or one that a route reports in its folder's metrics.json (reported). A benchmark's board ranks the
// verified ones and lists the reported ones beside them (benchmarks.ts).
import { branchRow, defaultBranch, ISSUE, onPush, routeDir, type Issue, type Repo, type User } from '#forge/core.ts'
import { all, jsonNumber, one, run } from './db.ts'
import * as g from '#forge/git.ts'
import { isWriting, mergedWork } from './writing.ts'
import { scoreOf, type Score } from './spec.ts'

// Whether a row's rules (the column `sha` of the project `repo`) still count.
const COUNTS = (repo: string, sha: string) => `NOT EXISTS (SELECT 1 FROM revoked v WHERE v.repo_id = ${repo} AND v.sha = ${sha})`

// The rules that judge (scienceslack.json, its checks and whatever they read, a game's field) are the commit tagged
// `checks`, which only the people who maintain the project move (swarmforge's refDenial; jobs.ts approveRules). Merging
// into the default branch adopts what a pull request brings, its rules included, but they judge only once a person
// approves them. A project with no approved rules has none: no checks, and the defaults for the rest. Every move of the
// tag records a ref_moved event (approveRules, approveFirst, freezeRules, a push of it), which is work, so the version
// read is kept until then (perRepo).
export const RULES = 'refs/tags/checks'
export const approvedVersion = perRepo(async repo => (await g.resolve(repo.dir, RULES)) ?? null)
// Who approved the rules in force, and when: the last move of their tag. `frozen` is a project whose rules were in force
// when the site took up approval (10-22), tagged as they stood, which no person has approved since.
export async function approvalOf(repo: Repo) {
  const e = await one<{ data: string; actor: string | null; created_at: number }>(`SELECT e.data, u.name AS actor, e.created_at FROM open_events e LEFT JOIN users u ON u.id = e.actor_id
    WHERE e.repo_id = ? AND e.kind = 'ref_moved' AND json_extract(e.data, '$.ref') = ? ORDER BY e.id DESC LIMIT 1`, repo.id, RULES)
  if (!e) return null
  // before: the version in force until then, which a revocation goes back to; pull: the pull request whose rules the
  // site approved by itself after their trial (jobs.ts approveBrought); revoke: this approval went back to an earlier
  // version, taking the one before it back, so it holds none of its own to go back to
  const d = JSON.parse(e.data) as { after: string; before?: string; frozen?: boolean; pull?: number; revoke?: boolean }
  return { sha: d.after, by: e.actor, at: e.created_at, frozen: !!d.frozen, before: d.before && !/^0+$/.test(d.before) ? d.before : null, pull: d.pull ?? null, revoke: !!d.revoke }
}

// A score a check left on a post's draft (one that changes more than its folder) is no route's: it waits, as a job's
// does, for a route or the default branch to hold its commit.
export async function keepResult(repo: Repo, r: { sha: string; branch: string | null; context: string; score: Score; job?: number; config?: string | null; user: User; onRoute?: boolean; raw?: string | null }) {
  await run('INSERT INTO results (repo_id, sha, branch, context, metrics, job_id, config_sha, user_id, created_at, on_route, raw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    repo.id, r.sha, r.branch, r.context, JSON.stringify(r.score), r.job ?? null, r.config ?? null, r.user.id, Date.now(), r.onRoute === false || isWriting(r.branch) ? 0 : 1, r.raw ?? null)
}

// A measured commit no branch held (what a job left, say) counts for the first branch that comes to hold it: its own
// route fast-forwarded to it, or anyone's route or the default branch that took it in. One git process per push.
onPush(async (repo, _u, branch, sha) => {
  if (isWriting(branch)) return // a post's draft is no route
  const loose = await all<{ id: number; sha: string }>('SELECT id, sha FROM results WHERE repo_id = ? AND on_route = 0', repo.id)
  if (!loose.length) return
  const held = await heldBy(repo, loose.map(x => x.sha), sha)
  for (const x of loose) if (held.has(x.sha)) await run('UPDATE results SET on_route = 1, branch = ? WHERE id = ?', branch, x.id)
})

// A route's own measurement: metrics.json in its folder, kept as reported whenever a push changes it. The default
// branch is no route of anyone's: its score is the baseline the benchmark block declares. Registered in the hook's
// process too (jobs.ts imports this file, and src/hook.ts imports jobs.ts).
onPush(async (repo, u, branch, sha) => {
  if (branch === (await defaultBranch(repo)) || isWriting(branch)) return
  const dir = routeDir(branch, false, (await branchRow(repo, branch))?.dir)
  let score: Score | null = null
  try {
    score = scoreOf(JSON.parse((await g.text(repo.dir, sha, `${dir}/metrics.json`, 1_000_000)) ?? 'null'))
  } catch {}
  if (!score) return
  const last = await one<{ metrics: string }>('SELECT metrics FROM results WHERE repo_id = ? AND branch = ? AND job_id IS NULL ORDER BY id DESC LIMIT 1', repo.id, branch)
  if (last?.metrics !== JSON.stringify(score)) await keepResult(repo, { sha, branch, context: 'reported', score, config: await approvedVersion(repo), user: u })
})

export type Result = Score & { sha: string; branch: string | null; context: string; checker: string; checker_agent: number; run: number | null; ops: string | null; at: number; on_route: boolean }
type BoardResultRow = { repo_id: number; sha: string; branch: string | null; context: string; metrics: string; job_id: number | null; config_sha: string | null; created_at: number; checker: string; checker_agent: number; on_route: number }
const boardResultRows = async (scope: string, ids: number | string) =>
  all<BoardResultRow>(`SELECT r.repo_id, r.sha, r.branch, r.context, r.metrics, r.job_id, r.config_sha, r.created_at,
    u.name AS checker, u.kind = 'agent' AS checker_agent, r.on_route FROM results r JOIN users u ON u.id = r.user_id
    WHERE r.repo_id ${scope} AND ${COUNTS('r.repo_id', 'r.config_sha')} ORDER BY r.repo_id, r.id`, ids)
const fromResultRow = (x: BoardResultRow): Result => ({ ...(JSON.parse(x.metrics) as Score), sha: x.sha, branch: x.branch, context: x.context, checker: x.checker, checker_agent: x.checker_agent, run: x.job_id, ops: x.config_sha, at: x.created_at, on_route: !!x.on_route })
// Every result of a project, oldest first. `run` is the check job that measured it; a reported one has none.
export const results = async (repo: Repo) => (await boardResultRows('= ?', repo.id)).map(fromResultRow)

// Every measurement after an id, oldest first, with the job that made the commit it measured (if a job did): what the
// results endpoint and the brief of a route read. A measurement's commit may sit on no branch (on_route 0).
export type ResultRow = { id: number; sha: string; branch: string | null; context: string; metrics: string; raw: string | null; job_id: number | null; config_sha: string | null;
  on_route: number; created_at: number; checker: string; checker_agent: number; made_by_job: number | null; made_on: string | null; made_from: string | null; made_state: string | null; maker: string | null }
const ROWS = `SELECT r.id, r.sha, r.branch, r.context, r.metrics, r.raw, r.job_id, r.config_sha, r.on_route, r.created_at, u.name AS checker, u.kind = 'agent' AS checker_agent,
     b.id AS made_by_job, b.branch AS made_on, b.sha AS made_from, b.state AS made_state, bu.name AS maker
   FROM results r JOIN users u ON u.id = r.user_id
   LEFT JOIN jobs b ON b.repo_id = r.repo_id AND b.kind = 'batch' AND b.result_sha = r.sha LEFT JOIN users bu ON bu.id = b.user_id`
export const resultRows = async (repo: Repo, after = 0, limit = 100, branch?: string, newest = false) => await all<ResultRow>(
  `${ROWS} WHERE r.repo_id = ? AND r.id > ? AND ${COUNTS('r.repo_id', 'r.config_sha')} ${branch ? 'AND (r.branch = ? OR b.branch = ?)' : ''} ORDER BY r.id ${branch || newest ? 'DESC' : ''} LIMIT ?`,
  ...[repo.id, after, ...(branch ? [branch, branch] : []), limit])
// What checks measured on one commit, newest first: a route's handoff at that commit (GET …/context?at=).
export const resultsAt = async (repo: Repo, sha: string, limit = 10) => await all<ResultRow>(
  `${ROWS} WHERE r.repo_id = ? AND r.sha = ? AND ${COUNTS('r.repo_id', 'r.config_sha')} ORDER BY r.id DESC LIMIT ?`, repo.id, sha, limit)
// The best score a check measured so far, whatever holds its commit, the earliest on a tie: the results endpoint puts it
// before its pages, since a reader of the oldest page alone takes an old score for the best (open pilot r2b, 11-07).
// `under` narrows it to measurements made under those versions of the rules (a benchmark's current verifier version).
export const bestResult = async (repo: Repo, better: 'higher' | 'lower', under?: string[]) => (under && !under.length ? undefined : await one<ResultRow>(
  `${ROWS} WHERE r.repo_id = ? AND r.job_id IS NOT NULL AND ${COUNTS('r.repo_id', 'r.config_sha')} AND json_extract(r.metrics, '$.score') IS NOT NULL ${under ? `AND r.config_sha IN (${under.map(() => '?').join(', ')})` : ''}
   ORDER BY ${jsonNumber('r.metrics', 'score')} ${better === 'lower' ? 'ASC' : 'DESC'}, r.id LIMIT 1`, ...[repo.id, ...(under ?? [])]))
// The latest measurement of a commit by a check, if any.
export const measuredOn = async (repo: Repo, sha: string, context?: string) =>
  await one<{ metrics: string; on_route: number }>(`SELECT metrics, on_route FROM results WHERE repo_id = ? AND sha = ? ${context ? 'AND context = ?' : ''} AND job_id IS NOT NULL ORDER BY id DESC LIMIT 1`, ...[repo.id, sha, ...(context ? [context] : [])])
// Which of these commits a ref holds, in two git processes at once. A commit git no longer has (pruned once no ref held it)
// is held by nothing, and must not make git fail: that would stop every push hook after this one.
export async function heldBy(repo: Repo, shas: string[], ref: string) {
  if (!shas.length) return new Set<string>()
  const input = shas.map(x => `${x}\n`).join('')
  const [have, outside] = (await Promise.all([
    g.git(repo.dir, ['cat-file', '--batch-check=%(objectname)'], { input }),
    g.git(repo.dir, ['rev-list', '--ignore-missing', '--stdin', '--not', ref], { input }),
  ])).map(out => new Set(out.split('\n')))
  return new Set(shas.filter(x => have.has(x) && !outside.has(x)))
}

// A value worked out from a project, kept until the project's next event of work, result or move of its default branch:
// pushes, branches, checks, merges and finished jobs make events; a route's own score lands just after its push's event,
// so results count too. The writing of posts is no work (src/writing.ts work_events), so a desk's saves keep these, but
// publishing one moves the default branch.
type RepoVersion = { id: number; event_id: number | null; result_id: number | null; head_sha: string | null }
const repoVersions = `SELECT r.id, r.head_sha,
  (SELECT id FROM work_events WHERE repo_id = r.id AND id < ${Number.MAX_SAFE_INTEGER} ORDER BY id DESC LIMIT 1) AS event_id,
  (SELECT id FROM results WHERE repo_id = r.id ORDER BY id DESC LIMIT 1) AS result_id FROM repos r`
const versionKey = (row?: RepoVersion) => `${row?.event_id ?? 0}/${row?.result_id ?? 0}/${row?.head_sha ?? ''}`
export const repoCacheKey = async (repo: Repo) =>
  versionKey(await one<RepoVersion>(`${repoVersions} WHERE r.id = ?`, repo.id))
export function perRepo<T, Batch = undefined>(f: (repo: Repo, version: string, batch?: Batch) => Promise<T>) {
  const kept = new Map<number, { key: string; value: Promise<T> }>()
  const load = async (repo: Repo, version?: string, batch?: Batch) => {
    const key = version ?? await repoCacheKey(repo)
    let hit = kept.get(repo.id)
    if (hit?.key !== key) {
      const entry = { key, value: f(repo, key, batch).catch(e => {
        if (kept.get(repo.id) === entry) kept.delete(repo.id)
        throw e
      }) }
      kept.set(repo.id, (hit = entry))
    }
    return hit.value
  }
  return Object.assign(load, { has: (repo: Repo, version?: string) => version !== undefined && kept.get(repo.id)?.key === version })
}
// The pull requests a project merged, newest first: what its maintainers adopted. A post published is no route taken in.
export const mergedPulls = async (repo: Repo) =>
  await all<Issue>(`${ISSUE} WHERE i.repo_id = ? AND ${mergedWork('i')} ORDER BY i.number DESC`, repo.id)
