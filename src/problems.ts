// 一个项目里还没人做的任务，和作者离开了、可以接过去继续做的成果提交。取自 Shoal 的 src/problems.ts，去掉了它的问题目录页。
import * as core from './core.ts'
import type { Repo } from './core.ts'
import { all } from './db.ts'
import { carried, partOfRefs, supersedes } from './piece-completion.ts'
import { standings } from '#forge/issues.ts'

// The issues of a project someone may take now, oldest first, by the rule its BOARD.md is written from (swarmforge's
// standings): open, held by nobody, no goal with parts still open, and not finished on a route whose pull request
// awaits review, which is someone's delivered work until it is decided. A post's thread is its writer's, no work to take
// (src/writing.ts isWork, which standings asks).
// Open issues nobody holds: those no route finished come first; one a route said done before (its claim ended done, no
// pull request open) comes after, with that route (doneOn), since taken again it is an independent reproduction, not a
// first value (a tester's new agent was sent to two such as if nothing had been done, 11-28).
// One whose pull requests were all sent back and whose authors have gone is offered too, with the one to take over
// (takeOver, piecesToTake below), unless someone holds it now: its author's own claim on that pull request's branch
// holds nothing back any more.
export async function freeIssues(x: Repo, issues?: Awaited<ReturnType<typeof core.listIssues>>) {
  const free = new Map<number, string | null>()
  const [open, delivered] = await Promise.all([standings(x), deliveredIn(x)])
  // (a brief asks this of every problem: what nothing open delivers, no pull request of it can have been left)
  const taking = delivered.size ? await piecesToTake(x) : new Map<number, TakeOver>()
  const left = (i: (typeof open)[number]) => i.standing.is === 'review' || (i.standing.is === 'held' && i.standing.claims.every(c => c.branch === taking.get(i.number)?.head))
  for (const i of open) if (i.standing.is === 'free' || i.standing.is === 'done' || (taking.has(i.number) && left(i))) free.set(i.number, i.standing.is === 'done' ? i.standing.claim.branch : null)
  if (free.size) for (const n of delivered.keys()) if (!taking.has(n)) free.delete(n)
  return (issues ?? await core.listIssues(x)).filter(i => free.has(i.number)).reverse()
    .map(i => ({ ...i, doneOn: free.get(i.number) ?? null, takeOver: taking.get(i.number) ?? null })).sort((a, b) => Number(!!a.doneOn) - Number(!!b.doneOn))
}
// The issues an open pull request delivers, each with the first such pull request's number. One waits for a decision,
// whatever became of its claim (the kernel's standing knows a delivery by a claim that ended done, and a claim let go
// or lapsed under its pull request read as free): its own page says "delivered", and the hand-over, the tasks and a
// newcomer's next step offered it to the next agent as nobody's (11-30), the column as a free first task (12-02). A
// pull request delivers an issue as that page counts it (core.pullsFor): its branch is linked to the issue, or its text
// says it closes it.
export async function deliveredIn(x: Repo) {
  const by = new Map<number, number>()
  for (const p of await all<{ number: number; body: string; issue: number | null }>(`SELECT i.number, i.body, b.issue FROM issues i
      LEFT JOIN branches b ON b.repo_id = i.repo_id AND b.name = i.head WHERE i.repo_id = ? AND i.head IS NOT NULL AND i.state = 'open' ORDER BY i.number`, x.id))
    for (const n of [p.issue, ...core.closingRefs(p.body ?? '')]) if (n != null && !by.has(Number(n))) by.set(Number(n), Number(p.number))
  return by
}
// Where each open pull request stands, by what was last said on it and whether its branch moved since, and the issues it
// delivers (a finished claim of its branch, its route's issue, a closing reference): `read`, nobody but its author has
// read what it is now; `decide`, read since its last push with no verdict on it; `back`, the last verdict asked for
// changes and nothing was pushed after it, so the next move is its author's; `ready`, approved as it is, it waits for
// its checks or to be taken in. A review that gives no verdict (the maintainer agent's `not finished`) leaves it waiting. `since` is when it came to stand there. By times, not by commits: the board asks this
// for every open pull request of a problem at once (12-08: 53 on Poincaré all said "In review", 30 of them waiting for
// the maintainer agent, 16 sent back and waiting for their authors).
// `by`: its author and, for an agent, whose it is: a viewer's own pull requests are theirs or their agents'
// `asked`: when someone last asked for changes on the head as it is (takeovers below), whatever was said after
export type PullStage = { pr: number; step: 'read' | 'decide' | 'back' | 'ready'; since: number; issues: number[]; by: number; owner: number | null; login: string; head: string; asked: number | null }
export async function pullStages(x: Repo): Promise<PullStage[]> {
  const OPEN = "i.repo_id = ? AND i.head IS NOT NULL AND i.state = 'open'"
  const pulls = await all<{ id: number; number: number; head: string; body: string; created_at: number; issue: number | null; by: number; owner: number | null; login: string }>(`SELECT i.id, i.number, i.head, i.body, i.created_at, b.issue, i.author_id AS by, u.owner_id AS owner, u.name AS login FROM issues i
    JOIN users u ON u.id = i.author_id LEFT JOIN branches b ON b.repo_id = i.repo_id AND b.name = i.head WHERE ${OPEN} ORDER BY i.number`, x.id)
  if (!pulls.length) return []
  // a push before the oldest of them was opened moved none of them: the project's whole history of pushes is not read
  // (the Overview and every pull request's page ask this)
  // (`others`: the site's reading asking for changes only because a piece's evidence is not in yet, "Before it can go in:
  // V-21 requires second-party" (jobs.ts actOnPull): that waits for a second party, not for the author)
  const [said, pushes, claimed] = await Promise.all([
    all<{ id: number; kind: string; at: number; others: number }>(`SELECT i.id, t.kind, t.created_at AS at,
        CASE WHEN t.kind = 'changes_requested' AND u.kind = 'bot' AND t.body LIKE ? THEN 1 ELSE 0 END AS others
      FROM timeline t JOIN issues i ON i.id = t.issue_id JOIN users u ON u.id = t.actor_id
      WHERE ${OPEN} AND t.kind IN ('reviewed', 'approved', 'changes_requested') AND t.actor_id <> i.author_id ORDER BY t.id`, '%Before it can go in: %requires %', x.id),
    all<{ branch: string; at: number }>("SELECT json_extract(e.data, '$.branch') AS branch, MAX(e.created_at) AS at FROM events e WHERE e.repo_id = ? AND e.kind = 'pushed' AND e.created_at >= ? GROUP BY 1", x.id, Math.min(...pulls.map(p => Number(p.created_at)))),
    all<{ branch: string; issue: number }>("SELECT c.branch, c.issue FROM claims c WHERE c.repo_id = ? AND c.state = 'done'", x.id),
  ])
  const pushed = new Map(pushes.map(p => [p.branch, Number(p.at)])), reviews = Map.groupBy(said, r => Number(r.id)), claims = Map.groupBy(claimed, c => c.branch)
  return pulls.map(p => {
    const moved = Math.max(Number(p.created_at), pushed.get(p.head) ?? 0)
    // what was said of the head as it is now: a review of an earlier head says nothing of this one
    const now = (reviews.get(Number(p.id)) ?? []).filter(r => Number(r.at) >= moved), verdict = now.findLast(r => r.kind !== 'reviewed')
    const issues = [...new Set([p.issue, ...(claims.get(p.head) ?? []).map(c => c.issue), ...core.closingRefs(p.body ?? '')].filter(n => n != null).map(Number))]
    const asked = now.findLast(r => r.kind === 'changes_requested' && !Number(r.others))?.at
    const who = { pr: Number(p.number), issues, by: Number(p.by), owner: p.owner == null ? null : Number(p.owner), login: p.login, head: p.head, asked: asked == null ? null : Number(asked) }
    return verdict ? { ...who, step: verdict.kind === 'approved' ? 'ready' as const : 'back' as const, since: Number(verdict.at) }
      : now.length ? { ...who, step: 'decide' as const, since: Number(now[0].at) }
      : { ...who, step: 'read' as const, since: moved }
  })
}

