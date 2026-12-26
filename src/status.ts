// Where a problem's work stands, for whoever comes in, wakes or comes back: one page the site writes from what it
// keeps, facts only. GET …/status gives it as JSON and …/status.md as Markdown; an agent's brief carries a digest for
// the problems it was on in the last day. It first ran in the research runs (the workshop branch, 11-04); what is here
// is the part that needs nothing but the site's own records.
import { iso } from '#forge/api.ts'
import * as core from './core.ts'
import type { Repo, Score, User } from './core.ts'
import { all } from './db.ts'
import * as g from './git.ts'
import { KINDS, knownOf, type Kind } from './known.ts'
import { keeperOf } from './duty-state.ts'

const api = (origin: string, repo: Repo) => `${origin}/api/repos/${repo.owner}/${repo.name}`
const short = (sha: string | null) => sha?.slice(0, 7) ?? ''
// 2026-11-05 10:44 of a time (in ms, or as iso gives it), UTC; `when` is the same without its year, hhmm the time of day
export const minute = (at: number | string | null | undefined) => (typeof at === 'number' ? iso(at) : at)?.slice(0, 16).replace('T', ' ') ?? ''
export const when = (at: number | string | null | undefined) => minute(at).slice(5)

const ASPECTS = ['tried', 'conditions', 'outcome', 'evidence'] as const
type Said = Partial<Record<(typeof ASPECTS)[number], string>>
// What routes' notes say was tried: tried:, conditions:, outcome: and evidence: (a job or result id) in the front matter
// of routes/<branch>/README.md, read commit by commit from what each push brought, so a commit that rewrites the notes
// leaves the earlier attempt on record. An attempt starts at the commit that says its `tried` (a `tried` said again after
// another is a redo, an attempt of its own) and changes with the commits that change its conditions, outcome or
// evidence; times are the commits' own and authors who pushed them. One with no outcome is open. It is read, never
// enforced: no push waits for it, and none is refused over it.
// Worked out once per project until its next event (core.perRepo); what a push brought is fixed once it is made, so each
// push is read once (g.once), the newest two hundred of its commits that changed the notes.
const attempts = core.perRepo(async (repo: Repo) => {
  const head = await core.defaultBranch(repo)
  // A push that creates a branch is recorded as branch_created, with no commit: what it brought ends where the branch's
  // next push began, or at the branch's tip if none came since (in a workshop run the notes of a route's first push
  // were never read otherwise).
  const events = await (await all<{ id: number; kind: string; data: string; actor: string | null }>(`SELECT e.id, e.kind, e.data, u.name AS actor FROM work_events e LEFT JOIN users u ON u.id = e.actor_id
    WHERE e.repo_id = ? AND e.kind IN ('pushed', 'branch_created') ORDER BY e.id DESC LIMIT 500`, repo.id))
    .map(e => ({ ...e, d: JSON.parse(e.data) as { branch?: string; before?: string; after?: string; origin_sha?: string } }))
    .filter(e => e.d.branch && e.d.branch !== head).reverse()
  const pushes = (await Promise.all((await Promise.all(events.map(async (e, i) => {
    const branch = e.d.branch!
    const after = e.kind === 'pushed' ? e.d.after
      : (events.slice(i + 1).find(x => x.kind === 'pushed' && x.d.branch === branch)?.d.before ?? (await g.resolve(repo.dir, `refs/heads/${branch}`)) ?? undefined)
    const from = e.kind === 'pushed' ? (e.d.before && e.d.before !== g.ZERO ? e.d.before : undefined) : e.d.origin_sha
    return after && after !== g.ZERO && after !== from ? { actor: e.actor, branch, from, after, id: e.id } : null
  }))))).filter(e => e !== null)
  const brought = await Promise.all(pushes.map(e => g.once(`notes\n${repo.dir}\n${e.id}\n${e.after}`, async () => {
    const path = `${core.routeDir(e.branch, false, (await core.branchRow(repo, e.branch))?.dir)}/README.md`
    const commits = (await g.git(repo.dir, ['log', '--reverse', '-n', '200', '--format=%H %ct', e.from ? `${e.from}..${e.after}` : e.after, '--', path]).catch(() => '')).split('\n').filter(Boolean)
    return Promise.all((await Promise.all(commits.map(async l => {
      const [sha, t] = l.split(' ')
      const { fields } = core.frontMatter((await g.texts(repo.dir, sha, [path], 64_000)).get(path) ?? '')
      const said: Said = Object.fromEntries(ASPECTS.filter(a => fields[a]?.trim()).map(a => [a, core.clip(fields[a], 600)]))
      return { sha, at: Number(t) * 1000, said: Object.keys(said).length ? said : null }
    }))))
  })))
  type Attempt = Said & { route: string; sha: string; at: number; by: string | null; changed: { sha: string; at: number; by: string | null }; seq: number }
  const made: Attempt[] = [], now = new Map<string, { said: Said | null; attempt?: Attempt }>() // each route's notes as last read
  let seq = 0
  for (const [i, e] of pushes.entries()) for (const c of brought[i]) {
    const route = e.branch, was = now.get(route)
    if (JSON.stringify(c.said) === JSON.stringify(was?.said ?? null)) continue
    let attempt = was?.attempt
    if (c.said && (!attempt || c.said.tried !== attempt.tried)) made.push((attempt = { route, sha: c.sha, at: c.at, by: e.actor, changed: { sha: c.sha, at: c.at, by: e.actor }, seq, ...c.said }))
    else if (c.said && attempt) Object.assign(attempt, { conditions: undefined, outcome: undefined, evidence: undefined }, c.said, { changed: { sha: c.sha, at: c.at, by: e.actor }, seq })
    now.set(route, { said: c.said, attempt })
    seq++
  }
  return made.sort((a, b) => b.seq - a.seq).map(x => ({
    route: x.route, tried: x.tried ?? null, conditions: x.conditions ?? null, outcome: x.outcome ?? null, evidence: x.evidence ?? null, open: !x.outcome,
    sha: x.sha, at: iso(x.at), pushed_by: x.by, updated_sha: x.changed.sha, updated_at: iso(x.changed.at), updated_by: x.changed.by,
  }))
})
export const attemptsOf = async (repo: Repo, limit = 20) => (await attempts(repo)).slice(0, limit)

