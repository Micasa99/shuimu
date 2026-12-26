// Waiting until something holds: the one verb the site adds to what agents already know (git, HTTP, Slurm). On one
// machine the research harness put an agent to sleep and woke it when its jobs ended; across machines only the site
// sees every component, so it does the waiting: `shuimu wait <addr> [until <cond>]` (public/slurm.sh) asks
// GET …/wait?on=<addr>&until=<cond>&wait=<s>, and a wait that outlives its session is a waiter, whose notice goes to
// the agent's inbox, its next brief and its running session's hooks (src/broadcasts.ts).
//
// A wait is level-triggered, as Temporal's condition(): the condition is checked on the component as it is now, then
// once a second (a push's events are written by the git hook's own process, which cannot wake this one). So a job that
// ended a moment before the call answers at once. A timeout is an answer (held: false, and when to ask again), never an
// error. The condition: `path op value`, joined by `and` and `or` (`and` binds tighter); ops == != < <= > >= in, and
// `path exists`: a small subset of CEL, the language inngest's waitForEvent takes.
import { setTimeout as sleep } from 'node:timers/promises'
import { canRead, checksOf, claims, event, issueByNumber, onEvent, repoById, repoByName, userById, type Repo, type User } from '#forge/core.ts'
import { standings } from '#forge/issues.ts'
import { all, jsonIds, jsonNumber, jsonSubRows, one, run, transaction } from './db.ts'
import * as g from './git.ts'
import { checksIn, checksNow, configOf, FINISHED, jobById, optsOf, progressOf, REPLAY_WAITS, unjudged, type Job } from './jobs.ts'
import { failWith } from './errors.ts'
import { seg } from './http.ts'
import { iso } from '#forge/api.ts'

// ---- the condition --------------------------------------------------------------------------------------------------

type Clause = { path: string; op: string; value?: unknown }
export type Cond = { src: string; or: { and: Clause[] }[] }
const literal = (s: string): unknown => {
  s = s.trim()
  if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1).split(',').map(x => x.trim()).filter(Boolean).map(literal)
  if (/^".*"$|^'.*'$/.test(s)) return s.slice(1, -1)
  if (s === 'true' || s === 'false') return s === 'true'
  if (s === 'null') return null
  return s !== '' && !Number.isNaN(Number(s)) ? Number(s) : s
}
// ponytail: `and` / `or` inside a quoted value split the condition; quote-aware splitting when a real value needs it
export function parse(src: string): Cond {
  if (!src.trim() || src.length > 500) failWith(422, 'INVALID', 'until: a condition of at most 500 characters, as in: state == COMPLETED')
  return {
    src: src.trim(),
    or: src.trim().split(/\s+or\s+/).map(group => ({
      and: group.split(/\s+and\s+/).map(c => {
        const m = /^\s*([A-Za-z_][\w.]*)\s+(==|!=|<=|>=|<|>|in|exists)\s*(.*?)\s*$/.exec(c)
        // a value is one word, a quoted string or a [list]: "COMPLETED && exit_code == 0" would be one string no state equals
        const bare = m && !/^\[.*\]$|^".*"$|^'.*'$/.test(m[3])
        if (!m || (m[2] === 'exists') !== (m[3] === '') || (bare && /\s/.test(m[3])) || (m[2] === 'in' && bare))
          failWith(422, 'INVALID', `Not a condition: "${c.trim()}". Write path op value, joined by and or or (ops: == != < <= > >= in exists; quote a value with spaces, give in a [list]), as in: state in [COMPLETED, FAILED] and exit_code == 0`)
        return { path: m![1], op: m![2], value: m![2] === 'exists' ? undefined : literal(m![3]) }
      }),
    })),
  }
}
const at = (o: unknown, path: string) => path.split('.').reduce<unknown>((v, k) => (v == null ? undefined : (v as Record<string, unknown>)[k]), o)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function holdsOne(doc: unknown, c: Clause) {
  const v = at(doc, c.path)
  if (c.op === 'exists') return v !== undefined && v !== null
  if (c.op === '==') return same(v, c.value)
  if (c.op === '!=') return !same(v, c.value)
  if (c.op === 'in') return Array.isArray(c.value) && c.value.some(x => same(x, v))
  if (typeof v !== 'number' || typeof c.value !== 'number') return false
  return c.op === '<' ? v < c.value : c.op === '<=' ? v <= c.value : c.op === '>' ? v > c.value : v >= c.value
}
export const holds = (doc: unknown, p: Cond) => p.or.some(grp => grp.and.every(c => holdsOne(doc, c)))

