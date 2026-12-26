// A read-time index of shared evidence. Branch names are labels, never join keys.
import { clip, fail, listRepos, roleIn, routeRefs, type Repo, type User } from './core.ts'
import { all, jsonIds, one } from './db.ts'
import { roomVisible } from './team-chat.ts'
import { git, isAncestor } from './git.ts'
import { evidenceFor } from './team-evidence.ts'
import { routeNotes, type Route } from './route-notes.ts'
import { matchTeamMemory, projectMemory, topicArchives } from './team-memory.ts'

type Source = { id: number; group: number; group_name: string; repo_id: number | null; by: string; text: string; kind: string; at: number; reply_to: number | null
  topic_id: number | null; guest: boolean }
type Note = Awaited<ReturnType<typeof projectMemory>>[number]
type Version = { project: Repo; repo: string; sha: string; branch: string | null; issue: number | null; at: number
  notes: Note[]; paths: string[]; messages: (Source & { url: string; via: string })[]; findings?: Route['established']; checked?: boolean; passed?: boolean }

// A branch may have moved on. Never follow its new tip unless the default branch contains this exact delivery.
export async function resumeVersion(v: Version) {
  const { head: main, head_sha: main_sha } = v.project
  const integrated = !!main_sha && (main_sha === v.sha || await isAncestor(v.project.dir, v.sha, main_sha))
  return { main, main_sha, integrated }
}

// A delivery may name both intermediate commits and the final tip. Do not choose between parallel lines.
async function tip(versions: Version[]) {
  if (versions.length === 1) return versions[0]
  const tips = await git(versions[0].project.dir, ['merge-base', '--independent', ...versions.map(v => v.sha)])
  return versions.find(v => v.sha === tips.trim()) ?? null
}

// Overlapping assignments and multiple snapshots in the same assignment window are ambiguous.
// Stop can follow --done. Allow a late handoff only for a session with a single assignment so far.
async function bindings(org: User) {
  return all<{ id: number; completion_id: number | null; repo: string; sha: string }>(`WITH candidates AS (
    SELECT d.message_id AS id, d.completion_id, r.name AS repo, h.sha,
      COUNT(*) OVER (PARTITION BY d.message_id, d.agent_id) AS versions,
      COUNT(*) OVER (PARTITION BY h.repo_id, h.issue, h.user_id, h.session_hash, h.branch, h.sha) AS tasks
    FROM team_handoffs h JOIN repos r ON r.id = h.repo_id
    JOIN team_deliveries d ON d.agent_id = h.user_id AND d.session_hash = h.session_hash
    JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
    WHERE g.org_id = ? AND r.owner_id = g.org_id AND NOT d.guest AND h.sha <> '' AND h.session_hash <> ''
      AND (g.repo_id IS NULL OR g.repo_id = r.id)
      AND h.at >= d.started_at AND (d.completed_at IS NULL OR h.at <= d.completed_at OR NOT EXISTS (
        SELECT 1 FROM team_deliveries other WHERE other.agent_id = d.agent_id AND other.session_hash = d.session_hash
          AND other.message_id <> d.message_id AND other.started_at <= h.at)))
    SELECT id, completion_id, repo, sha FROM candidates WHERE versions = 1 AND tasks = 1`, org.id)
}

