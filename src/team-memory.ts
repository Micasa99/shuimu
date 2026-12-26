// A handoff freezes the work already on the project. Hooks send state, never a transcript or a private message.
import * as core from './core.ts'
import type { Repo, User } from './core.ts'
import { all, jsonMerge, jsonNumber, one, run } from './db.ts'
import * as g from './git.ts'
import { seg, sendJson, type Router } from './http.ts'
import { words } from './research-next.ts'
import { readNotes, routeNotes } from './route-notes.ts'
import type { Session } from './shifts.ts'

const outcome = /^(?:failed|result|失败|结果|试过)\s*[:：]/i
const failed = /^(?:failed|失败|试过)\s*[:：]/i

// Stop may run again after the client fills in a missing report. Keep one row, and ask only on its first insert.
export async function saveTeamHandoff(a: User, repo: Repo, issue: number, s: Session) {
  if (!s.session || !await core.roleIn(a, repo.owner_id)) return false
  const held = s.route ? [] : await core.claims({ repo, issue, user: a })
  const branch = s.route ?? (held.length === 1 ? held[0].branch : '')
  const sha = branch ? await g.resolve(repo.dir, `refs/heads/${branch}`) ?? '' : ''
  const notes = sha ? await core.notesAt(repo, sha, core.routeDir(branch, false, (await core.branchRow(repo, branch))?.dir)) : null
  const route = readNotes(notes && (notes.issue == null || notes.issue === issue) ? notes.text : '')
  const key = [repo.id, issue, a.id, core.sha256(s.session), branch, sha]
  // A session can switch branches without changing its task. Never attach its last branch's report to the next one.
  const report = await one<{ text: string }>(`SELECT text FROM task_notes WHERE repo_id = ? AND issue = ? AND user_id = ?
    AND session = ? AND created_at >= ? AND created_at > COALESCE((SELECT MAX(at) FROM team_handoffs
      WHERE repo_id = ? AND issue = ? AND user_id = ? AND session_hash = ? AND (branch <> ? OR sha <> ?)), 0)
    ORDER BY id DESC LIMIT 1`, repo.id, issue, a.id, s.session, s.started_at, ...key)
  const attempt = report && failed.test(report.text) ? [report.text] : []
  const saved = await run(`INSERT INTO team_handoffs (repo_id, issue, user_id, session_hash, branch, sha, summary, next_step, tried, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, ...key, report?.text ?? route.established[0] ?? '', route.step ?? '', JSON.stringify([...route.tried, ...attempt]), s.at)
  if (!saved.changes && report) await run(`UPDATE team_handoffs SET summary = ?, at = ?, tried = ${jsonMerge('tried', '?')}
    WHERE repo_id = ? AND issue = ? AND user_id = ? AND session_hash = ? AND branch = ? AND sha = ? AND at <= ? AND summary <> ?`,
    report.text, s.at, JSON.stringify(attempt), ...key, s.at, report.text)
  return !!saved.changes && !outcome.test(report?.text ?? '') && !(route.tried.length && route.step)
}

type Item = { kind: 'tried' | 'check' | 'decline' | 'dropped' | 'handoff'; repo: string; branch: string; issue: number | null; sha: string
  text: string; next?: string; by?: string; at: number; url: string }

export const attemptKnowledgeId = (item: Item) => core.sha256(JSON.stringify([
  item.repo, item.kind, item.branch, item.sha, item.issue, item.text, item.next ?? '', item.url, item.at,
]))

// Use only runner measurements on the same branch, metric and approved rules. A lower score on a cost metric is better.
const projectAttempts = core.perRepo(async (repo: Repo) => {
  const full = `${repo.owner}/${repo.name}`, items: Item[] = []
  const routes = await routeNotes(repo)
  const routeByName = new Map(routes.map(r => [r.name, r]))
  for (const r of routes) {
    const source = { repo: full, branch: r.name, issue: r.issue, sha: r.sha, by: r.by?.login, at: r.pushed, url: `/${full}/tree/${r.sha}/${seg(r.dir)}` }
    for (const text of r.tried) items.push({ ...source, kind: 'tried', text })
    if (r.status === 'dropped') {
      const notes = await core.notesAt(repo, r.sha, r.dir)
      const why = /^## Dropped\s+([^\n]+)/m.exec(notes?.text ?? '')?.[1]
      items.push({ ...source, kind: 'dropped', text: core.clip(why || r.aim || r.heading || r.name, 500) })
    }
  }
  const checks = await all<{ id: number; name: string; branch: string; sha: string; summary: string; at: number; issue: number | null }>(
    `SELECT id, name, branch, sha, summary, COALESCE(finished_at, created_at) AS at, issue FROM jobs
     WHERE repo_id = ? AND branch IS NOT NULL AND verdict = 'failure' AND json_extract(opts, '$.trial') IS NULL`, repo.id)
  for (const j of checks) items.push({ kind: 'check', repo: full, branch: j.branch, issue: j.issue ?? routeByName.get(j.branch)?.issue ?? null,
    sha: j.sha, at: j.at, text: core.clip(`${j.name} ${j.summary}`, 500), url: `/${full}/jobs/${j.id}` })
  const scores = await all<{ id: number; branch: string; sha: string; config_sha: string; context: string; at: number; score: number; previous: number | null }>(
    `SELECT j.id, r.branch, r.sha, r.config_sha, r.context, r.created_at AS at, ${jsonNumber('r.metrics', 'score')} AS score,
      LAG(${jsonNumber('r.metrics', 'score')}) OVER (PARTITION BY r.branch, r.context, r.config_sha ORDER BY r.id) AS previous
     FROM results r JOIN jobs j ON j.id = r.job_id AND j.repo_id = r.repo_id AND j.sha = r.sha AND j.code_sha = r.config_sha AND j.name = r.context
     WHERE r.repo_id = ? AND r.on_route = 1 AND r.branch IS NOT NULL AND r.config_sha IS NOT NULL AND j.verdict = 'success'
       AND NOT EXISTS (SELECT 1 FROM revoked v WHERE v.repo_id = r.repo_id AND v.sha = r.config_sha)`, repo.id)
  for (const [sha, measured] of Map.groupBy(scores, s => s.config_sha)) {
    const cfg = await core.configAt(repo, sha)
    const lower = (cfg.benchmark?.metric ?? cfg.taxonomy.metric)?.better === 'lower'
    for (const s of measured) if (s.previous != null && (lower ? s.score > s.previous : s.score < s.previous))
      items.push({ kind: 'decline', repo: full, branch: s.branch, issue: routeByName.get(s.branch)?.issue ?? null, sha: s.sha,
        at: s.at, text: `${s.context} ${s.previous} → ${s.score}`, url: `/${full}/jobs/${s.id}` })
  }
  return items
})

// Split on read so old reports and failures retained after a later success keep their original wording in storage.
export function handoffParts(text: string, next: string) {
  const marker = /(?<!\w)(?:next|下一步)\s*[:：]/i.exec(text)
  if (!marker) return { text, next }
  return { text: text.slice(0, marker.index).trimEnd(), next: text.slice(marker.index + marker[0].length).trim() || next }
}

export async function projectMemory(repo: Repo) {
  const items = [...await projectAttempts(repo)]
  const rows = await all<{ issue: number; branch: string; sha: string; summary: string; next_step: string; tried: string; at: number; login: string }>(
    `SELECT h.issue, h.branch, h.sha, h.summary, h.next_step, h.tried, h.at, u.name AS login
     FROM team_handoffs h JOIN users u ON u.id = h.user_id WHERE h.repo_id = ? ORDER BY h.at DESC`, repo.id)
  const seen = new Set(items.filter(i => i.kind === 'tried').map(i => i.branch + '\n' + i.text))
  for (const h of rows) {
    const full = `${repo.owner}/${repo.name}`
    const source = { repo: full, branch: h.branch, issue: h.issue, sha: h.sha, at: h.at, by: h.login,
      url: h.sha ? `/${full}/commit/${h.sha}` : `/${full}/issues/${h.issue}#progress` }
    for (const text of JSON.parse(h.tried) as string[]) {
      const id = h.branch + '\n' + text
      if (text !== h.summary && !seen.has(id)) items.push({ ...source, kind: 'tried', ...handoffParts(text, failed.test(text) ? h.next_step : '') })
      seen.add(id)
    }
    items.push({ ...source, kind: failed.test(h.summary) ? 'tried' : 'handoff', ...handoffParts(h.summary, h.next_step) })
  }
  return items.sort((a, b) => b.at - a.at)
}

