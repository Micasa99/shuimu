// A team starts from a public problem's approved revision. The copy gets its own branches, claims and checks.
// Submitting shares the measurement with the original maintainers. Nothing is pushed to the public problem.
import * as core from './core.ts'
import { fail, type Repo, type User } from './core.ts'
import { all, jsonNumber } from './db.ts'
import { seg, sendJson, type Ctx, type Router } from './http.ts'
import { at } from './render.ts'

async function member(c: Ctx) {
  const org = await core.orgByName(c.p.space)
  if (!org || !c.user || !(await core.roleIn(c.user, org.id))) return fail(404, 'Team entry not found.')
  return { org, u: c.user }
}

type Entry = { starter: number | null; repo_id: number; source_id: number; rules_sha: string; result_id: number | null; submitted_at: number | null; person: string | null }
type Score = { id: number; sha: string; branch: string; job_id: number; context: string; score: number; is_head: boolean }
// Both the entry and its commit evidence use the most recent run under rules neither project revoked.
export const supersededCheck = `EXISTS (SELECT 1 FROM revoked v WHERE v.repo_id IN (j.repo_id, ?) AND v.sha = j.code_sha)
  OR EXISTS (SELECT 1 FROM jobs n WHERE n.repo_id = j.repo_id AND n.kind = 'check' AND n.sha = j.sha AND n.name = j.name AND n.code_sha = j.code_sha AND n.id > j.id)`
// Every reader and the submission form use the same checks. A superseded score stays in the receipt only.
export async function scorecard(copy: Repo, row: Pick<Entry, 'source_id' | 'rules_sha' | 'result_id'>, sourceCurrent: boolean, select?: number | 'summary') {
  const cfg = await core.configAt(copy, copy.head_sha ? row.rules_sha : null)
  const metric = cfg.benchmark?.metric ?? cfg.taxonomy.metric ?? { name: 'score', better: 'higher' }
  const active = sourceCurrent && (await core.approvedVersion(copy)) === row.rules_sha
  const only = typeof select === 'number' ? select : active ? null : row.result_id
  const measured = active || row.result_id ? await all<Omit<Score, 'is_head'> & { superseded: boolean }>(`SELECT r.id, r.sha, r.branch, r.job_id, r.context, ${jsonNumber('r.metrics', 'score')} AS score,
    ${supersededCheck} AS superseded
    FROM results r JOIN jobs j ON j.id = r.job_id AND j.repo_id = r.repo_id AND j.sha = r.sha AND j.name = r.context AND j.code_sha = r.config_sha
    WHERE r.repo_id = ? AND r.config_sha = ? AND r.sha <> r.config_sha AND r.on_route = 1 AND j.kind = 'check' AND j.verdict = 'success'
    ${only == null ? '' : 'AND r.id = ?'}`,
    row.source_id, copy.id, row.rules_sha, ...(only == null ? [] : [only])) : []
  // Compare a branch with its actual tip, even when the latest check failed or has not finished.
  const refs = measured.length && typeof select !== 'number' ? await core.routeRefs(copy) : []
  const heads = new Map(refs.map(r => [r.name, r.sha]))
  const order = metric.better === 'lower' ? 1 : -1
  const ranked = measured.map(s => ({ ...s, is_head: heads.get(s.branch) === s.sha }))
    .sort((a, b) => order * (a.score - b.score) || Number(b.is_head) - Number(a.is_head) || a.id - b.id)
  const submitted = ranked.find(s => s.id === row.result_id)
  const scores: Score[] = [], leaders = new Map<string, Score>()
  for (const s of ranked) {
    if (!active) break
    const lead = (!scores.length || s.score === scores[0].score) && !leaders.has(s.branch) && (select !== 'summary' || leaders.size < 3)
    if (select === 'summary' && !lead && s !== submitted) continue
    if (s.superseded || !cfg.checks.some(ch => ch.name === s.context && ch.run === 'program' && ch.metrics)) continue
    // A numeric score can still fail another gate. Reuse the project's rules, including carried verdicts.
    if ((typeof select === 'number' || cfg.checks.some(ch => ch.gate && ch.name !== s.context))
      && (await core.checksIn(copy, s.sha, s.branch === copy.head)).some(ch => ch.state !== 'success')) continue
    scores.push(s)
    if (lead) leaders.set(s.branch, s)
  }
  return { active, metric, scores, leaders: [...leaders.values()], submitted, stale: !!submitted && !scores.includes(submitted) }
}

async function entries(org: User, viewer: User, scope?: { copy: number; result: number } | 'summary') {
  const pick = typeof scope === 'object' ? scope : null
  const rows = await all<Entry>(`SELECT e.*, p.name AS person, (SELECT MIN(i.number) FROM issues i WHERE i.repo_id = e.repo_id AND i.head IS NULL) AS starter
    FROM team_entries e LEFT JOIN users p ON p.id = e.submitted_by
    WHERE e.org_id = ? ${pick ? 'AND e.repo_id = ?' : ''} ORDER BY e.repo_id DESC ${scope === 'summary' ? 'LIMIT 3' : ''}`, org.id, ...(pick ? [pick.copy] : []))
  const repos = await core.reposByIds(rows.flatMap(r => [r.repo_id, r.source_id]), { viewer })
  return Promise.all(rows.map(async row => {
    const copy = repos.get(row.repo_id) ?? fail(404, 'Team entry not found.'), source = repos.get(row.source_id)
    const current = !!source && !source.private && (await core.approvedVersion(source)) === row.rules_sha
    const card = await scorecard(copy, row, current && !!row.starter, scope === 'summary' ? scope : pick?.result)
    return { ...row, copy, source, ...card, incomplete: current && !row.starter }
  }))
}

async function entriesApi(c: Ctx) {
  const { org, u } = await member(c)
  sendJson(c, { space: org.name, entries: await entryData(c, org, u) })
}

export async function entryData(c: Ctx, org: User, u: User, summary = false) {
  const list = await entries(org, u, summary ? 'summary' : undefined)
  return list.map(e => {
    const url = c.origin + at(e.copy)
    const withLinks = ({ id, sha, score, context, branch, job_id, is_head }: Score) => ({
      id, sha, score, context, branch, job_id, is_head,
      commit_url: `${url}/commit/${sha}`, branch_url: `${url}/tree/${seg(branch)}`, job_url: `${url}/jobs/${job_id}`,
    })
    const [best, ...tied_best] = e.leaders.map(withLinks)
    return {
      project: `${org.name}/${e.copy.name}`, source: e.source ? `${e.source.owner}/${e.source.name}` : null,
      html_url: url, active: e.active, metric: e.metric,
      rules_sha: e.rules_sha, rules_url: `${url}/commit/${e.rules_sha}`,
      starter_issue: e.starter, issue_url: e.starter ? `${url}/issues/${e.starter}` : null,
      best: best ?? null, tied_best, ...(summary ? {} : { candidates: e.scores.map(withLinks) }),
      submitted: e.submitted ? { ...withLinks(e.submitted), by: e.person, at: e.submitted_at, stale: e.stale } : null,
    }
  })
}

export function teamEntryRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/entries', entriesApi)
}