// A /plan/work route starts with an automatic claim. Use the push log as of the reply, never today's tip.
async function chatPushes(org: User, projects: Map<string, Repo>, rows: Source[], budget?: AbortSignal) {
  type Push = { message: number; repo: string; branch: string; base: string; sha: string }
  const found = new Map<number, Push>()
  // A comparison link to another repository is not evidence for this room. Resolve links before preferring them to a push.
  const tasks = rows.filter(m => m.kind === 'result' && !m.guest && m.reply_to && (m.repo_id || !/\b[a-f\d]{40}\b/i.test(m.text))).map(m => m.reply_to)
  if (!tasks.length || !projects.size) return found
  const pushes = await all<Push>(`SELECT d.completion_id AS message, min(r.name) AS repo, min(t.body) AS branch,
      (array_agg(json_extract(e.data, '$.after') ORDER BY e.id))[1] AS base,
      (array_agg(json_extract(e.data, '$.after') ORDER BY e.id DESC))[1] AS sha
    FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
    JOIN users u ON u.id = d.agent_id JOIN issues i ON i.author_id = d.agent_id AND i.head IS NULL
      AND i.created_at BETWEEN d.started_at AND d.completed_at
      AND i.body = ? || m.group_id || '&thread=' || COALESCE(m.topic_id, m.id) || '#msg-' || m.id || ')'
    JOIN repos r ON r.id = i.repo_id AND r.owner_id = g.org_id AND r.private = 1 AND (g.repo_id IS NULL OR g.repo_id = r.id)
    JOIN timeline t ON t.issue_id = i.id AND t.actor_id = d.agent_id AND t.kind = 'branch' AND t.body = 'chat-' || m.id || '-' || u.name
    JOIN open_events e ON e.repo_id = r.id AND e.created_at BETWEEN d.started_at AND d.completed_at
      AND e.kind IN ('branch_created', 'pushed', 'branch_deleted') AND json_extract(e.data, '$.branch') = t.body
    WHERE g.org_id = ? AND d.message_id IN (${jsonIds()}) AND NOT d.guest AND d.listener_task AND d.listener_client IS NOT NULL
      AND d.completion_id IS NOT NULL GROUP BY d.completion_id
    HAVING count(DISTINCT r.id) = 1 AND count(*) FILTER (WHERE e.kind = 'branch_created') = 1
      AND count(*) FILTER (WHERE e.kind = 'pushed') >= 2
      AND bool_and(e.actor_id IS NOT DISTINCT FROM d.agent_id AND e.kind <> 'branch_deleted'
        AND json_extract(e.data, '$.forced') IS DISTINCT FROM 'true')`, '[Source](/spaces/' + org.name + '/chat?group=', org.id, JSON.stringify(tasks))
  await Promise.all(pushes.map(async p => {
    budget?.throwIfAborted()
    const repo = projects.get(p.repo)
    if (!repo || !/^[a-f\d]{40}$/.test(p.sha) || !/^[a-f\d]{40}$/.test(p.base)) return
    const changed = await git(repo.dir, ['diff', '--name-only', '--no-renames', p.base, p.sha, '--',
      ':(exclude,literal)routes/' + p.branch + '/README.md'], { most: 1, ok: [128] })
    if (changed) found.set(p.message, p)
  }))
  return found
}