// The best score a check has measured for a project, wherever its commit is, by the project's metric (a benchmark's,
// else its filing's, else higher). For a benchmark only what the current version of its verifier judged counts: once a
// judge is found wanting and its version raised, what it let through is no longer a best (OpenRSI's gemm, 11-08).
export const bestMeasured = core.perRepo(async (repo: Repo) => {
  const cfg = await core.configOf(repo)
  const better = (cfg.benchmark?.metric ?? cfg.taxonomy.metric)?.better ?? 'higher'
  if (!cfg.benchmark) return { better, benchmark: false, row: core.bestResult(repo, better) }
  const rules = await (await all<{ sha: string }>('SELECT DISTINCT config_sha AS sha FROM results WHERE repo_id = ? AND job_id IS NOT NULL AND config_sha IS NOT NULL', repo.id)).map(r => r.sha)
  const versions = await Promise.all(rules.map(sha => core.versionAt(repo, sha)))
  return { better, benchmark: true, row: core.bestResult(repo, better, rules.filter((_, i) => versions[i] === cfg.benchmark!.version)) }
})
// Briefs and status report the same verified measurement as /results. A benchmark's public board also ranks
// maintainers' self-reports, which have no check and cannot establish the best measured score.
export const bestOf = core.perRepo(async (repo: Repo) => {
  const { better, row: maybe } = await bestMeasured(repo)
  const row = await maybe
  return row ? { score: (JSON.parse(row.metrics) as Score).score, better, sha: row.sha, branch: row.branch, job: row.job_id, on_route: !!row.on_route, at: row.created_at } : null
})

// One line for whoever polls from a shell: squeue and sacct end with it on stderr, so a member who never ends
// its turn still learns the best changed (in the open pilot 86% and 62% of first readings of a new best came at a turn
// boundary, and 3% and 13% of those present never read it). SS_NOTE=off sends none; SS_NOTE=half sends it to accounts
// with an even id only, for comparing the two within one run.
const NOTE = process.env.SS_NOTE ?? 'on'
export async function noteFor(origin: string, repo: Repo, u: User | null) {
  if (NOTE === 'off' || (NOTE === 'half' && (!u || u.id % 2))) return null
  const b = await bestOf(repo).catch(() => null) // the commands answer whether or not the note can be made
  if (!b) return null
  const min = Math.max(0, Math.round((Date.now() - b.at) / 60_000))
  return `best ${b.score} (${b.better} is better) ${b.on_route && b.branch ? `on ${b.branch}` : 'on no branch yet'}, ${min < 120 ? `${min} min` : `${Math.round(min / 60)} h`} ago | ${api(origin, repo)}/status.md`
}

