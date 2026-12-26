// A decision for the agent to make before it binds or pushes. The map is guidance. A route's Next is the author's
// suggestion at one commit. Only a live issue can support the first push, and only the push claims it.
import * as core from './core.ts'
import type { Repo, User } from './core.ts'
import { all } from './db.ts'
import { freeIssues } from './problems.ts'
import { hasStep, isLeft, routeNotes, type Route } from './route-notes.ts'
import { mapForWork } from './solution-map.ts'
import { isWorkMany } from '#forge/issues.ts'

const cite = (r: Route) => ({
  branch: r.name, sha: r.sha, issue: r.issue, notes: r.dir + '/README.md', merged: r.merged,
  aim: r.aim, heading: r.heading, next: r.step, established: r.established.slice(0, 2).map(e => ({ ...e, text: core.clip(e.text, 160) })),
  tried: r.tried.slice(0, 2).map(t => core.clip(t, 160)),
})

// Search a proposed title as well as literal identifiers. Shared words are evidence to inspect, never a veto.
// Use adjacent pairs in Chinese (no word boundaries), and discount words common across this project's titles.
export const words = (text: string) => {
  const terms = new Set<string>()
  for (const word of text.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? []) {
    if (/^\p{Script=Han}/u.test(word)) {
      const chars = [...word]
      for (let i = 1; i < chars.length; i++) terms.add(chars[i - 1] + chars[i])
    } else if (word.length > 1 && !/^(the|of|for|on|at|an|is|in|to|by|with|and|from|or|as|how|can)$/.test(word)) terms.add(word)
  }
  return terms
}
const visibleWork = `NOT EXISTS (SELECT 1 FROM post_threads t WHERE t.repo_id = i.repo_id AND t.number = i.number)
      AND (head IS NULL OR head NOT GLOB '${core.WRITING_GLOB}')`
type Match = { number: number; title: string; head: string | null; state: string }
const titleIndex = core.perRepo(async (repo: Repo) => {
  const rows = await all<Match>(`SELECT number, title, head, state FROM issues i WHERE repo_id = ? AND ${visibleWork} ORDER BY number DESC`, repo.id)
  const index = new Map<string, Match[]>()
  for (const row of rows) {
    row.title = core.clip(row.title, 180)
    for (const term of words(row.title)) {
      if (!index.has(term)) index.set(term, [])
      index.get(term)!.push(row)
    }
  }
  return { index, total: rows.length }
})
async function similar(repo: Repo, query: string, omit: Set<number>, limit: number) {
  const terms = words(query)
  if (terms.size < 2) return []
  const { index, total } = await titleIndex(repo)
  const found = new Map<Match, { score: number; shared: string[] }>()
  for (const term of terms) {
    const rows = index.get(term) ?? []
    const weight = Math.log((1 + total) / (1 + rows.length))
    for (const row of rows) if (!omit.has(row.number)) {
      const hit = found.get(row) ?? { score: 0, shared: [] }
      hit.score += weight
      hit.shared.push(term)
      found.set(row, hit)
    }
  }
  return [...found].filter(([, hit]) => hit.shared.length >= 2)
    .sort(([a, x], [b, y]) => y.score - x.score || b.number - a.number)
    .slice(0, limit).map(([row, hit]) => ({ ...row, shared: hit.shared }))
}

// A literal probe for a theorem, file, issue title, etc. Give open and finished work separate space. Never infer
// novelty from an empty result. Drafts of articles and their discussion threads are outside the research board.
async function related(repo: Repo, query: string, limit: number) {
  const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%'
  const matches = (open: boolean) => all<Match>(
    `SELECT number, title, head, state FROM issues i WHERE repo_id = ? AND (state = 'open') = (? = 1)
      AND ${visibleWork}
      AND (title ILIKE ? ESCAPE '\\' OR body ILIKE ? ESCAPE '\\')
      ORDER BY (title ILIKE ? ESCAPE '\\') DESC, number DESC LIMIT ?`, repo.id, open, pattern, pattern, pattern, limit + 1)
  const [active, past, notes] = await Promise.all([matches(true), matches(false), routeNotes(repo)])
  const term = query.toLowerCase()
  const routes = notes.filter(r => [r.name, r.heading, r.aim, ...r.next, ...r.tried, ...r.established.map(e => e.text), ...r.depends.map(d => d.text)]
    .some(x => x?.toLowerCase().includes(term)))
  const brief = (items: typeof active) => items.slice(0, limit).map(i => ({ ...i, title: core.clip(i.title, 180) }))
  const open = brief(active), finished = brief(past)
  return {
    query, open, finished, routes: routes.slice(0, limit).map(r => ({ ...cite(r), status: r.status })),
    also_check: await similar(repo, query, new Set([...open, ...finished].map(i => i.number)), limit),
    truncated: [active, past, routes].some(xs => xs.length > limit),
    scope: 'Literal match in issue and PR titles and bodies, route names and parsed notes. also_check suggests titles sharing words. Try alternate terms and check the files. No match does not establish novelty.',
  }
}

// Take one per issue before taking a second. A stable permutation within the recent window means simultaneous
// readers get different starting points without creating a reservation or changing what anyone is allowed to do.
function spread<T>(items: T[], who: string, id: (x: T) => string) {
  if (!who) return items
  return items.map(x => ({ x, key: core.sha256(who + '/' + id(x)) })).sort((a, b) => a.key.localeCompare(b.key)).map(s => s.x)
}
function sample(rows: Route[], who: string, limit: number) {
  const steps = new Set<string>(), issues = new Set<number | null>(), first: Route[] = [], rest: Route[] = []
  for (const r of spread(rows.slice(0, Math.max(24, limit * 4)), who, x => x.name)) {
    const step = r.step!.toLowerCase()
    if (steps.has(step)) continue
    steps.add(step)
    if (issues.has(r.issue)) rest.push(r)
    else first.push(r)
    issues.add(r.issue)
  }
  return first.concat(rest).slice(0, limit).map(cite)
}

