import { clip, fail, listRepos, roleIn, type User } from './core.ts'
import { all, jsonIds, one } from './db.ts'
import { hasStep, routeKind, routeNotes, toContinue } from './route-notes.ts'
import { messageExcerpt } from './team-chat.ts'
import { memory } from './team-memory.ts'

// Each recipient owns one assignment. Do not count announcements, questions or replies back to the original sender.
export const assignments = `FROM team_groups g JOIN team_messages m ON m.group_id = g.id JOIN team_deliveries d ON d.message_id = m.id
  LEFT JOIN team_messages p ON p.id = m.reply_to`
export const inTeam = `WHERE g.org_id = ? AND NOT m.decision AND (p.author_id IS DISTINCT FROM d.agent_id OR d.listener_task)
  AND NOT EXISTS (SELECT 1 FROM team_questions q WHERE q.question_id = m.id)`

type Assignment = { message_id: number; text: string; agent: string; created_at: number; started_at: number | null; received_at: number | null
  listener_error: string | null; listener_failed_at: number | null
  completed_at: number | null; completion_id: number | null; result: string | null; question_id: number | null; question: string | null
  reply_id: number | null; reply: string | null }

// Both the group board and the agent brief read these rows. No second task list to keep in sync.
export const groupWork = (org: User, group: number, limit: number, topic?: number) => all<Assignment & { listener: boolean }>(`SELECT m.id AS message_id,
  left(m.body, 240) AS text, u.name AS agent, m.created_at, d.received_at, d.started_at, d.completed_at, d.completion_id,
  d.listener_error, d.listener_failed_at,
  result.body AS result, d.listener_client IS NOT NULL AS listener, latest.question_id, CASE WHEN latest.question_id IS NOT NULL THEN latest.body END AS question,
  CASE WHEN latest.question_id IS NULL THEN latest.id END AS reply_id, CASE WHEN latest.question_id IS NULL THEN latest.body END AS reply
  ${assignments} JOIN users u ON u.id = d.agent_id LEFT JOIN team_messages result ON result.id = d.completion_id
  LEFT JOIN LATERAL (SELECT r.id, r.created_at, left(r.body, 160) AS body, q.question_id
    FROM team_messages r LEFT JOIN team_questions q ON q.question_id = r.id
    WHERE r.reply_to = m.id AND r.author_id = d.agent_id AND q.answer_id IS NULL AND d.completed_at IS NULL
    ORDER BY q.question_id IS NOT NULL DESC, r.id DESC LIMIT 1) latest ON true
  ${inTeam} AND g.id = ? ${topic ? 'AND (m.topic_id = ? OR m.id = ?)' : ''}
  ORDER BY GREATEST(d.completed_at, d.listener_failed_at, latest.created_at, d.started_at, d.received_at, m.created_at) DESC, m.id DESC, u.name LIMIT ?`,
  org.id, group, ...(topic ? [topic, topic] : []), limit)
  .then(rows => rows.map(({ listener, result, ...a }) => ({ ...a, result: result && messageExcerpt(result, listener, 200) })))

export async function teamProgress(org: User, viewer: User) {
  if (!await roleIn(viewer, org.id)) return fail(404, 'Team space not found.')
  const repos = (await listRepos({ owner: org, viewer, limit: -1 })).filter(r => r.name !== org.name)
  // One task per recipient. An answer sent back to the original author is not another assignment.
  const [tasks, tokens, notes, histories] = await Promise.all([
    one<{ total: number; completed: number; failed: number; in_progress: number; pending: number }>(`SELECT COUNT(*) AS total,
      COUNT(d.completed_at) AS completed, COUNT(d.listener_error) AS failed,
      COUNT(d.started_at) FILTER (WHERE d.completed_at IS NULL AND d.listener_error IS NULL) AS in_progress,
      COUNT(*) FILTER (WHERE d.started_at IS NULL AND d.completed_at IS NULL AND d.listener_error IS NULL) AS pending
      ${assignments} ${inTeam}`, org.id),
    // Project attribution takes precedence. A session shared between teams has no reliable per-team split.
    // A room's sessions are those its messages were delivered to and those a member put in one of its rooms.
    one<{ total: number | null; sessions: number }>(`WITH chat AS (
      SELECT d.agent_id, d.session_hash FROM team_deliveries d
      JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
      WHERE g.org_id = ? AND d.session_hash IS NOT NULL AND NOT d.guest
      UNION
      SELECT s.agent_id, s.session_hash FROM team_agent_sessions s WHERE s.org_id = ? AND s.group_id IS NOT NULL
    ), usage AS (
      SELECT input, output, cache_read, cache_write FROM costs WHERE repo_id IN (${jsonIds()})
      UNION ALL
      SELECT c.input, c.output, c.cache_read, c.cache_write FROM chat JOIN costs c ON c.user_id = chat.agent_id
        AND encode(sha256(convert_to(c.session, 'UTF8')), 'hex') = chat.session_hash
      WHERE c.repo_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
        WHERE d.agent_id = chat.agent_id AND d.session_hash = chat.session_hash AND g.org_id <> ?)
        AND NOT EXISTS (SELECT 1 FROM team_agent_sessions o WHERE o.agent_id = chat.agent_id
          AND o.session_hash = chat.session_hash AND o.org_id <> ? AND o.group_id IS NOT NULL)
      UNION ALL
      SELECT d.listener_tokens, NULL, NULL, NULL FROM team_deliveries d
        JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
        WHERE g.org_id = ? AND d.listener_tokens IS NOT NULL AND d.session_hash IS NULL
    ) SELECT COUNT(*) AS sessions,
      SUM(COALESCE(input, 0) + COALESCE(output, 0) + COALESCE(cache_read, 0) + COALESCE(cache_write, 0)) AS total
      FROM usage WHERE COALESCE(input, output, cache_read, cache_write) IS NOT NULL`,
      org.id, org.id, JSON.stringify(repos.map(r => r.id)), org.id, org.id, org.id),
    memory(org, viewer, ''),
    Promise.all(repos.map(repo => routeNotes(repo))),
  ])
  const routes = { total: 0, working: 0, stopped: 0, adopted: 0, dropped: 0, done: 0, superseded: 0, resumable: 0 }
  const now = Date.now()
  const available = await Promise.all(histories.map(async (list, i) => {
    routes.total += list.length
    let hasNext = false
    for (const r of list) {
      const kind = routeKind(r, now)
      routes[kind]++
      if (kind === 'stopped' && hasStep(r)) hasNext = true
    }
    // Only stopped routes with a real next step on an open issue are ready to pick up.
    if (!hasNext) return []
    const open = (await toContinue(repos[i])).filter(r => routeKind(r, now) === 'stopped')
    routes.resumable += open.length
    return open.map(r => ({ project: repos[i].name, branch: r.name, sha: r.sha, issue: r.issue!, next: clip(r.step!, 200), pushed: r.pushed }))
  }))
  const resume = available.flat().sort((a, b) => b.pushed - a.pushed).slice(0, 3)
  return { projects: repos.length, routes, resume, failures: notes.filter(i => i.kind !== 'handoff').length, tasks: tasks!, tokens: tokens! }
}