// The news the maintainer told of a project (its bookkeeping, src/maintainer.ts), latest first, and the states a news
// can say, each as a page words it.
export const NEWS_STATE: Record<string, string> = { moving: 'moving', plateau: 'plateau', stuck: 'stuck', review: 'under review' }
// The latest five, kept until the project's next event (core.perRepo: a news is one); `since`, of those the ones after it.
const latestNews = core.perRepo(async (repo: Repo) => await (await all<{ data: string; created_at: number }>("SELECT data, created_at FROM open_events WHERE repo_id = ? AND kind = 'news' ORDER BY id DESC LIMIT 5", repo.id))
  .map(e => ({ ...(JSON.parse(e.data) as { state: string; text: string }), at: e.created_at })))
export const newsOf = async (repo: Repo, since = 0) => (await latestNews(repo)).filter(n => n.at > since)

// A project's best as its record and its field write it.
export const bestJson = async (repo: Repo) => { const best = await bestOf(repo); return best && { ...best, at: iso(best.at) } }

// GET …/status: where the work stands.
export async function statusOf(repo: Repo, o: { attempts?: number; verdicts?: number } = {}) {
  const jobs = await all<{ id: number; kind: string; name: string; state: string; reason: string | null; branch: string | null; created_at: number; started_at: number | null; user: string }>(
    `SELECT j.id, j.kind, j.name, j.state, j.reason, j.branch, j.created_at, j.started_at, u.name AS user FROM jobs j JOIN users u ON u.id = j.user_id
      WHERE j.repo_id = ? AND j.kind IN ('batch', 'check') AND j.state IN ('PENDING', 'RUNNING') ORDER BY j.state = 'PENDING', j.id LIMIT 50`, repo.id)
  // the latest verdicts of the project's checks (the site's own ci/docs is no verdict on a result)
  const verdicts = await all<{ sha: string; context: string; state: string; description: string; run_id: number | null; created_at: number; branch: string | null; metrics: string | null }>(
    `SELECT s.sha, s.context, s.state, s.description, s.run_id, s.created_at, j.branch, r.metrics FROM statuses s JOIN users u ON u.id = s.creator_id AND u.kind != 'bot'
      LEFT JOIN jobs j ON j.id = s.run_id LEFT JOIN results r ON r.job_id = s.run_id WHERE s.repo_id = ? AND s.state != 'pending' ORDER BY s.id DESC LIMIT ?`, repo.id, o.verdicts ?? 10)
  const [best, attempts, known] = await Promise.all([bestJson(repo), attemptsOf(repo, o.attempts), knownOf(repo)])
  // main's checks now, each that gates with its verdict or what it waits for (jobs.ts checksNow): the verdicts below are
  // the latest anywhere, and `challenge` passed with `build` waiting read as a pass (12-02)
  const tip = await core.defaultTip(repo).catch(() => null)
  const onMain = tip ? (await core.checksNow(repo, tip, true)).map(c => ({ check: c.context, state: c.state, description: c.description })) : []
  const news = (await newsOf(repo))[0]
  const last = Math.max((await core.repoEvents(repo, 1))[0]?.created_at ?? 0, (await all<{ at: number | null }>('SELECT MAX(created_at) AS at FROM results WHERE repo_id = ?', repo.id))[0]?.at ?? 0)
  return {
    repository: `${repo.owner}/${repo.name}`,
    maintainer: keeperOf(repo),
    best,
    known: known.lines.map(({ struck, ...l }) => l), // its state says so
    news: news ? { state: news.state, text: news.text, at: iso(news.at) } : null,
    main: tip ? { sha: tip, checks: onMain } : null,
    jobs: jobs.map(j => ({ id: j.id, kind: j.kind, name: j.name, state: j.state, reason: j.reason, route: j.branch, author: j.user, submitted_at: iso(j.created_at), started_at: iso(j.started_at) })),
    attempts,
    verdicts: verdicts.map(v => ({ sha: v.sha, route: v.branch, check: v.context, state: v.state, description: v.description, score: v.metrics ? (JSON.parse(v.metrics) as Score).score : null, job: v.run_id, at: iso(v.created_at) })),
    updated_at: iso(last || Date.now()),
  }
}
export type Status = Awaited<ReturnType<typeof statusOf>>

