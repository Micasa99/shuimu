// 智能体在一个空间里开工前读的两样东西：现在的情形（/context）和团队积累的知识（/knowledge）。
// 取自 Shoal 的 src/team-room.ts；那边的群聊页面没有带来，本站的在 src/space-page.ts。
import { canRead, fail, listRepos, repoByName, type User } from './core.ts'
import { all } from './db.ts'
import { sendJson, type Router } from './http.ts'
import { queue } from './team-asks.ts'
import { chatMember, groupsOf, messageExcerpt, teamAgents, teamFeed } from './team-chat.ts'
import { teamStopped } from './team-control.ts'
import { entryData } from './team-entry.ts'
import { hasProjectKnowledgeFolders, teamFiles } from './team-files.ts'
import { knowledge } from './team-knowledge.ts'
import { listenerAgents } from './team-listener.ts'
import { memory } from './team-memory.ts'
import { groupWork, teamProgress } from './team-progress.ts'
import { topicRevisions } from './team-revisions.ts'
import { topicsOf } from './team-topics.ts'

export function threadParam(params: URLSearchParams) {
  if (!params.has('thread')) return
  const id = Number(params.get('thread'))
  return Number.isSafeInteger(id) && id > 0 ? id : fail(422, 'Expected a message ID.')
}
const knowledgeFilter = (params: URLSearchParams) => {
  const offset = Number(params.get('offset')), message = Number(params.get('message'))
  if (!Number.isSafeInteger(offset) || offset < 0 || params.has('message') && (!Number.isSafeInteger(message) || message <= 0)) fail(422, 'Invalid offset or message.')
  return { q: params.get('q') ?? '', repo: params.get('repo') ?? '', sha: params.get('sha') ?? '', offset, message }
}
type Source = { id: number; by: string; model: string | null; text: string; kind: 'decision' | 'question' | 'result' | 'file' | 'failure'
  failures: { agent: string; reason: string }[] | null }

type Decision = { id: number; body: string; author: string; group_id: number; group_name: string; created_at: number }
// 群里标为「决定」的话，这个群最新的一条排在最前
export const teamDecisions = (org: User, group?: number, limit = 20) => all<Decision>(`SELECT * FROM (
    SELECT m.id, m.body, u.name AS author, m.group_id, g.name AS group_name, m.created_at
    FROM team_messages m JOIN team_groups g ON g.id = m.group_id JOIN users u ON u.id = m.author_id WHERE g.org_id = ? AND m.decision
    ORDER BY (m.id = (SELECT MAX(id) FROM team_messages WHERE group_id = ? AND decision)) DESC, m.id DESC LIMIT ?
  ) recent ORDER BY id DESC`, org.id, group ?? null, limit)

// Keep durable sources visible even after ordinary chat scrolls out of the feed.
async function groupBrief(org: User, group: number) {
  const rows = await all<Source & { listener: boolean }>(`WITH sources AS (
    SELECT m.id, m.author_id, f.failures, d.listener_client IS NOT NULL AS listener, CASE WHEN d.completion_id = m.id THEN d.listener_model END AS model,
      max(d.completion_id) OVER (PARTITION BY COALESCE(m.topic_id, m.id), m.author_id) AS latest_result, CASE
      WHEN m.decision THEN 'decision'
      WHEN q.question_id IS NOT NULL AND q.answer_id IS NULL THEN 'question'
      WHEN d.completion_id = m.id THEN 'result'
      WHEN f.failures IS NOT NULL THEN 'failure'
      WHEN q.question_id IS NULL AND m.body ~ ? THEN 'file'
    END AS kind
    FROM team_messages m JOIN team_groups g ON g.id = m.group_id
    LEFT JOIN team_questions q ON q.question_id = m.id
    LEFT JOIN team_deliveries d ON d.message_id = m.reply_to AND d.agent_id = m.author_id
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object('agent', u.name, 'reason', x.listener_error) ORDER BY u.name) AS failures
      FROM team_deliveries x JOIN users u ON u.id = x.agent_id WHERE x.message_id = m.id AND x.listener_error IS NOT NULL
    ) f ON true
    WHERE g.org_id = ? AND m.group_id = ?
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY kind ORDER BY id DESC) AS position FROM sources
    WHERE kind IS NOT NULL AND (kind <> 'result' OR id = latest_result)
  )
  SELECT r.id, r.kind, r.failures, r.model, u.name AS by, m.body AS text, r.listener
  FROM ranked r JOIN users u ON u.id = r.author_id JOIN team_messages m ON m.id = r.id
  WHERE r.position <= CASE r.kind WHEN 'decision' THEN 1 WHEN 'result' THEN 8 ELSE 2 END
  ORDER BY (r.kind = 'result'), r.id DESC LIMIT 8`,
  `(^|[[:space:]])/${org.name}/[a-zA-Z0-9_.-]+/(tree|blob)/[a-f0-9]{40}`, org.id, group)
  return rows.sort((a, b) => b.id - a.id).map(({ listener, text, ...s }) => ({
    ...s, text: messageExcerpt(text, listener && s.kind === 'result', 600),
  }))
}