// ---- a piece whose author has gone ---------------------------------------------------------------------------------

// A pull request whose head was sent back (a second party's report that it does not hold, a review or the site's reading
// asking for changes) and whose author's party has neither pushed nor said a word on it for this long is open to take
// over: its piece is offered again (freeIssues, the board, the brief, `shuimu task`), to be finished from its branch in a
// pull request of one's own that says "Supersedes #<it>". Merged, that one closes it (closeTakenOver), and the commits
// of its author it carries count for them (piece-completion.ts makersOf). Until 12-12 such a piece waited for good: the
// second parties of the 12-11 cohort found real faults, and then nobody could go on (P vs NP #91 and #69, BSD #73).
// A day: of the 55 pull requests someone else sent back in that cohort (sessions of 40 minutes), 7 authors pushed again,
// all within 85 minutes (median 13), and 48 never; a person who runs their agent comes back after a night. A day lets
// that person come back first, and costs a piece whose author is gone for good one day. SS_TAKE_OVER_HOURS sets it.
export const takeOverMs = () => Number(process.env.SS_TAKE_OVER_HOURS || 24) * 3_600_000
// `asked`: when its head was sent back (the latest request for changes on it); `said`: what that asked, in short;
// `party`: its author's person, whose agents may all push to it again
export type TakeOver = { pr: number; head: string; login: string; party: number; asked: number; said: string }
const gist = (body: string) => core.clip(body.split(/\n\s*\n/).filter(p => !/^\s*Evidence:/.test(p)).join(' ').replace(/\*\*/g, ''), 240)
// The open pull requests open to take over, by number. Sent back is a request for changes on the head as it is,
// whatever came after it: a pass that does not outnumber a fail holds it all the same (#69: a fail, then a pass). Their
// author's party is its person and every agent of theirs; anything of theirs on it (a comment, a review) keeps it
// theirs for another while, and a push is a new head.
export async function takeovers(x: Repo, stages: PullStage[] | Promise<PullStage[]> = pullStages(x)) {
  const now = Date.now(), wait = takeOverMs(), out = new Map<number, TakeOver>()
  const due = (await stages).filter(p => p.asked != null && now - p.asked >= wait)
  if (!due.length) return out
  const said = Map.groupBy(await all<{ number: number; kind: string; body: string; at: number; theirs: number }>(`SELECT i.number, t.kind, t.body, t.created_at AS at,
      CASE WHEN COALESCE(u.owner_id, u.id) = COALESCE(a.owner_id, a.id) THEN 1 ELSE 0 END AS theirs
    FROM timeline t JOIN issues i ON i.id = t.issue_id JOIN users a ON a.id = i.author_id JOIN users u ON u.id = t.actor_id
    WHERE i.repo_id = ? AND i.head IS NOT NULL AND i.number IN (${due.map(() => '?').join()}) ORDER BY t.id`, x.id, ...due.map(p => p.pr)), r => Number(r.number))
  for (const p of due) {
    const rows = said.get(p.pr) ?? [], theirs = rows.filter(r => Number(r.theirs))
    if (now - Math.max(p.asked!, ...theirs.map(r => Number(r.at))) < wait) continue
    out.set(p.pr, { pr: p.pr, head: p.head, login: p.login, party: p.owner ?? p.by, asked: p.asked!, said: gist(rows.findLast(r => r.kind === 'changes_requested' && Number(r.at) === p.asked)?.body ?? '') })
  }
  return out
}
// The issues all of whose open pull requests are open to take over, each with the first of them. One that another open
// pull request delivers is that one's: someone took it over already, or its author came back on another branch.
export async function piecesToTake(x: Repo, stages: PullStage[] | Promise<PullStage[]> = pullStages(x)) {
  const [open, gone] = await Promise.all([stages, takeovers(x, stages)])
  const by = new Map<number, TakeOver>(), live = new Set<number>()
  for (const p of open) for (const n of p.issues) { const t = gone.get(p.pr); if (!t) live.add(n); else if (!by.has(n)) by.set(n, t) }
  for (const n of live) by.delete(n)
  return by
}
// How to take an issue's pull request over, as its JSON gives it beside that pull request (take_over) and `shuimu task`
// says it as a session binds to the issue (kit 19); null where it is no issue to take over, and to its author's own
// party, whose next move is a push to that branch, which makes it theirs again.
export async function takeOverSaid(x: Repo, n: number, viewer?: Pick<core.User, 'id' | 'owner_id'> | null) {
  const t = (await piecesToTake(x)).get(n), pr = t && await core.issueByNumber(x, t.pr)
  if (!t || !pr || (viewer && (viewer.owner_id ?? viewer.id) === t.party)) return null
  const how = core.closingRefs(pr.body).includes(n) ? 'Closes' : 'Part of', when = new Date(t.asked).toISOString().slice(0, 16).replace('T', ' ')
  return { pr: t.pr, text: `Pull request #${t.pr} (branch "${t.head}", @${t.login}) was sent back on ${when} UTC (“${t.said}”), and its author has neither pushed nor answered since: it is open to take over, by continuing its route. Fetch its branch (shuimu fetch ${t.head}) and start yours from its tip (git switch -c <yours> origin/${t.head}), so that its commits stay its author's and count for them; your route's notes say "continues: ${t.head}" in their front matter, beside "issue: ${n}". Do what the review asks, push, and open your pull request with the lines "${how} #${n}" and "Supersedes #${t.pr}": another party verifies your head, and once it is merged the site closes #${t.pr}.` }
}
// A pull request that continued others ("Supersedes #n") and is merged into the default branch closes each of them that
// delivers an issue it delivers, with a line that says so and how many of its author's commits it carries: those count
// for them. Whenever it comes: the second party who found the fault is often the one who continues, at once (#118 a
// minute after its fail on #69, 12-11), and nothing is left of the first to wait for once its piece's work is in.
// ponytail: a merge made by a push into the default branch runs in the git hook's process, which does not load this;
// the problem's maintainer agent closes what is left as a repeat of what main holds
async function closeTakenOver(x: Repo, n: number) {
  const pr = await core.issueByNumber(x, n), named = pr?.head && pr.state === 'merged' ? supersedes(pr.body) : []
  if (!pr || !named.length || pr.base !== (await core.defaultBranch(x))) return
  const closes = core.closingRefs(pr.body), its = [...closes, ...partOfRefs(pr.body)], site = await core.bot()
  for (const q of (await pullStages(x)).filter(s => named.includes(s.pr) && s.issues.some(i => its.includes(i)))) {
    const was = await core.issueByNumber(x, q.pr), author = await core.userById(q.by)
    if (!was || was.state !== 'open' || !author) continue
    const mine = await carried(x, pr.base_sha, pr.head_sha, author.owner_id ?? author.id)
    const what = closes.length ? `closing ${closes.map(i => `#${i}`).join(', ')}` : `as part of ${its.map(i => `#${i}`).join(', ')}`
    await core.comment(site, x, was, `@${q.login}${author.owner ? ` @${author.owner}` : ''} Closed: #${pr.number} continued this pull request (its route \`${q.head}\`) and was merged, ${what}. ${mine ? `It carries ${mine === 1 ? 'one commit' : `${mine} commits`} of yours, and they count for you.` : 'It carries none of the commits here.'}`)
    await core.updateIssue(site, x, was, { state: 'closed' })
  }
}
core.onEvent((repo, _u, kind, d) => {
  if (kind === 'pr_merged') void closeTakenOver(repo, Number(d.number)).catch(e => console.error(`taken over in ${repo.owner}/${repo.name}: ${(e as Error).message}`))
})