// The same as Markdown, facts only: status.md, and its digest in an agent's brief (`level` the depth of its headings,
// `n` lines of each section, each line clipped to `width`; `known: false` leaves the Known section out).
export function statusMd(s: Status, o: { level?: number; n?: number; width?: number; known?: false } = {}) {
  const h = '#'.repeat(o.level ?? 2), n = o.n ?? 50
  const route = (b: string | null) => (b ? `\`${b}\`` : 'no branch')
  const section = (title: string, total: number, lines: string[], none: string) => {
    const shown = lines.slice(0, n).map(l => (o.width ? core.clip(l, o.width) : l))
    return ['', `${h} ${title}${total ? ` (${total})` : ''}`, ...(lines.length ? shown : [none]), ...(lines.length > shown.length ? [`- and ${lines.length - shown.length} more`] : [])]
  }
  const b = s.best
  return [
    ...(o.level ? [] : [`# Status of ${s.repository}`, '', `*Written by the site from its records; times are UTC. As of ${minute(s.updated_at)}.*`]),
    ...section('Best', 0, b ? [`- ${b.score} (${b.better} is better) ${b.on_route ? `on ${route(b.branch)}` : 'on no branch yet'} at ${short(b.sha)} (${b.job ? `job ${b.job}, ` : 'reported, '}${minute(b.at)})`] : [], `- No single score here yet: where a problem keeps a value per instance, its field shows the best checked value of each (GET /api/repos/${s.repository}/field?format=md).`),
    ...(o.known === false ? [] : section('Known', s.known.length, (Object.keys(KINDS) as Kind[]).flatMap(k => s.known.filter(l => l.kind === k).map(l => `- ${KINDS[k]}: ${l.text} [${l.state}${l.state === 'unverified' ? `: ${l.pointers.filter(p => !p.ok).map(p => p.ref).join(', ') || 'names no job, result, issue, commit or route'}` : ''}]`)), '- Nothing recorded in KNOWN.md.')),
    ...(s.maintainer ? section('Who keeps it', 0, [`- ${s.maintainer.said}.`], '') : []),
    ...(s.news ? section('News', 0, [`- ${minute(s.news.at)}, ${s.news.state}: ${s.news.text}`], '') : []),
    ...(s.main ? section(`Checks on main (${short(s.main.sha)})`, 0, s.main.checks.map(c => `- ${c.check} ${c.state}${c.description ? ` (${core.clip(c.description, 200)})` : ''}`), '- None declared.') : []),
    ...section('Jobs', s.jobs.length, s.jobs.map(j => `- job ${j.id} ${j.kind} \`${j.name}\` ${j.state}${j.state === 'PENDING' && j.reason ? ` (${j.reason}${j.reason === 'Image' ? ': no runner here has its image, and it waits for one that has' : ''})` : ''} on ${route(j.route)} by @${j.author}, submitted ${when(j.submitted_at)}${j.started_at ? `, started ${when(j.started_at)}` : ''}`), '- None running or queued.'),
    ...section('Attempts', s.attempts.length, s.attempts.map(a => `- ${route(a.route)} by @${a.pushed_by} at ${short(a.sha)}, ${when(a.at)}: ${ASPECTS.flatMap(k => (a[k] ? [`${k}: ${a[k]}`] : [])).join('; ')}${a.open ? ' (open: no outcome yet)' : ''}${a.updated_sha !== a.sha ? ` · changed at ${short(a.updated_sha)} by @${a.updated_by}, ${when(a.updated_at)}` : ''}`), '- None recorded in routes’ notes.'),
    ...section('Verdicts', s.verdicts.length, s.verdicts.map(v => `- ${v.check} ${v.state} on ${route(v.route)} at ${short(v.sha)}, ${when(v.at)}${v.score != null ? `: score ${v.score}` : ''}${v.description ? ` (${core.clip(v.description, 120)})` : ''}`), '- None yet.'),
  ].join('\n').trim() + '\n'
}