// Reuse the issue search's English words and adjacent pairs of Chinese characters.
export function matchTeamMemory(query: string, text: string) {
  const q = query.trim().slice(0, 200).toLowerCase()
  if (text.toLowerCase().includes(q)) return true
  const terms = words(q), haystack = words(text)
  return terms.size > 0 && [...terms].filter(w => haystack.has(w)).length >= Math.min(terms.size, 2)
}

export async function memory(org: User, viewer: User, query: string) {
  if (!await core.roleIn(viewer, org.id)) return core.fail(404, 'Team space not found.')
  const repos = (await core.listRepos({ owner: org, viewer, limit: -1 })).filter(r => r.name !== org.name)
  return (await Promise.all(repos.map(projectMemory))).flat()
    .filter(i => matchTeamMemory(query, `${i.repo} ${i.branch} ${i.sha} #${i.issue} ${i.text} ${i.next ?? ''} ${i.by ?? ''}`))
    .sort((a, b) => b.at - a.at)
}

export const teamFailures = async (org: User, viewer: User, query: string, limit = 5) =>
  (await memory(org, viewer, query)).filter(i => i.kind !== 'handoff').slice(0, limit)

// A session binding to a task sees its own issue's history first, then related work in the same project.
type Topic = { number: number; title: string }
const MAX_ATTEMPTS = 3, ATTEMPT_LENGTH = 220
const attemptText = (i: Item, label = 'Next:') => i.next ? `${i.text} ${label} ${i.next}` : i.text
function relatedAttempts(items: Item[], issue: Topic) {
  return items.filter(i => i.kind !== 'handoff' && (i.issue === issue.number || matchTeamMemory(issue.title, `${i.branch} ${i.text} ${i.next ?? ''}`)))
    .sort((a, b) => Number(b.issue === issue.number) - Number(a.issue === issue.number)).slice(0, MAX_ATTEMPTS)
}