export async function knowledgeIndex(org: User, viewer: User, origin: string, group?: number, budget?: AbortSignal, scope?: { root: number; turn?: number }) {
  if (!await roleIn(viewer, org.id)) return fail(404, 'Team space not found.')
  if (group != null && (!Number.isSafeInteger(group) || !await one(`SELECT 1 FROM team_groups g WHERE org_id = ? AND id = ? AND ${roomVisible}`, org.id, group, viewer.id)))
    return fail(404, 'Team conversation not found.')
  const repos = (await listRepos({ owner: org, viewer, limit: -1 })).filter(r => r.name !== org.name)
  const projects = new Map(repos.map(r => [r.name, r]))
  const versions = new Map<string, Version>(), jobs = new Map<string, Version>()
  function add(project: Repo, sha: string, at = 0, branch?: string | null, issue?: number | null) {
    const key = project.name + '/' + sha
    const v: Version = versions.get(key) ?? { project, repo: org.name + '/' + project.name, sha, branch: null, issue: null,
      at: 0, notes: [], paths: [], messages: [] }
    v.branch ??= branch ?? null
    if (branch === v.branch) v.issue ??= issue ?? null
    v.at = Math.max(v.at, at)
    versions.set(key, v)
    return v
  }
  const [rows, pairs, archives] = await Promise.all([
    all<Source>(`SELECT m.id, m.group_id AS "group", g.name AS group_name, g.repo_id, u.name AS by, m.body AS text, m.reply_to, m.created_at AS at,
      m.topic_id, COALESCE(d.guest, false) AS guest,
      CASE WHEN m.decision THEN 'decision' WHEN d.completion_id IS NOT NULL THEN 'result'
        WHEN q.answer_id IS NOT NULL THEN 'answer'
        WHEN EXISTS (SELECT 1 FROM team_deliveries w WHERE w.message_id = m.id AND NOT w.guest
          AND (w.listener_task OR w.agent_id IS DISTINCT FROM p.author_id)) THEN 'task' ELSE 'message' END AS kind
      FROM team_groups g JOIN team_messages m ON m.group_id = g.id JOIN users u ON u.id = m.author_id
      LEFT JOIN team_messages p ON p.id = m.reply_to
      LEFT JOIN team_deliveries d ON d.message_id = m.reply_to AND d.agent_id = m.author_id AND d.completion_id = m.id
      LEFT JOIN team_questions q ON q.answer_id = m.id AND q.question_id = m.reply_to
      WHERE g.org_id = ? ${group ? 'AND g.id = ?' : 'AND g.member_ids IS NULL'} ${scope ? 'AND m.topic_id = ?' : ''} ${scope?.turn ? 'AND m.id <= ?' : ''}
      ORDER BY m.id`, org.id, ...(group ? [group] : []), ...(scope ? [scope.root] : []), ...(scope?.turn ? [scope.turn] : [])),
    bindings(org),
    scope ? [] : topicArchives(org, group),
  ])
  // Check for a blocked read before querying each project. Keep a connection free to acknowledge the delivery.
  budget?.throwIfAborted()
  // Collect local, visible links first. An old object may no longer be any branch's tip.
  const sources = new Map(rows.map(m => [m.id, m]))
  const unknown = new Map<Repo, Set<string>>()
  const consider = (repo: Repo | undefined, sha: string) => {
    if (!repo || !/^[a-f\d]{40}$/i.test(sha)) return
    if (!unknown.has(repo)) unknown.set(repo, new Set())
    unknown.get(repo)!.add(sha.toLowerCase())
  }
  const localText = (text: string) => text.replace(/https?:\/\/[^\s/]+[^\s]*/gi, s => s.startsWith(origin + '/') ? s.slice(origin.length) : ' ')
  const byId = new Map(repos.map(r => [r.id, r]))
  for (const m of rows) {
    const text = localText(m.text)
    for (const [, owner, name, sha] of text.matchAll(/\/([\w.-]+)\/([\w.-]+)\/(?:tree|commit|blob)\/([a-f\d]{40})\b/gi))
      if (owner === org.name && (!m.repo_id || projects.get(name)?.id === m.repo_id)) consider(projects.get(name), sha)
    const bound = m.repo_id ? byId.get(m.repo_id) : repos.length === 1 ? repos[0] : undefined
    if (bound) for (const sha of text.match(/(?<!\/)\b[a-f\d]{40}\b/gi) ?? []) consider(bound, sha)
  }
  for (const pair of pairs) if (pair.completion_id && sources.has(pair.completion_id)) consider(projects.get(pair.repo), pair.sha)
  const pushes = await chatPushes(org, projects, rows, budget)
  for (const p of pushes.values()) consider(projects.get(p.repo), p.sha)
  // For a single topic only inspect the named repositories, without building the team's entire memory feed.
  const scoped = scope ? [...unknown.keys()] : repos
  await Promise.all(scoped.map(async repo => {
    const [refs, notes, runs] = await Promise.all([routeRefs(repo), scope ? [] : projectMemory(repo),
      scope ? [] : all<{ id: number; sha: string; branch: string; issue: number; at: number; verdict: string }>(`SELECT id, sha, branch, issue, verdict, COALESCE(finished_at, created_at) AS at
        FROM jobs WHERE repo_id = ? AND kind = 'check' AND json_extract(opts, '$.trial') IS NULL ORDER BY id DESC`, repo.id)])
    repo.head_sha = refs.find(ref => ref.name === repo.head)?.sha ?? null
    for (const n of notes) if (n.sha) add(repo, n.sha, n.at, n.branch, n.issue).notes.push(n)
    for (const j of runs) {
      const version = add(repo, j.sha, j.at, j.branch, j.issue)
      version.checked = true
      if (j.verdict === 'success') version.passed = true
      jobs.set(repo.name + '/' + j.id, version)
    }
    for (const ref of refs) add(repo, ref.sha, ref.time, ref.name)
    budget?.throwIfAborted()
    const ids = [...(unknown.get(repo) ?? [])].filter(id => !versions.has(repo.name + '/' + id))
    if (!ids.length) return
    const listing = await git(repo.dir, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: ids.join('\n') + '\n' })
    for (const line of listing.split('\n')) if (line.endsWith(' commit')) add(repo, line.slice(0, 40))
  }))
  const direct = new Map<number, Set<Version>>()
  type Delivery = Map<string, { message: number; version: Version } | null>
  const deliveries = new Map<number, Delivery>(), turns = new Map<number, Delivery>()
  const resumes = new Map<Version, ReturnType<typeof resumeVersion>>()
  const pin = (id: number, v: Version) => {
    if (!direct.has(id)) direct.set(id, new Set())
    direct.get(id)!.add(v)
  }
  const bySha = Map.groupBy(versions.values(), v => v.sha)
  const attached = new Set<number>()
  const url = (m: Source) => `/spaces/${org.name}/chat?group=${m.group}&thread=${m.id}#msg-${m.id}`
  const attach = (m: Source, v: Version, via: string) => {
    if (v.messages.some(x => x.id === m.id)) return
    attached.add(m.id)
    v.messages.push({ ...m, via, url: url(m) })
    v.at = Math.max(v.at, m.at)
  }
  for (const pair of pairs) {
    const v = versions.get(pair.repo + '/' + pair.sha), task = sources.get(pair.id)
    if (!v || !task) continue
    // A task can list several recipients. Only this worker's own result inherits its session.
    attach(task, v, 'session')
    if (pair.completion_id) pin(pair.completion_id, v)
  }
  for (const m of rows) {
    budget?.throwIfAborted()
    const previous = m.topic_id && deliveries.get(m.topic_id)
    if (previous && m.reply_to) turns.set(m.id, previous)
    const linked = new Set<Version>()
    const local = localText(m.text)
    const body = local.replace(/(?<![\w/])\/([\w.-]+)\/([\w.-]+)\/(tree|commit|blob|jobs)\/([a-f\d]{40}|\d+)\b(?:\/([^\s?#)）]+))?/gi,
      (_, owner, repo, type, id, path) => {
        const project = projects.get(repo)
        if (owner === org.name && project && (!m.repo_id || project.id === m.repo_id)) {
          const v = (type === 'jobs' ? jobs : versions).get(repo + '/' + id.toLowerCase())
          if (v) {
            linked.add(v)
            if (type === 'blob' && path) {
              try { v.paths.unshift(decodeURIComponent(path)) } catch { /* Invalid path, keep only the revision. */ }
            }
          }
        }
        return ' '
      })
    for (const id of body.toLowerCase().match(/(?<!\/)\b[a-f\d]{40}\b/g) ?? []) {
      const matches = bySha.get(id)?.filter(v => !m.repo_id || v.project.id === m.repo_id)
      if (matches?.length === 1 && (!scope || m.repo_id || repos.length === 1)) linked.add(matches[0])
    }
    for (const v of linked) pin(m.id, v)
    const push = !direct.has(m.id) && pushes.get(m.id)
    if (push) {
      const v = versions.get(push.repo + '/' + push.sha)
      if (v) {
        v.branch ??= push.branch
        pin(m.id, v)
      }
    }
    const pinned = direct.get(m.id)
    if (pinned) {
      if (m.topic_id && !m.guest && (m.kind === 'result' || m.kind === 'task' || m.id === scope?.turn)) {
        // Copy on change so a batch containing several turns never gives an earlier worker a future result.
        const current = new Map(previous || [])
        for (const [repo, choices] of Map.groupBy(pinned, v => v.repo)) {
          const version = await tip(choices)
          current.set(repo, version && { version, message: m.id })
        }
        if (m.kind === 'result') deliveries.set(m.topic_id, current)
        turns.set(m.id, current)
      }
      const parent = m.kind === 'result' && m.reply_to && sources.get(m.reply_to)
      for (const v of pinned) {
        attach(m, v, linked.has(v) ? 'link' : push ? 'push' : 'session')
        if (parent && parent.group === m.group && !direct.has(parent.id)) attach(parent, v, 'task')
      }
      continue
    }
    // Keep the same evidence through a quoted assignment, its delivery and a follow-up review.
    // A casual reply does not pass on its inherited context to the next conversation.
    const plain = body.replace(/```[\s\S]*?```|`[^`\n]*`/g, ' ')
    const citations = [...new Set([...plain.matchAll(/\[#(\d+)\]/g)].map(x => Number(x[1]))
      .filter(id => id < m.id && sources.get(id)?.group === m.group))].slice(0, 8)
    if (!scope && previous && m.kind === 'task' && m.reply_to && !citations.length) {
      for (const delivery of previous.values()) {
        if (!delivery) continue
        const v = delivery.version
        if (!resumes.has(v)) resumes.set(v, resumeVersion(v))
        const { main, main_sha, integrated } = await resumes.get(v)!
        const use = integrated && main_sha ? add(v.project, main_sha, 0, main) : v
        attach(m, use, 'delivery')
        pin(m.id, use)
      }
      continue
    }
    const refs = [m.reply_to, ...citations]
    const related = new Set<Version>()
    for (const id of refs) if (id && id < m.id && sources.get(id)?.group === m.group)
      for (const v of direct.get(id) ?? []) related.add(v)
    if (related.size === 1) {
      const [v] = related
      attach(m, v, 'reply')
      if (m.kind === 'result' || m.kind === 'task' || citations.some(id => direct.get(id)?.has(v))) pin(m.id, v)
    }
  }
  // Decisions, final answers and deliveries are useful even when the work produced no commit.
  const records = rows.filter(m => ['decision', 'answer', 'result'].includes(m.kind) && !attached.has(m.id)).reverse().map(m => {
    const parent = m.reply_to && sources.get(m.reply_to)
    return { ...m, url: url(m), question: parent && parent.group === m.group ? clip(parent.text, 300) : null }
  })
  const revisionsAt = (root: number, turn?: number) => turn == null ? deliveries.get(root)
    : sources.get(turn)?.topic_id === root ? turns.get(turn) : undefined
  const projectOf = (id: number) => sources.get(id)?.repo_id
  return { versions, projects, add, revisionsAt, projectOf, records: [...records, ...archives].sort((a, b) => b.at - a.at || b.id - a.id) }
}

type Filter = { q?: string; repo?: string; sha?: string; group?: number; message?: number; offset?: number; multiline?: boolean
  includeProjectRecords?: boolean; kind?: string | null }

// An archive uses the root message id. A shared commit alone does not make two discussions the same lesson.
export function lessonKey(m: { id: number; kind: string; topic_id?: number | null }) {
  return m.kind === 'topic' || m.topic_id ? 'topic-' + (m.topic_id ?? m.id) : 'message-' + m.id
}

const isOutcome = (m: Source) => ['decision', 'answer', 'result'].includes(m.kind)

// Rank each discussion separately, even if two teams of agents worked on the same commit.
function discussions(v: Version, failures: boolean, query: string) {
  const keys = new Set(v.messages.filter(isOutcome).map(lessonKey))
  if (!query && !keys.size && !v.notes.length && !v.findings && !v.checked) return []
  if (failures || !keys.size) return [{ ...v, lesson: v.repo + '/' + v.sha }]
  if (keys.size === 1) return [{ ...v, lesson: [...keys][0] }]
  const byTopic = Map.groupBy(v.messages, lessonKey)
  return [...keys].map(lesson => ({ ...v, lesson, messages: byTopic.get(lesson)! }))
}
export async function knowledge(org: User, viewer: User, origin: string, filter: Filter) {
  const index = await knowledgeIndex(org, viewer, origin, filter.group)
  // A route's findings describe its exact tip. Do not attribute them to earlier revisions.
  if (filter.multiline && filter.kind !== 'failures') await Promise.all([...index.projects.values()].map(async repo => {
    if (filter.repo && repo.name !== filter.repo) return
    for (const route of await routeNotes(repo)) {
      const version = index.versions.get(repo.name + '/' + route.sha)
      if (version && route.established.length && version.branch === route.name) version.findings = route.established
    }
  }))
  return searchKnowledge(index, filter)
}

export async function searchKnowledge(index: Awaited<ReturnType<typeof knowledgeIndex>>, filter: Filter, incoming?: number) {
  const { versions, projects, add } = index
  // The sidebar needs paragraph boundaries. Keep the one-line excerpts used by the API and inbox.
  const excerpt = (s: string) => !filter.multiline ? clip(s, 600) : s.length > 600 ? s.slice(0, 599) + '…' : s
  const q = (filter.q ?? '').trim().slice(0, 200).toLowerCase()
  const exact = /^[a-f\d]{7,40}$/.test(q) && /[a-f]/.test(q)
  const offset = filter.offset ?? 0
  const anchored = incoming && [...versions.values()].some(v => v.messages.some(m => m.id === incoming))
  const project = filter.repo ? projects.get(filter.repo) : undefined
  const failures = filter.kind === 'failures', outcomes = filter.kind === 'outcomes'
  const visibleNotes = (v: Version) => outcomes ? [] : failures ? v.notes.filter(n => n.kind !== 'handoff') : v.notes
  const records = anchored || exact || failures || filter.sha || (incoming && !q) ? [] : index.records.filter(m =>
    (!filter.repo || filter.includeProjectRecords && project && index.projectOf(m.id) === project.id) &&
    (!filter.message || m.id === filter.message || m.reply_to === filter.message) && (!incoming || m.id < incoming)
    && matchTeamMemory(q, [m.by, m.text, m.question].join(' ')))
  if (project && filter.sha && /^[a-f\d]{40}$/.test(filter.sha)) add(project, filter.sha)
  const grouped = filter.multiline && !filter.sha && !filter.message
  const ranked = [...versions.values()].filter(v => (!filter.repo || v.project === project) && (!filter.sha || v.sha === filter.sha)
    && (!exact || v.sha.startsWith(q)) && (!filter.group || v.messages.length)
    && (!failures || visibleNotes(v).length)
    && (!outcomes || v.findings || v.passed || v.messages.some(isOutcome))
    && (!anchored || v.messages.some(m => m.id === incoming)) && (!filter.message || v.messages.some(m => m.id === filter.message)))
    .flatMap<Version & { lesson?: string }>(v => grouped ? discussions(v, failures, q) : [v])
    .map(v => {
      if (anchored || !q || exact) return { v, rank: anchored ? 5 : incoming && !q ? 0 : v.messages.length || v.notes.length || v.findings ? 2 : 1 }
      const haystack = [v.repo, v.sha, v.branch, v.issue && v.repo + '#' + v.issue, ...v.paths,
        ...(v.findings ?? []).map(f => f.text), ...visibleNotes(v).flatMap(n => [n.by, n.text, n.next]),
        ...v.messages.filter(m => m.id !== incoming).flatMap(m => [m.by, m.text])].join('\n').toLowerCase()
      const rank = v.sha.startsWith(q) || v.branch === q ? 4
        : incoming && v.branch && v.branch.length >= 4 && q.includes(v.branch.toLowerCase()) ? 3
        : haystack.includes(q) ? 2 : !q.includes('/') && matchTeamMemory(q, haystack) ? 1 : 0
      return { v, rank }
    }).sort((a, b) => b.rank - a.rank || b.v.at - a.v.at || a.v.repo.localeCompare(b.v.repo) || a.v.sha.localeCompare(b.v.sha))
  const items = [], limit = incoming ? 2 : 8
  const next = offset + limit
  let pageRecords = records.slice(offset, next), more = next < Math.max(ranked.length, records.length)
  let matches = ranked.slice(offset, next)
  // Page by topic in the sidebar. The API and agent inbox still page by individual records and versions.
  if (grouped) {
    const groups = new Map<string, { at: number; rank: number; records: typeof records; matches: typeof ranked }>()
    function group(key: string, at: number, rank: number) {
      if (!groups.has(key)) groups.set(key, { at, rank, records: [], matches: [] })
      const item = groups.get(key)!
      item.at = Math.max(item.at, at)
      item.rank = Math.max(item.rank, rank)
      return item
    }
    for (const m of records) group(lessonKey(m), m.at, 2).records.push(m)
    for (const { v, rank } of ranked) group(v.lesson!, v.messages.at(-1)?.at ?? v.at, rank).matches.push({ v, rank })
    const selected = [...groups.values()].sort((a, b) => (q ? b.rank - a.rank : 0) || b.at - a.at).slice(offset, next)
    pageRecords = selected.flatMap(g => g.records)
    matches = selected.flatMap(g => g.matches)
    more = next < groups.size
  }
  for (const { v, rank } of matches) {
    if (incoming && !rank) break
    const evidence = await evidenceFor(v.project, v.sha, v.paths, q, v.branch)
    if (!evidence || !rank && ![...evidence.code, ...evidence.data].some(f => f.path.toLowerCase().includes(q))
      && !evidence.checks.some(c => c.name.toLowerCase().includes(q) || c.score != null && String(c.score) === q)) continue
    // Keep bare branch tips available for an explicit version or file search, out of the lessons feed.
    if (filter.multiline && !q && !filter.sha && !filter.message && !v.findings && !v.notes.length && !v.messages.length && !evidence.checks.length) continue
    if (outcomes && !v.findings && !v.messages.some(isOutcome)
      && !evidence.checks.some(c => c.status === 'passed' || c.status === 'verified')) continue
    const sources = v.messages.filter(m => m.id !== incoming)
    const priority = (m: Source) => filter.message && m.id === filter.message ? 3
      : filter.message && m.reply_to === filter.message ? 2 : !exact && m.text.toLowerCase().includes(q) ? 1 : 0
    const messages = sources.sort((a, b) => priority(b) - priority(a) || b.id - a.id)
    const notes = visibleNotes(v)
      .toSorted((a, b) => Number(matchTeamMemory(q, b.text + ' ' + b.next)) - Number(matchTeamMemory(q, a.text + ' ' + a.next)))
    items.push({ repo: v.repo, sha: v.sha, branch: v.branch, issue: v.issue, at: v.at, url: `/${v.repo}/tree/${v.sha}`, lesson: v.lesson,
      ...evidence, findings: v.findings, notes: notes.slice(0, 8), messages: messages.slice(0, 12).map(m => ({ ...m, text: excerpt(m.text) })),
      more: evidence.more || messages.length > 12 || notes.length > 8 })
  }
  // A closed topic already has bounded excerpts. Preserve their line breaks and source IDs.
  return { items, records: pageRecords.map(m => m.kind === 'topic' ? m : { ...m, text: excerpt(m.text) }), more, offset: next }
}