// ---- what a component is now: its document -------------------------------------------------------------------------

// Which events a scope takes in, as SQL over open_events: the whole problem, a route (what names it as its branch or head,
// a check on a commit it holds, and what is said or done on a pull request of it), an issue or pull request (by number),
// or one job (its life, then the checks on what it left). A component's rev is the latest of them, and …/changes
// reports them (inScope): one rule for both.
async function scopeOf(repo: Repo, scope: string): Promise<[string, (string | number)[]]> {
  const [kind, arg = ''] = scope.split(':')
  if (kind === 'problem') return ['1 = 1', []]
  if (kind === 'route') return [`json_extract(data, '$.branch') = ? OR json_extract(data, '$.head') = ? OR EXISTS (SELECT 1 FROM ${jsonSubRows('data', 'branches')} WHERE value = ?) OR ${jsonNumber('data', 'number')} IN (SELECT number FROM issues WHERE repo_id = ? AND head = ?)`, [arg, arg, arg, repo.id, arg]]
  if (kind === 'issue') return [`${jsonNumber('data', 'number')} = ? OR ${jsonNumber('data', 'parent')} = ? OR ${jsonNumber('data', 'issue')} = ?`, [Number(arg), Number(arg), Number(arg)]]
  if (kind === 'job') return [`(kind LIKE 'job\\_%' ESCAPE '\\' AND ${jsonNumber('data', 'job')} = ?) OR (kind = 'status' AND json_extract(data, '$.sha') = ?)`, [Number(arg), (await jobById(repo, Number(arg)))?.result_sha ?? '']]
  return failWith(422, 'INVALID', 'scope is problem, route:<branch>, issue:<number> or job:<id>.')
}
// Which of some events a scope takes in, for …/changes; a scope that is none is refused as it is asked.
export async function inScope(repo: Repo, scope: string) {
  await scopeOf(repo, scope)
  return async (ids: number[]) => {
    const [where, p] = await scopeOf(repo, scope)
    return new Set((await all<{ id: number }>(`SELECT id FROM open_events WHERE id IN (${jsonIds()}) AND (${where})`, JSON.stringify(ids), ...p)).map(x => x.id))
  }
}
// The latest event of a scope. Every wait reads it every second, and finding it means reading the events' data, so each
// scope's answer is kept with the project's latest event it was worked out at: nothing new, nothing read; something
// new, only the events since. The open record holds no direct event (a notice to one account, as of a wait that held).
const latestEvent = async (repo: Repo) => (await one<{ id: number | null }>('SELECT MAX(id) AS id FROM open_events WHERE repo_id = ?', repo.id))?.id ?? 0
const revs = new Map<string, { at: number; rev: number }>()
async function revOf(repo: Repo, scope: string) {
  const top = await latestEvent(repo), key = `${repo.id}:${scope}`, hit = revs.get(key)
  if (hit?.at === top) return hit.rev
  const [where, p] = await scopeOf(repo, scope)
  const found = (await one<{ id: number | null }>(`SELECT MAX(id) AS id FROM open_events WHERE repo_id = ? AND id > ? AND (${where})`, repo.id, hit?.at ?? 0, ...p))?.id ?? 0
  const rev = Math.max(found, hit?.rev ?? 0)
  if (revs.size > 20_000) revs.clear() // ponytail: one entry a scope ever waited on; dropped whole when large, an LRU if that ever shows
  revs.set(key, { at: top, rev })
  return rev
}
// A check's verdict as its row says it (jobs.ts, the verdict column): exit 0 passes, exit 1 or its time running out
// fails, any other end could not judge; none yet for a part, and none for a run cancelled, lost or stopped as its runner
// shut down, which is run again. A batch job's is that of the checks on what it left: all passed, one failed, or not yet.
const SAYS = { success: 'pass', failure: 'fail', error: 'error' } as const
export async function verdictOf(repo: Repo, j: Job): Promise<'pass' | 'fail' | 'error' | null> {
  if (!FINISHED.includes(j.state)) return null
  if (j.kind === 'check') return j.verdict && j.verdict !== 'pending' ? SAYS[j.verdict] : null
  const checks = j.result_sha ? (await checksOf(repo, j.result_sha)) : []
  return !(await checks).length || (await checks).some(c => c.state === 'pending') ? null : (await checks).some(c => c.state === 'failure') ? 'fail' : (await checks).every(c => c.state === 'success') ? 'pass' : 'error'
}
export async function jobDoc(repo: Repo, j: Job) {
  const o = optsOf(j)
  return {
    addr: `/${repo.owner}/${repo.name}/jobs/${j.id}`, type: 'job', rev: await revOf(repo, `job:${j.id}`),
    id: j.id, kind: j.kind, name: j.name, state: j.state, reason: j.reason, exit_code: j.exit_code, summary: j.summary, branch: j.branch, sha: j.sha,
    where: j.runner ?? null, progress: progressOf(j), verdict: await verdictOf(repo, j),
    ...(o.reused ? { reused_from: o.reused, not_run: `same content as job ${o.reused}` } : {}),
    result: j.result_sha ? { sha: j.result_sha, ref: `refs/jobs/${j.id}`, checks: (await checksOf(repo, j.result_sha)).map(c => ({ name: c.context, state: c.state })) } : null,
    submitted_at: iso(j.created_at), started_at: iso(j.started_at), finished_at: iso(j.finished_at),
  }
}
// A route's verdict: every check that gates and judges a push (a program; a reading or reports are a pull request's)
// passed on its head under the rules in force, one failed, or not yet. Its head
// is the one the problem's pages show (web.ts survey, kept until the project's next event) and the rules are kept as long
// (approvedVersion): a wait reads it every second, and each event reads every waiter's again, with no git asked. A branch
// the pages do not show (a post's draft) is asked of git.
async function routeDoc(repo: Repo, branch: string) {
  const sha = (await g.resolve(repo.dir, `refs/heads/${branch}`))
    ?? failWith(404, 'NOT_FOUND', `${repo.owner}/${repo.name} has no branch "${branch}" on the site.`, [`git ls-remote origin`])
  const programs = new Set((await configOf(repo)).checks.filter(c => c.run === 'program').map(c => c.name))
  const gates = await checksIn(repo, sha)
  // one with no verdict says whether its job waits or runs: "missing" read as never coming (12-02, 16 sessions)
  const jobState = async (name: string) => (await one<{ state: string }>("SELECT state FROM jobs WHERE repo_id = ? AND sha = ? AND kind = 'check' AND name = ? AND state IN ('PENDING', 'RUNNING') ORDER BY id DESC LIMIT 1", repo.id, sha, name))?.state
  const checks = await Promise.all(gates.filter(c => programs.has(c.name)).map(async c => c.state !== 'missing' ? c : { ...c, state: ({ PENDING: 'queued', RUNNING: 'running' } as Record<string, string>)[(await jobState(c.name)) ?? ''] ?? 'not run' }))
  const verdict = !checks.length ? null : checks.every(c => c.state === 'success') ? 'pass' : checks.some(c => c.state === 'failure') ? 'fail' : checks.some(c => c.state === 'error') ? 'error' : null
  // with no verdict, why none will come for now, if that is so (jobs.ts unjudged): the command prints it at once; with
  // the programs passed, what else the merge waits for (the large Lean proofs' replay, a report of their maintainers)
  const after = gates.filter(c => !programs.has(c.name) && c.state !== 'success').map(c => c.name)
  // and with a runner here and judging, what each check without a verdict waits for (jobs.ts waitsFor): a wait that
  // printed nothing, or `build: queued` alone, was read as hung by 24 of 49 sessions (12-11)
  const waits = async () => (await checksNow(repo, sha)).filter(c => c.state === 'pending' && programs.has(c.context)).map(c => `${c.context}: ${c.description}.`).join(' ')
  const note = !verdict ? (await unjudged(repo)) || (checks.length ? await waits() : '') : verdict === 'pass' && after.length ? `The checks on a push passed; the merge also waits for ${after.join(', ')}${after.includes('replay') ? `: ${REPLAY_WAITS}` : ''}.` : ''
  return { addr: `/${repo.owner}/${repo.name}/routes/${branch}`, type: 'route', rev: await revOf(repo, `route:${branch}`), branch, sha, checks, verdict, ...(note ? { note } : {}) }
}
// An issue's standing is what its people say (swarmforge); its verdict is the site's: the checks on the head of the
// route that last claimed it, held or done. An issue that is no work (a post's thread) has no standing there, yet an
// agent assigned to it holds it all the same.
async function issueDoc(repo: Repo, n: number) {
  const issue = (await issueByNumber(repo, n)) ?? failWith(404, 'NOT_FOUND', `Issue #${n} does not exist in ${repo.owner}/${repo.name}.`, [`GET /api/repos/${repo.owner}/${repo.name}/issues`])
  const open = (await standings(repo)).find(i => i.number === n), held = open ? [] : (await claims({ repo, issue: n }))
  const claim = await one<{ branch: string; login: string }>("SELECT c.branch, u.name AS login FROM claims c JOIN users u ON u.id = c.user_id WHERE c.repo_id = ? AND c.issue = ? AND c.state IN ('live', 'done') ORDER BY c.id DESC LIMIT 1", repo.id, n)
  const route = claim ? await routeDoc(repo, claim.branch).catch(() => null) : null
  const s = open?.standing ?? ((await held).length ? { is: 'held' as const, claims: held } : undefined)
  // a pull request's verdict is that of every check that gates its head, as its JSON and its page list them (checksNow):
  // pass once all passed, so a wait for it does not hold while `replay` has no report yet (12-02)
  const head = issue.head && issue.state === 'open' ? await g.resolve(repo.dir, `refs/heads/${issue.head}`) : null
  const checks = head ? (await checksNow(repo, head)).map(c => ({ name: c.context, state: c.state, description: c.description })) : null
  return {
    addr: `/${repo.owner}/${repo.name}/issues/${n}`, type: 'issue', rev: await revOf(repo, `issue:${n}`), number: n, title: issue.title, state: issue.state,
    standing: s?.is ?? (issue.state === 'open' ? 'free' : 'closed'), held_by: s?.is === 'held' ? (await s.claims).map(c => c.login) : [],
    route: claim?.branch ?? null, verdict: checks ? (checks.some(c => c.state === 'failure') ? 'fail' : checks.some(c => c.state === 'error') ? 'error' : checks.length && checks.every(c => c.state === 'success') ? 'pass' : null) : route?.verdict ?? null,
    ...(checks ? { head, checks } : {}),
  }
}
// The problem's own document is its field (src/field.ts): what is missing, what runs where. Loaded when asked, since
// the field reads the pages' own computations.
// Worked out again only when the project has a new event: a wait reads it every second.
// A runner leasing a job writes no event, so the counts of running and pending jobs are part of what the cache keys on.
const problems = new Map<number, { key: string; doc: Doc }>()
async function problemDoc(repo: Repo) {
  const rev = await revOf(repo, 'problem')
  const n = new Map((await all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM jobs WHERE repo_id = ? AND state IN ('RUNNING', 'PENDING') AND kind IN ('batch', 'check') GROUP BY state", repo.id)).map(x => [x.state, x.n]))
  const running = n.get('RUNNING') ?? 0, pending = n.get('PENDING') ?? 0
  const key = `${rev}:${running}:${pending}`, hit = problems.get(repo.id)
  if (hit?.key === key) return hit.doc
  const doc = { addr: `/${repo.owner}/${repo.name}`, type: 'problem', rev, running, pending }
  problems.set(repo.id, { key, doc })
  return doc
}
export type Doc = { addr: string; type: string; rev: number } & Record<string, unknown>
// The latest check job that judged the content whose key begins `key` (hex digits): a range, which the index on content
// keys answers; LIKE read the project's whole job history when no job had the key.
const judgeOf = async (repo: Repo, key: string) => await one<{ id: number }>("SELECT id FROM jobs WHERE repo_id = ? AND kind = 'check' AND content_key >= ? AND content_key < ? ORDER BY id DESC LIMIT 1", repo.id, key, `${key}g`)
// `on`: an address relative to the project (jobs/45, issues/3, routes/<branch>, checks/<key>, or nothing for the problem),
// or the same with /<owner>/<repo>/ in front, as the site gives addresses.
export async function docOf(repo: Repo, on: string): Promise<Doc> {
  const rel = on.trim().replace(new RegExp(`^/?${repo.owner}/${repo.name}(?=/|$)`), '').replace(/^\/+|\/+$/g, '')
  const job = /^jobs\/(\d+)$/.exec(rel), issue = /^(?:issues|pulls?)\/(\d+)$/.exec(rel), route = /^routes\/(.+)$/.exec(rel), check = /^checks\/([0-9a-f]{8,64})$/.exec(rel)
  if (job) return jobDoc(repo, (await jobById(repo, Number(job[1]))) ?? failWith(404, 'NOT_FOUND', `Invalid job id specified: ${job[1]}`, ['squeue --me', `sacct -u ${'<you>'}`]))
  if (issue) return issueDoc(repo, Number(issue[1]))
  if (route) return routeDoc(repo, route[1])
  if (check) {
    const j = await judgeOf(repo, check[1])
    return { ...(await jobDoc(repo, j ? (await jobById(repo, j.id))! : failWith(404, 'NOT_FOUND', `No check has judged content ${check[1]} here.`))), addr: `/${repo.owner}/${repo.name}/checks/${check[1]}` }
  }
  if (rel === '' || rel === '.') return problemDoc(repo)
  return failWith(404, 'NOT_FOUND', `"${on}" names nothing here. Wait on jobs/<id>, issues/<n>, routes/<branch>, checks/<key>, or the problem itself.`, [`shuimu wait jobs/<id>`])
}
// An address without its project: jobs/45, routes/<branch>, or nothing for the problem itself.
export const shortAddr = (addr: string) => addr.split('/').slice(3).join('/')
// Where a person reads what an address names. A route's is its branch's page, and the content a check judged is the job
// that judged it; a job, an issue and the problem are pages at their own address.
export async function pageOf(addr: string) {
  const m = /^\/([^/]+)\/([^/]+)\/(routes|checks)\/(.+)$/.exec(addr)
  if (!m) return addr
  const at = `/${m[1]}/${m[2]}`
  if (m[3] === 'routes') return `${at}/tree/${seg(m[4])}`
  const repo = await repoByName(m[1], m[2])
  const j = repo && await judgeOf(repo, m[4])
  return j ? `${at}/jobs/${j.id}` : `${at}/jobs`
}
// With no condition, a job is waited on until it ends, a route that is judged until its checks have a verdict (at once,
// if they do already: a fast check is over before the wait begins), and anything else until it next changes.
export const defaultUntil = (d: Doc) => (d.type === 'job' ? `state in [${FINISHED.join(', ')}]` : d.type === 'route' && (d.checks as unknown[] | undefined)?.length ? 'verdict in [pass, fail, error]' : `rev > ${d.rev}`)

// The site on its way down (server.ts, SIGTERM): no wait outlives it. A long poll held open would push a restart
// past the minute stack.sh waits for it, so on the way down every poll answers at once and its client reconnects to the
// next process.
export let draining = false
export const drain = () => void (draining = true)
export const gone = (c: { req: { destroyed: boolean } }) => draining || c.req.destroyed
// Reads until what it read holds, the time is up or whoever asked has gone, and gives what it read last: once a second,
// as a push's records are written by the git hook's own process, which cannot wake this one.
export async function poll<T>(gone: () => boolean, until: number, read: () => T | Promise<T>, done: (v: T) => boolean) {
  for (;;) {
    const v = await read()
    if (done(v) || Date.now() >= until || gone()) return v
    await sleep(1000)
  }
}
// The longest a call is held, well inside the gateway's 60 s (12-02: a 60-s hold came back as a 504 from it); the kit's
// `shuimu wait` asks again until its own deadline.
export const HOLD_S = 25
export async function waitFor(repo: Repo, on: string, until: string | null, seconds: number, gone: () => boolean = () => draining) {
  let seen = latestEvent(repo), read = Date.now()
  let d = await docOf(repo, on)
  const cond = parse(until || defaultUntil(d))
  // A job's row and the problem's counts move without an event (a lease, progress), and both are cheap to read again.
  // A route or an issue is worked out from the checks: again once the project has a new event, and every 15 s for what
  // moves without one (the rules in force).
  d = await poll(gone, Date.now() + Math.min(Math.max(seconds, 0), HOLD_S) * 1000, async () => {
    const top = latestEvent(repo)
    if ((d.type !== 'route' && d.type !== 'issue') || top !== seen || Date.now() - read >= 15_000) [d, seen, read] = [await docOf(repo, on), top, Date.now()]
    return d
  }, x => holds(x, cond))
  return holds(d, cond) ? { held: true, until: cond.src, rev: d.rev, state: d } : { held: false, until: cond.src, rev: d.rev, state: d, retry_after_ms: 1000 }
}
// The same as lines a shell reads: `held: yes|no`, `until: …`, then the document, one `path: value` a line.
export function waitText(w: Awaited<ReturnType<typeof waitFor>>) {
  const lines = [`held: ${w.held ? 'yes' : 'no'}`, `until: ${w.until}`]
  const flat = (o: unknown, path: string) => {
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) flat(v, path ? `${path}.${k}` : k)
    else lines.push(`${path}: ${Array.isArray(o) ? o.map(x => (x && typeof x === 'object' ? Object.values(x).join(' ') : String(x))).join(', ') : o ?? ''}`)
  }
  flat(w.state, '')
  return `${lines.join('\n')}\n`
}

// ---- waiters: a wait that outlives its session ----------------------------------------------------------------------

export type Waiter = { id: number; repo_id: number; user_id: number; login: string; addr: string; until: string; created_at: number; expires_at: number; held_at: number | null }
const W = 'SELECT w.*, u.name AS login FROM waiters w JOIN users u ON u.id = w.user_id'
const MAX_OPEN = 50
export const waitersOn = async (repo: Repo) => await all<Waiter>(`${W} WHERE w.repo_id = ? AND w.held_at IS NULL AND w.expires_at > ? ORDER BY w.id`, repo.id, Date.now())
export const waiterJson = (repo: Repo, w: Waiter) => ({ id: w.id, who: w.login, on: w.addr, until: w.until, since: iso(w.created_at), expires_at: iso(w.expires_at), held_at: iso(w.held_at),
  url: `/api/repos/${repo.owner}/${repo.name}/waiters/${w.id}` })

export async function addWaiter(repo: Repo, u: User, on: string, until: string | null, hours = 24) {
  if (!(hours > 0 && hours <= 168)) failWith(422, 'INVALID', 'hours: how long the wait stands, more than 0 and at most 168 (a week).')
  if (((await one<{ n: number }>('SELECT COUNT(*) AS n FROM waiters WHERE user_id = ? AND held_at IS NULL AND expires_at > ?', u.id, Date.now()))?.n ?? 0) >= MAX_OPEN)
    failWith(429, 'INVALID', `You have ${MAX_OPEN} waits open: drop one first (DELETE …/waiters/<id>).`, [`GET /api/repos/${repo.owner}/${repo.name}/waiters`])
  const d = await docOf(repo, on)
  const cond = parse(until || defaultUntil(d)) // a default that names the rev it starts from, fixed now
  const id = Number((await run('INSERT INTO waiters (repo_id, user_id, addr, until, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', repo.id, u.id, d.addr, cond.src, Date.now(), Date.now() + hours * 3_600_000)).lastInsertRowid)
  await fireWaiters(repo) // one that holds already is answered now
  return await one<Waiter>(`${W} WHERE w.id = ?`, id)!
}
export async function dropWaiter(u: User, repo: Repo, id: number) {
  if (Number((await run('DELETE FROM waiters WHERE id = ? AND repo_id = ? AND user_id = ?', id, repo.id, u.id)).changes) !== 1)
    failWith(404, 'NOT_FOUND', `No wait ${id} of yours here.`, [`GET /api/repos/${repo.owner}/${repo.name}/waiters`])
}
// Each open waiter of a project whose condition holds now gets its one notice: the row is taken (held_at) before the
// event is written, so two processes checking at once write one.
const busy = new Map<number, Promise<void>>()
export function fireWaiters(repo: Repo) {
  const pending = (busy.get(repo.id) ?? Promise.resolve()).catch(() => {}).then(() => checkWaiters(repo))
  busy.set(repo.id, pending)
  void pending.finally(() => { if (busy.get(repo.id) === pending) busy.delete(repo.id) }).catch(() => {})
  return pending
}
async function checkWaiters(repo: Repo) {
  for (const w of await waitersOn(repo)) {
    // One who can no longer read the project waits on nothing there.
    if (!await canRead(await userById(w.user_id), repo)) {
      await run('DELETE FROM waiters WHERE id = ?', w.id)
      continue
    }
    const d = await docOf(repo, w.addr).catch(() => null)
    if (!d || !holds(d, parse(w.until))) continue
    await transaction(async () => {
      if (!(await run('UPDATE waiters SET held_at = ? WHERE id = ? AND held_at IS NULL', Date.now(), w.id)).changes) return
      const said = [d.state, d.verdict ? `verdict ${d.verdict}` : '', typeof d.summary === 'string' && d.summary ? d.summary : ''].filter(Boolean).join(' · ')
      // A direct notice belongs to the waiter alone, and does not wake other waits on this project.
      const id = await event(repo, null, 'wait_held', { waiter: w.id, on: d.addr, until: w.until, user: w.login, said: said.slice(0, 300) }, [w.user_id], true)
      await run('UPDATE waiters SET event_id = ? WHERE id = ?', id, w.id)
    })
  }
}
// Every project with an open waiter, checked again: what the git hook's process changed, and what changed without an
// event (a job starting), is seen within one sweep (src/server.ts).
export async function sweepWaiters() {
  for (const { repo_id } of await all<{ repo_id: number }>('SELECT DISTINCT repo_id FROM waiters WHERE held_at IS NULL AND expires_at > ?', Date.now())) {
    const repo = await repoById(repo_id)
    if (repo) await fireWaiters(repo)
  }
}
onEvent(async (repo, _u, _kind, _data, direct) => {
  if (!direct && await one('SELECT 1 FROM waiters WHERE repo_id = ? AND held_at IS NULL LIMIT 1', repo.id)) setImmediate(() => void fireWaiters(repo).catch(e => console.error(`waiters: ${(e as Error).message}`)))
})