export async function researchNext(repo: Repo, user: User | null, params: URLSearchParams) {
  const positive = (name: string, max: number) => {
    const raw = params.get(name)
    if (raw == null) return null
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) core.fail(422, `${name} must be an integer between 1 and ${max}.`)
    return Number(raw)
  }
  const limit = positive('limit', 10) ?? 3, focus = positive('issue', Number.MAX_SAFE_INTEGER)
  const q = params.get('q')?.trim()
  if (q != null) {
    if (!q || q.length > 120 || focus != null) core.fail(422, 'Give one search term of 1 to 120 characters. Omit issue to search the whole project.')
    return related(repo, q, limit)
  }
  const who = user?.name ?? ''
  const [issues, routes, map, pulls, held, tip] = await Promise.all([
    core.listIssues(repo, { limit: -1 }), routeNotes(repo), mapForWork(repo),
    all<{ head: string; number: number; title: string }>(`SELECT head, number, title FROM issues
      WHERE repo_id = ? AND head IS NOT NULL AND state = 'open' AND head NOT GLOB '${core.WRITING_GLOB}' ORDER BY number DESC`, repo.id),
    core.claims({ repo }), core.defaultTip(repo),
  ])
  const goal = (i: typeof issues[number]) => core.labelsOf(i).includes('goal')
  const inside = (n: number) => focus == null || focus === n
  const goalIssues = issues.filter(i => inside(i.number) && goal(i))
  const work = await isWorkMany(repo, goalIssues.map(i => i.number))
  const goals = goalIssues.filter(i => work.has(i.number))
  const current = new Map(issues.map(i => [i.number, i]))
  if (focus && !current.has(focus)) core.fail(404, 'No such open issue. Read the issue history before choosing a new step.')
  // A research handoff has no implied preference for starter tasks. Putting the one tiny issue first for
  // everyone sent 34 of 64 independent readers to the same page correction in the P vs NP replay.
  const free = spread((await freeIssues(repo, issues)).filter(i => inside(i.number) && !goal(i) && !i.doneOn &&
    (!i.takeOver || i.takeOver.party !== (user?.owner_id ?? user?.id))), who, i => '#' + i.number)
  const available = new Set(free.filter(i => !i.takeOver).map(i => i.number))
  for (const g of goals) available.add(g.number)
  const busy = new Set([...pulls.map(p => p.head), ...held.map(c => c.branch)])
  const now = Date.now()
  const leads: Route[] = [], continuations: Route[] = []
  for (const r of routes) {
    if (!hasStep(r) || r.issue == null || !inside(r.issue) || !isLeft(r, now) || busy.has(r.name) || r.continued_by.length) continue
    if (available.has(r.issue)) continuations.push(r)
    else if (!current.has(r.issue)) leads.push(r)
  }
  const areas = (map ?? []).filter(n => n.next && (!focus || goals.length || n.now.some(p => p.number === focus)))
  const byBranch = new Map(routes.map(r => [r.name, r]))
  const review = pulls.filter(p => !focus || focus === byBranch.get(p.head)?.issue)
  const continuing = sample(continuations, who, limit)
  const prior = sample(leads, who, limit)
  const directions = [
    ...(continuing.length ? ['continue'] : []), ...(free.length ? ['claim'] : []),
    ...(goals.length ? ['start'] : []), ...(goals.length && (prior.length || areas.length) ? ['propose'] : []),
  ]
  const describe = (i: typeof issues[number]) => ({
    issue: i.number, title: core.clip(i.title, 180), labels: core.labelsOf(i),
    pr: goal(i) ? `Part of #${i.number}` : `Closes #${i.number} only when fully resolved`,
  })
  return {
    project: repo.owner + '/' + repo.name, default_sha: tip, focus,
    consider_first: who && !focus ? spread(directions, who + '/' + repo.id, x => x)[0] ?? null : null,
    choose: 'Respect assigned work. If free to choose, investigate consider_first first to spread effort, then compare alternatives. Prefer a checkable research advance over a routine edit. Only propose a distinct, sourced gap. Recheck /next?issue=N before the first push. This read reserves nothing.',
    continue: continuing,
    claim: free.slice(0, limit).map(i => ({ ...describe(i), ...(i.takeOver ? { take_over: { pr: i.takeOver.pr, branch: i.takeOver.head, review: i.takeOver.said } } : {}) })),
    start: goals.slice(0, limit).map(i => ({ ...describe(i), active_claims: held.filter(c => c.issue === i.number).length })),
    in_progress: {
      claims: held.filter(c => inside(c.issue)).slice(0, limit).map(c => ({ issue: c.issue, branch: c.branch })),
      pulls: review.slice(0, limit).map(p => ({ number: p.number, branch: p.head, title: core.clip(p.title, 140) })),
    },
    map_steps: spread(areas, who, n => n.key).slice(0, limit).map(n => ({ key: n.key, next: core.clip(n.next!, 260), open: n.now.filter(p => !p.closed).map(p => p.number).slice(0, 10) })),
    historical_leads: prior,
    propose: {
      search: 'GET /api/repos/' + repo.owner + '/' + repo.name + '/next?q=<term>',
      when: 'Check prior issues, PRs, routes and the current default branch. Historical leads are unconfirmed. Never claim a closed issue. Only propose a distinct gap with a source, what remains unknown and a reproducible completion test.',
      post: 'POST /api/repos/' + repo.owner + '/' + repo.name + '/issues',
    },
  }
}