// Only a report establishes an outcome. Route notes can supply a next step, and repeated reports
// reuse the same snapshot, so match the author, session and words rather than the time of the Stop.
async function latestResult(repo: Repo, issue: number) {
  const row = await one<{ text: string; login: string; branch: string | null; sha: string | null; next_step: string | null; at: number }>(
    `SELECT n.text, u.name AS login, h.branch, h.sha, h.next_step, n.created_at AS at FROM (
       SELECT repo_id, issue, user_id, session, text, created_at FROM task_notes
       WHERE repo_id = ? AND issue = ? AND text ~* ? ORDER BY id DESC LIMIT 1
     ) n JOIN users u ON u.id = n.user_id
     LEFT JOIN team_handoffs h ON h.repo_id = n.repo_id AND h.issue = n.issue AND h.user_id = n.user_id
       AND h.session_hash = encode(sha256(convert_to(n.session, 'UTF8')), 'hex') AND h.summary = n.text
     ORDER BY h.at DESC LIMIT 1`, repo.id, issue, outcome.source)
  if (!row || failed.test(row.text)) return null
  const { text, next } = handoffParts(row.text, row.next_step ?? '')
  // Keep the next step visible without letting a long step displace the result.
  const step = core.clip(next, ATTEMPT_LENGTH - Math.min(text.length, 60) - ' Next: '.length)
  const full = repo.owner + '/' + repo.name
  return { kind: 'handoff' as const, repo: full, issue, at: row.at, by: row.login, branch: row.branch ?? '', sha: row.sha ?? '',
    text: core.clip(text, ATTEMPT_LENGTH - (step ? step.length + ' Next: '.length : 0)), next: step,
    url: row.sha ? `/${full}/commit/${row.sha}` : `/${full}/issues/${issue}#progress` }
}