export function teamContextRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/knowledge', async c => {
    const { org, actor } = await chatMember(c), params = c.url.searchParams
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, await knowledge(org, actor, c.origin, { ...knowledgeFilter(params), group: params.has('group') ? Number(params.get('group')) : undefined }))
  })
  // A non-consuming snapshot for clients. Use the same sources as the room, including who may see each project.
  r.on('GET', '/api/spaces/:space/context', async c => {
    const { org, actor } = await chatMember(c), params = c.url.searchParams
    const groups = await groupsOf(org, actor)
    const group = params.has('group') ? groups.find(g => g.id === Number(params.get('group'))) ?? fail(404, 'Team conversation not found.') : null
    if (params.has('thread') && !group) fail(422, 'Specify the group for a thread.')
    const repo = group?.project ? await repoByName(org.name, group.project) : null
    const project = repo && await canRead(actor, repo) ? repo : null
    const projectFirst = actor.kind === 'agent' && project && !params.has('q') && params.get('history') !== '1' && await hasProjectKnowledgeFolders(project)
    const [feed, agents, notes, questions, attempts, entries, projects, progress, assignments, brief, listeners] = await Promise.all([
      group ? teamFeed(org, actor, group.id, undefined, threadParam(params)) : null, teamAgents(org), teamDecisions(org, group?.id, 5), queue(org),
      projectFirst ? [] : memory(org, actor, params.get('q') ?? ''), entryData(c, org, actor, true), listRepos({ owner: org, viewer: actor, limit: -1 }), teamProgress(org, actor),
      group ? groupWork(org, group.id, 12) : [],
      group && !params.has('thread') ? groupBrief(org, group.id) : [], listenerAgents(org, group?.project),
    ])
    const roster = new Map(listeners.map(a => [a.name, a]))
    const recent = feed?.thread ? 50 : 12
    sendJson(c, {
      space: org.name, team_files: await teamFiles(org.id, org.name, actor), group, groups, agents: agents.map(({ name, bio, owner }) => ({ name, bio, owner, ...roster.get(name) })), assignments, brief,
      ...(project ? { project_knowledge: `/api/spaces/${org.name}/team-files/knowledge?repo=${project.name}` } : {}),
      thread: feed?.thread ?? null, messages: feed?.messages.slice(-recent) ?? [], more: !!feed && (feed.more || feed.messages.length > recent),
      topic: feed?.thread ? (await topicsOf(org, group?.id, feed.thread))[0] ?? null : null,
      revisions: feed?.thread ? await topicRevisions(org, actor, feed.thread, c.origin) : [],
      stopped: await teamStopped(org.id), decisions: notes, questions: questions.open.slice(0, 10), memory: attempts.slice(0, 6), entries, progress,
      projects: projects.filter(p => p.name !== org.name).map(p => ({ name: p.name, branch: p.head, sha: p.head_sha })),
    })
  })
}