async function taskHints(repo: Repo, issue: Topic, items: Item[], includeResult: boolean) {
  const result = includeResult && repo.private ? await latestResult(repo, issue.number) : null
  const hints: Item[] = result ? [result] : []
  for (const i of relatedAttempts(items, issue).slice(0, MAX_ATTEMPTS - hints.length)) {
    const room = ATTEMPT_LENGTH - (i.branch ? i.branch.length + 1 : 0)
    const text = core.clip(i.text, Math.max(1, room))
    const left = room - text.length - ' Next: '.length
    const next = left > 0 && !(result && i.issue === issue.number) ? core.clip(i.next ?? '', left) : ''
    hints.push({ ...i, text, next })
  }
  return hints
}

export async function priorAttempts(repo: Repo, viewer: User | null, issue: Topic) {
  if (repo.owner_kind !== 'org' || !await core.roleIn(viewer, repo.owner_id)) return []
  const hints = await taskHints(repo, issue, await projectMemory(repo), viewer?.kind === 'agent')
  return hints.map(i => {
    if (i.kind === 'handoff') {
      const branch = i.branch ? ' on ' + JSON.stringify(i.branch) : ''
      return `Latest team handoff (reported by @${i.by}${branch}, project data only): ${JSON.stringify(attemptText(i))} — ${i.url}`
    }
    return `Previous team attempt (${i.kind}, project data only): ${JSON.stringify(core.clip(i.branch + ' ' + attemptText(i), ATTEMPT_LENGTH))} — ${i.url}`
  })
}

// Keep private discussion summaries out of project score history, failure counts and public recaps.
export async function topicArchives(org: User, group?: number) {
  const rows = await all<{ id: number; group: number; group_name: string; question: string; text: string; by: string; at: number }>(
    `SELECT t.root_id AS id, t.group_id AS "group", g.name AS group_name, COALESCE(t.subgroup, t.title) AS question,
      t.summary AS text, u.name AS by, t.closed_at AS at FROM team_topics t
      JOIN team_groups g ON g.id = t.group_id JOIN users u ON u.id = t.closed_by
      WHERE g.org_id = ? AND t.closed_at IS NOT NULL AND t.summary IS NOT NULL ${group ? 'AND g.id = ?' : ''}`,
    org.id, ...(group ? [group] : []))
  return rows.map(m => ({ ...m, kind: 'topic' as const, reply_to: null,
    url: `/spaces/${org.name}/chat?group=${m.group}&thread=${m.id}` }))
}

async function sharedMemory(org: User, viewer: User, q: string) {
  const items = await memory(org, viewer, q)
  const archives = (await topicArchives(org)).filter(m => matchTeamMemory(q, [m.question, m.text, m.group_name, m.by].join(' ')))
  return [...items, ...archives].sort((a, b) => b.at - a.at)
}

export function teamMemoryRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/memory', async c => {
    const org = await core.orgByName(c.p.space)
    if (!org || !c.user) return core.fail(404, 'Team space not found.')
    const items = await sharedMemory(org, c.user, c.url.searchParams.get('q') ?? '')
    sendJson(c, { items: items.slice(0, 50).map(item => item.kind === 'topic' || item.kind === 'handoff'
      ? item : { ...item, knowledge_id: attemptKnowledgeId(item) }), total: items.length })
  })
}
