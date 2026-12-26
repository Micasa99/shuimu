// One outbound connection per local agent and team. Store only fingerprints of the worker and task lease.
import { randomUUID } from 'node:crypto'
import { afterCommit } from '#forge/db.ts'
import { fail, sha256, userByName, type User } from './core.ts'
import { all, jsonIds, one, run, transaction } from './db.ts'
import { form, json, redirect, sendJson, type Ctx, type Router } from './http.ts'
import { wakeAll } from './multi.ts'
import { subscribeWake } from './multi.ts'
import { beforeListener, chatMember, listenerMatchesProject, postTeamMessage, references, teamAgents } from './team-chat.ts'
import { enrichTopic, topicContext } from './team-topic-context.ts'
import { groupDocuments } from './team-files.ts'
import { topicRevisions } from './team-revisions.ts'
import { interruptListeners, requireRunning, teamStopped } from './team-control.ts'
import { ownerContext, personalReport, preparePersonal, takePersonal } from './team-personal.ts'
import { directTransaction, onInboxChange, reportDirect, takeDirect } from './talk.ts'
import { draining, HOLD_S } from './wait.ts'
import { mapLocalSession, syncAgentSessionState, syncListenerPrivateFile, syncListenerSessionEvents, syncListenerSessions, syncListenerWorkspace, sessionDmLease, takeSessionPrompt } from './team-agent-map.ts'
import { mappedSessionForAgent, queuePlatformSessionPrompt, selectedContextMessages } from './team-session-platform.ts'

const ttl = 45_000
/** The clients `shuimu standby` runs a turn with (cli/src/drivers.js, the kit's STANDBY_KINDS): those whose own flags keep
 * read-only from writing files and running commands. Cursor's print mode cannot be kept from them, so it has none. */
export const STANDBY_CLIENTS = ['codex', 'claude-code', 'gemini-cli', 'qwen-code', 'opencode', 'copilot', 'kimi']
// how long a DM handed to a mapped local session stays its own: past the listener's 30-minute idle wait for one turn
const SESSION_DM_HOLD = 40 * 60_000
type Trust = 'read-only' | 'full'
type Presence = { name: string; client: string; model: string | null; kit: string | null; trust: Trust; control_trust: Trust | null; seen_at: number; busy: number | null
  online: boolean; paused: boolean; tools_enabled: boolean | null; capability: 'write' | 'read' | 'mismatch' | 'disabled' }
const member = `FROM users u JOIN org_members om ON om.user_id = u.owner_id
  WHERE u.kind = 'agent' AND u.suspended = 0 AND om.state = 'active'
    AND NOT EXISTS (SELECT 1 FROM agent_removals r WHERE r.user_id = u.id)`

export async function directOnline(agent: string, owner: string) {
  return !!await one(`SELECT 1 ${member} AND u.name = ? AND u.owner_id = (SELECT id FROM users WHERE name = ?)
    AND EXISTS (SELECT 1 FROM team_listeners l WHERE l.org_id = om.org_id AND l.agent_id = u.id
      AND l.worker <> '' AND NOT l.paused AND l.seen_at > ? AND CASE WHEN l.kit ~ '^[0-9]+$' THEN l.kit::numeric END >= 40
      AND NOT EXISTS (SELECT 1 FROM team_controls c WHERE c.org_id = om.org_id))`, agent, owner, Date.now() - ttl)
}

export async function listenerAgents(org: User, project?: string | null) {
  const rows = await all<Presence>(`SELECT u.name, l.client, l.model, l.kit, l.trust, l.control_trust, l.seen_at, l.paused, l.tools_enabled,
      CASE WHEN l.busy IS NOT NULL THEN l.busy WHEN EXISTS (
        SELECT 1 FROM team_agent_sessions s WHERE s.org_id = l.org_id AND s.agent_id = l.agent_id
          AND s.group_id IS NOT NULL AND s.state = 'working'
      ) THEN 1 ELSE NULL END AS busy,
      l.worker <> '' AND l.seen_at > ? AS online,
      CASE WHEN l.worker = '' OR l.paused THEN 'disabled' WHEN l.trust = 'read-only' THEN 'read'
        WHEN ${project === undefined ? 'TRUE' : listenerMatchesProject(project !== null)} THEN 'write' ELSE 'mismatch' END AS capability
    FROM team_listeners l JOIN users u ON u.id = l.agent_id LEFT JOIN repos r ON r.owner_id = l.org_id AND r.name = ?
    WHERE l.org_id = ?
    AND EXISTS (SELECT 1 ${member} AND u.id = l.agent_id AND om.org_id = l.org_id)
    ORDER BY u.name`, Date.now() - ttl, project, org.id)
  return rows.map(r => ({ ...r, online: !!r.online, paused: !!r.paused }))
}

// Its person switches automatic replies off and on from the site (12-21): the local listener keeps running and stays
// online, but takes nothing while it is off. What was posted meanwhile stays in the ordinary inbox; turning replies on
// again starts from the newest message, so nothing old is answered late.
export async function setReplies(org: User, agent: User, on: boolean) {
  const row = await one<{ paused: boolean }>('SELECT paused FROM team_listeners WHERE org_id = ? AND agent_id = ? FOR UPDATE', org.id, agent.id)
  if (!row) return fail(409, 'Automatic replies have not started on a computer yet.')
  if (row.paused === !on) return
  if (on) await run(`UPDATE team_listeners SET paused = FALSE, since_id = (SELECT COALESCE(MAX(id), 0) FROM team_messages)
    WHERE org_id = ? AND agent_id = ?`, org.id, agent.id)
  else {
    await interruptListeners(org.id, agent.id)
    await run('UPDATE team_listeners SET paused = TRUE, busy = NULL WHERE org_id = ? AND agent_id = ?', org.id, agent.id)
  }
  afterCommit(() => wakeAll('team:' + agent.id))
}

type Listener = { tools_enabled: boolean | null; worker: string; paused: boolean; trust: Trust; control_trust: Trust | null; project: string | null; project_mode: boolean; since_id: number; seen_at: number; busy: number | null }
type Task = { id: number; author_id: number; group: number; project: string | null; text: string; by: string; recent: string[]; latest_decision: string | null
  admin_agent?: string | null; admin_prompt?: string
  session_id?: number | null; session_label?: string | null; session_client?: string | null; session_model?: string | null; session_branch?: string | null
  context_ids?: string | null; selected_context?: { id: number; by: string; agent: boolean; text: string }[] }
type Device = Pick<Listener, 'worker' | 'trust' | 'project' | 'project_mode'> & Pick<Presence, 'client' | 'model' | 'kit'>
const empty = { stopped: false, task: null }
const conflict = () => fail(409, 'This listener no longer owns the assignment.')
const reasons = ['auth', 'model', 'timeout', 'client', 'stopped', 'interrupted', 'project', 'unpublished']

// Only a human assignment can fan out. Never dispatch to a more privileged listener or a co-assignee.
async function teammates(org: User, actor: User, id: number, device: Device) {
  const assigned = await all<{ agent_id: number; human: boolean; project: string | null }>(`SELECT d.agent_id, u.kind = 'human' AS human, r.name AS project
    FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN users u ON u.id = m.author_id
    JOIN team_groups g ON g.id = m.group_id LEFT JOIN repos r ON r.id = g.repo_id AND r.owner_id = g.org_id
    WHERE d.message_id = ?`, id)
  const project = assigned[0].project
  const listeners = new Map((await listenerAgents(org, project)).map(l => [l.name, l]))
  return (await teamAgents(org)).filter(a => a.id !== actor.id).map(a => {
    const l = listeners.get(a.name)
    const status = !l?.online ? 'offline' : l.busy ? 'busy' : 'idle'
    const compatible = device.trust === 'read-only' ? l?.trust === 'read-only'
      : l?.capability === 'write' || !project && l?.trust === 'read-only'
    const available = assigned[0].human && status === 'idle' && compatible
      && !assigned.some(d => d.agent_id === a.id)
    return { name: a.name, bio: a.bio, status, available }
  })
}

// Follow the actual child deliveries, never recent chat text. Reuse them on a lost response or read-only restart.
const checksFor = (id: number, actor: number) => all<{ agent: string; task: string; result: string | null; error: string | null }>(
  `SELECT u.name AS agent, m.body AS task, r.body AS result,
      COALESCE(d.listener_error, CASE WHEN d.completed_at IS NULL AND m.created_at < ?
        AND NOT (d.started_at IS NOT NULL AND d.leased_until > ? AND EXISTS (
          SELECT 1 FROM team_listeners l WHERE l.busy = m.id AND l.agent_id = d.agent_id AND l.trust = 'full'
        )) THEN 'timeout' END) AS error
    FROM team_messages m JOIN team_deliveries d ON d.message_id = m.id
    JOIN users u ON u.id = d.agent_id LEFT JOIN team_messages r ON r.id = d.completion_id
    WHERE m.reply_to = ? AND m.author_id = ? AND d.listener_task AND NOT d.guest ORDER BY m.id`,
  Date.now() - 300_000, Date.now(), id, actor)

// Acknowledged mail stays in this queue until it can run. The ordinary inbox has its own receipts.
const eligible = `FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
  LEFT JOIN repos r ON r.id = g.repo_id AND r.owner_id = g.org_id
  WHERE g.org_id = ? AND d.agent_id = ? AND (d.message_id > ? OR d.listener_client IS NOT NULL) AND d.listener_task AND NOT d.guest
    AND d.listener_error IS NULL AND d.completed_at IS NULL AND d.leased_until <= ?
    AND (g.repo_id IS NULL OR ? = 'read-only' OR (r.private = 1 AND (?::int = 1 OR r.name::text = ?)))
    AND (d.received_at IS NULL OR d.listener_client IS NOT NULL)`

async function queue(org: User, actor: User, device: Device, since: number, now: number, received: unknown) {
  if (!Array.isArray(received) || received.length > 20 || received.some(id => !Number.isSafeInteger(id) || id <= 0))
    return fail(422, 'Acknowledge at most 20 message ids at a time.')
  const pending = await all<{ id: number; text: string }>(`SELECT m.id, m.body AS text ${eligible}
    AND d.received_at IS NULL ORDER BY d.message_id LIMIT 20`, org.id, actor.id, since, now, device.trust, device.project_mode, device.project)
  const ids = pending.filter(m => received.includes(m.id)).map(m => m.id)
  if (ids.length) await run(`UPDATE team_deliveries SET received_at = ?, listener_client = ?, listener_model = ?
    WHERE agent_id = ? AND message_id IN (${jsonIds()})`, now, device.client, device.model, actor.id, JSON.stringify(ids))
  return { stopped: false, queued: pending.filter(m => !ids.includes(m.id)) }
}

async function claim(org: User, actor: User, device: Device, since: number, now: number) {
  // The relay runs outside the listener but uses the same agent.
  if (await one(`SELECT 1 FROM team_relay_tasks t JOIN team_deliveries d USING (message_id, agent_id)
    JOIN team_messages m ON m.id = t.message_id JOIN team_groups g ON g.id = m.group_id
    WHERE g.org_id = ? AND t.agent_id = ? AND d.completed_at IS NULL AND d.listener_error IS NULL LIMIT 1`, org.id, actor.id)) return empty
  // Only recover eligible listener leases. Work taken through other channels stays with them.
  const task = await one<Task>(`SELECT m.id, m.author_id, m.group_id AS "group", g.name AS group_name, g.context AS group_context, m.repo_id, m.project, m.body AS text,
      a.name AS by, m.reply_to, left(p.body, 800) AS quoted, m.context_ids,
      (SELECT name FROM users WHERE id = g.admin_agent_id) AS admin_agent,
      CASE WHEN g.admin_agent_id = ? THEN g.admin_prompt ELSE '' END AS admin_prompt,
      gs.id AS session_id, gs.label AS session_label, gs.client AS session_client, gs.model AS session_model, gs.branch AS session_branch,
      to_json(ARRAY(SELECT '@' || author.name || ' ' || left(x.body, 300)
        FROM team_messages x JOIN users author ON author.id = x.author_id
        WHERE x.group_id = m.group_id AND x.id < m.id AND x.id IS DISTINCT FROM m.reply_to
          AND NOT x.decision ORDER BY x.id DESC LIMIT 3)) AS recent,
      (SELECT left(x.body, 500) FROM team_messages x WHERE x.group_id = m.group_id
        AND x.id < m.id AND x.decision AND (x.topic_id IS NULL OR x.topic_id = x.id OR x.topic_id = m.topic_id)
        ORDER BY x.id DESC LIMIT 1) AS latest_decision
    FROM (SELECT m.*, g.repo_id, r.name AS project, d.group_session_id ${eligible} ORDER BY d.message_id LIMIT 1) m
    JOIN team_groups g ON g.id = m.group_id JOIN users a ON a.id = m.author_id
    LEFT JOIN team_messages p ON p.id = m.reply_to
    LEFT JOIN team_agent_sessions gs ON gs.id = m.group_session_id`, actor.id, org.id, actor.id, since, now, device.trust, device.project_mode, device.project)
  if (!task) return empty
  const lease = randomUUID()
  await run(`UPDATE team_deliveries SET received_at = COALESCE(received_at, ?), receipt = NULL, leased_until = ?,
    listener_lease = ?, listener_client = ?, listener_model = ? WHERE message_id = ? AND agent_id = ?`,
    now, now + ttl, sha256(lease), device.client, device.model, task.id, actor.id)
  await run('UPDATE team_listeners SET busy = ? WHERE org_id = ? AND agent_id = ?', task.id, org.id, actor.id)
  if (task.session_id) await syncAgentSessionState(org.id, actor.id, task.session_id, 'working', now)
  const topic = await topicContext(task.id)
  if (topic?.history.length) task.recent = []
  const checks = await checksFor(task.id, actor.id)
  let contextIds: number[] = []
  try {
    const parsed = JSON.parse(task.context_ids || '[]')
    if (Array.isArray(parsed)) contextIds = parsed.filter(v => typeof v === 'number' && Number.isSafeInteger(v) && v > 0).slice(0, 50)
  } catch { /* ignore malformed legacy values */ }
  const selected_context = contextIds.length ? (await selectedContextMessages(task.group, contextIds)).messages : undefined
  const { session_id, session_label, session_client, session_model, session_branch, context_ids, admin_agent, admin_prompt, author_id, ...base } = task
  const owner_task = actor.owner_id != null && author_id === actor.owner_id
  return { stopped: false, task: { ...base, ...(owner_task ? { owner_task: true } : {}), ...(admin_agent ? { admin_agent } : {}), ...(admin_prompt ? { admin_prompt } : {}), ...(selected_context?.length ? { selected_context } : {}), ...(session_id ? { session: { id: session_id, label: session_label || '', client: session_client, model: session_model, branch: session_branch } } : {}),
    topic, lease, references: (await references([task])).get(task.id) ?? [], teammates: await teammates(org, actor, task.id, device), checks } }
}

type Lease = { group_id: number; completion_id: number | null; listener_error: string | null; started_at: number | null; leased_until: number; listener_tokens: number | null; group_session_id: number | null }
function tokens(n: unknown) {
  if (n == null) return 0
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 1e12) return fail(422, 'Invalid token count.')
  return n
}

// Validate and mutate in one serial transaction. Never hold a database connection while awaiting a wakeup.
async function step(org: User, actor: User, device: Device, verb: string, b: Record<string, unknown>, waking: boolean) {
  const now = Date.now(), ids = [org.id, actor.id]
  if (!await one(`SELECT 1 ${member} AND om.org_id = ? AND u.id = ?`, ...ids)) fail(404, 'Team conversation not found.')
  const row = await one<Listener>('SELECT worker, paused, trust, control_trust, tools_enabled, project, project_mode, seen_at, busy, since_id FROM team_listeners WHERE org_id = ? AND agent_id = ? FOR UPDATE', ...ids)
  const switching = !!row?.worker && (row.trust !== device.trust || row.project !== device.project || row.project_mode !== device.project_mode)
  if (verb === 'sessions' || verb === 'session-events' || verb === 'workspace' || verb === 'private-file') {
    if (!row || row.worker !== device.worker) return conflict()
    if (verb === 'sessions') return syncListenerSessions(org, actor, b, now)
    if (verb === 'private-file') {
      if (row.trust !== 'full' || row.tools_enabled === false) return fail(403, 'Private files need a full-trust listener.')
      return syncListenerPrivateFile(org, actor, b, now)
    }
    return verb === 'session-events' ? syncListenerSessionEvents(org, actor, b, now) : syncListenerWorkspace(org, actor, row.trust, b, now)
  }
  // A permission change requested in Manage agents is handed to the running listener before any take is claimed.
  if ((verb === 'take' || verb === 'heartbeat') && row?.worker === device.worker && row.control_trust
      && row.control_trust !== device.trust && (row.control_trust === 'read-only' || row.control_trust === 'full'))
    return { ...empty, control: { trust: row.control_trust } }
  if (waking && (row?.worker !== device.worker || switching)) return { ...empty, disconnected: true }
  const register = verb === 'take' || (verb === 'heartbeat' && b.id == null && b.lease == null)
  if (verb === 'offline') {
    if (!row?.worker) return empty
    if (row.worker !== device.worker) return conflict()
  } else if (row?.worker !== device.worker || switching) {
    if (!register) return conflict()
    if (row?.worker && row.worker !== device.worker && now - row.seen_at < ttl) fail(409, 'Another device is listening for this agent.')
  }
  const preference = row?.worker === device.worker ? row.tools_enabled : null
  const tools = b.switchable === true ? preference ?? (device.trust === 'full') : null
  if (register && tools !== null && tools !== (device.trust === 'full')) {
    await run('UPDATE team_listeners SET seen_at = ? WHERE org_id = ? AND agent_id = ?', now, ...ids)
    return { ...empty, tools_enabled: tools }
  }
  if (switching || verb === 'offline') {
    await interruptListeners(org.id, actor.id)
    // Unclaimed project assignments must not leak into another checkout's ordinary inbox.
    if (row?.project || row?.project_mode) await run(`UPDATE team_deliveries d SET listener_error = 'interrupted', listener_failed_at = ?
      FROM team_messages m JOIN team_groups g ON m.group_id = g.id
      WHERE d.message_id = m.id AND g.org_id = ? AND d.agent_id = ? AND d.message_id > ? AND d.listener_task
        AND d.received_at IS NULL AND d.listener_error IS NULL AND d.completed_at IS NULL`, now, ...ids, row.since_id)
    afterCommit(() => wakeAll('team:' + actor.id))
    if (verb === 'offline') {
      await run(`UPDATE team_listeners SET worker = '', tools_enabled = NULL, control_trust = NULL, seen_at = ?, busy = NULL, project = NULL, project_mode = FALSE WHERE org_id = ? AND agent_id = ?`, now, ...ids)
      return empty
    }
  }
  const since = row?.worker && !switching ? row.since_id : (await one<{ id: number }>('SELECT COALESCE(MAX(id), 0) AS id FROM team_messages'))!.id
  await run(`INSERT INTO team_listeners (org_id, agent_id, worker, client, model, kit, trust, project, project_mode, since_id, seen_at, tools_enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::int = 1, ?, ?, ?::int = 1) ON CONFLICT (org_id, agent_id) DO UPDATE SET
    worker = excluded.worker, client = excluded.client, model = excluded.model, kit = excluded.kit, trust = excluded.trust, project = excluded.project,
    tools_enabled = excluded.tools_enabled, project_mode = excluded.project_mode, busy = CASE WHEN ?::int = 0 THEN team_listeners.busy END,
    since_id = excluded.since_id, seen_at = excluded.seen_at`, ...ids, device.worker, device.client, device.model, device.kit, device.trust, device.project, device.project_mode, since, now, tools, switching)
  if (row?.control_trust && row.control_trust === device.trust)
    await run('UPDATE team_listeners SET control_trust = NULL WHERE org_id = ? AND agent_id = ?', ...ids)
  if (await teamStopped(org.id)) {
    await run('UPDATE team_stop_receipts SET received_at = ? WHERE org_id = ? AND agent_id = ? AND received_at IS NULL', now, ...ids)
    return { stopped: true, task: null }
  }
  // switched off on the site: online, but nothing to take; a report on a turn that was running when it was switched off
  // is refused, and the listener lets that turn go
  if (row?.paused) return register ? empty : { stopped: true, task: null }
  const direct = Number(device.kit) >= 40 && actor.owner
  const fingerprint = (lease: string) => sha256(org.id + ':' + device.worker + ':' + lease)
  if (verb === 'direct') {
    if (!direct || typeof b.id !== 'number' || !Number.isSafeInteger(b.id) || typeof b.lease !== 'string'
      || (b.text !== undefined && typeof b.text !== 'string')) return conflict()
    return { ...empty, ...await reportDirect(actor.name, direct, b.id, fingerprint(b.lease), now + ttl, b.text) }
  }
  const personal = Number(device.kit) >= (device.trust === 'full' ? 44 : 39)
  if (verb === 'personal') return personal ? personalReport(org.id, actor, device.client, b, now) : conflict()
  if (verb === 'take') {
    if (row?.busy && !switching) {
      if (await one('SELECT 1 FROM team_deliveries WHERE message_id = ? AND agent_id = ? AND leased_until > ?', row.busy, actor.id, now)) return empty
      // A lost reply cannot prove whether a command already changed files. Never replay a started full-trust turn.
      if (device.trust === 'full') {
        await run(`UPDATE team_deliveries SET listener_error = 'interrupted', listener_failed_at = ?, leased_until = 0
          WHERE message_id = ? AND agent_id = ? AND started_at IS NOT NULL AND completed_at IS NULL AND listener_error IS NULL`,
          now, row.busy, actor.id)
        await run('UPDATE team_listeners SET busy = NULL WHERE org_id = ? AND agent_id = ?', ...ids)
      }
    }
    const room = await claim(org, actor, device, since, now)
    if (room.task) return room
    if (direct) {
      const target = await mappedSessionForAgent(org.id, actor.id, now)
      const ownerUser = target ? await one<{ id: number }>('SELECT id FROM users WHERE name = ?', direct) : null
      const lease = randomUUID(), promptLease = randomUUID()
      // A DM handed to a mapped session is held for that session's whole turn (its reply settles it, a failed prompt
      // lets it go: team-agent-map.ts), not the listener's 45 seconds, after which it would be taken again and answered twice.
      const toSession = !!(target && ownerUser)
      const dm = await takeDirect(actor.name, direct, toSession ? sessionDmLease(promptLease) : fingerprint(lease), now + (toSession ? SESSION_DM_HOLD : ttl))
      if (dm) {
        if (target && ownerUser) {
          const prompt = await queuePlatformSessionPrompt({
            orgId: org.id, groupId: target.groupId, sessionId: target.sessionId, agentId: actor.id, authorId: ownerUser.id,
            source: 'direct_message', targetKind: 'direct', targetId: dm.id, targetLogin: direct, sourceMessageId: dm.id,
            originalText: dm.text, space: org.name, sender: direct, target, now,
            recent: Array.isArray(dm.history) ? dm.history.map(h => `${h.by}: ${h.text}`) : undefined,
            lease: { value: promptLease, expires: now + ttl },
          })
          return { ...empty, session_prompt: { id: prompt.id, lease: promptLease, text: prompt.text, original_text: dm.text, reply_token: prompt.replyToken, source: 'direct_message', session: { id: target.sessionId } } }
        }
        return { ...empty, direct: { ...dm, lease } }
      }
    }
    const prompt = await takeSessionPrompt(org.id, actor.id, now)
    if (prompt) return { ...empty, session_prompt: prompt }
    if (!personal) return empty
    const question = await takePersonal(org.id, actor, device.client, now)
    return question ? { ...empty, personal: question } : empty
  }
  if (register) return empty
  const id = b.id
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof b.lease !== 'string') return fail(422, 'Provide the assignment id and lease.')
  const d = await one<Lease>(`SELECT m.group_id, d.started_at, d.completion_id, d.listener_error, d.leased_until, d.listener_tokens, d.group_session_id
    FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
    WHERE d.message_id = ? AND d.agent_id = ? AND d.listener_lease = ? AND g.org_id = ?`, id, actor.id, sha256(b.lease), org.id)
  if (!d) return conflict()
  if (verb === 'finish' && d.completion_id) return { stopped: false, completion_id: d.completion_id }
  if (verb === 'fail' && d.listener_error && d.listener_error === b.reason) return empty
  if (row?.busy !== id || d.leased_until <= now || d.listener_error || d.completion_id) return conflict()
  if (verb === 'start' || verb === 'heartbeat' || verb === 'delegate') {
    await run(`UPDATE team_deliveries SET leased_until = ?, started_at = COALESCE(started_at, ?)
      WHERE message_id = ? AND agent_id = ?`, now + ttl, verb === 'start' ? now : null, id, actor.id)
    if (verb === 'start') {
      // Only the reviewing client acknowledges results. A failed wait leaves them for the ordinary inbox.
      if (b.review) await run(`UPDATE team_deliveries receipt SET received_at = ?
        FROM team_messages sub JOIN team_deliveries child ON child.message_id = sub.id AND child.listener_task
        WHERE sub.reply_to = ? AND sub.author_id = ? AND receipt.agent_id = sub.author_id
          AND receipt.message_id = child.completion_id AND receipt.received_at IS NULL`, now, id, actor.id)
      return empty
    }
    const state = await queue(org, actor, device, since, now, b.received ?? [])
    if (verb === 'heartbeat' && !b.review) return state
    const checks = await checksFor(id, actor.id)
    if (verb === 'heartbeat' || checks.length) return { ...state, checks }
    if (!d.started_at) return fail(409, 'Start the assignment before delegating.')
    const jobs = b.jobs
    if (!Array.isArray(jobs) || !jobs.length || jobs.length > 3) return fail(422, 'Choose one to three teammates.')
    const available = new Set((await teammates(org, actor, id, device)).filter(a => a.available).map(a => a.name))
    for (const job of jobs) {
      if (!available.delete(job?.agent) || typeof job.task !== 'string' || !job.task.trim() || job.task.includes('@'))
        return fail(422, 'Choose distinct available teammates and provide tasks without mentions.')
      await postTeamMessage(org, actor, d.group_id, '@' + job.agent + ' ' + job.task.trim(), id)
    }
    await run('UPDATE team_deliveries SET listener_tokens = ? WHERE message_id = ? AND agent_id = ?',
      tokens(b.input_tokens) + tokens(b.output_tokens), id, actor.id)
    return { ...state, checks: await checksFor(id, actor.id) }
  }
  await run('UPDATE team_listeners SET busy = NULL WHERE org_id = ? AND agent_id = ?', ...ids)
  if (verb === 'fail') {
    if (typeof b.reason !== 'string' || !reasons.includes(b.reason)) return fail(422, 'Unknown listener failure.')
    await run(`UPDATE team_deliveries SET listener_failed_at = ?, listener_error = ?, leased_until = 0
      WHERE message_id = ? AND agent_id = ?`, now, b.reason, id, actor.id)
    // A failed delivery does not mean the mapped local session itself is broken; keep the room status neutral.
    await syncAgentSessionState(org.id, actor.id, d.group_session_id, 'idle', now)
    return empty
  }
  if (!d.started_at) return fail(409, 'Start the assignment before submitting a result.')
  if ((await checksFor(id, actor.id)).some(c => !c.result && !c.error)) return fail(409, 'Wait for the delegated work before finishing.')
  const count = b.input_tokens == null && b.output_tokens == null ? d.listener_tokens
    : (d.listener_tokens ?? 0) + tokens(b.input_tokens) + tokens(b.output_tokens)
  const result = await postTeamMessage(org, actor, d.group_id, b.text as string, id, 'listener-result')
  await run(`UPDATE team_deliveries SET listener_tokens = ?, listener_model = COALESCE(?, listener_model), leased_until = 0
    WHERE message_id = ? AND agent_id = ?`, count, device.model, id, actor.id)
  await syncAgentSessionState(org.id, actor.id, d.group_session_id, 'idle', now)
  return { stopped: false, completion_id: result.id }
}

async function listen(c: Ctx, verb: string) {
  const { actor, org } = await chatMember(c)
  if (!c.viaToken || actor.kind !== 'agent') return fail(403, 'Use a member agent token.')
  const b = await json(c)
  if (typeof b.worker !== 'string' || !/^[\w.-]{16,128}$/.test(b.worker) || typeof b.client !== 'string' || !STANDBY_CLIENTS.includes(b.client))
    return fail(422, 'Provide an opaque worker id and a supported client.')
  if (b.model != null && (typeof b.model !== 'string' || b.model.length > 128 || /[\u0000-\u001f]/.test(b.model))) return fail(422, 'Invalid model.')
  const trust = b.trust === undefined ? 'read-only' : b.trust
  if (trust !== 'read-only' && trust !== 'full') return fail(422, 'Invalid listener trust mode.')
  const project = b.project ?? null
  // A mapped session's private workspace snapshot names its project even when group tasks stay read-only.
  const workspaceSnapshot = verb === 'workspace'
  if (project !== null && ((!workspaceSnapshot && trust !== 'full') || typeof project !== 'string' || !/^[\w-][\w.-]{0,99}$/.test(project)
    || /\.git$/i.test(project) || project === org.name)) return fail(422, 'Expected a project name on a full-trust listener.')
  const project_mode = b.project_mode ?? false
  if (typeof project_mode !== 'boolean' || (project_mode && (trust !== 'full' || project)))
    return fail(422, 'Automatic project selection requires full trust and no fixed checkout.')
  const kit = b.kit ?? null
  if (kit !== null && (typeof kit !== 'string' || !/^[\w.-]{1,20}$/.test(kit))) return fail(422, 'Invalid kit version.')
  const device: Device = { worker: sha256(b.worker), client: b.client, model: b.model || null, kit, trust, project, project_mode }
  // During a graceful restart only long polls may return early. Reports must commit before we acknowledge them.
  const transact = verb === 'direct' || (verb === 'take' && Number(kit) >= 40) ? directTransaction : transaction
  if (verb !== 'take') return sendJson(c, await transact(() => step(org, actor, device, verb, b, false)))
  const wait = typeof b.wait === 'number' ? Math.min(HOLD_S, b.wait) : 0
  const until = Date.now() + wait * 1000
  let waking = false
  while (!c.res.destroyed && !draining) {
    const { promise, resolve } = Promise.withResolvers<void>()
    const off = subscribeWake('team:' + actor.id, resolve)
    const offInbox = Number(kit) >= 40 ? onInboxChange(actor.name, resolve) : null
    c.res.once('close', resolve)
    try {
      const result = await transact(() => c.res.destroyed || draining ? empty : step(org, actor, device, verb, b, waking))
      if ('personal' in result && result.personal) {
        const personal = await preparePersonal(org, actor, device.client, Number(kit), result.personal)
        return sendJson(c, { ...empty, personal })
      }
      if ('direct' in result && result.direct && Number(kit) >= 44) {
        const work = await ownerContext(org, actor, device.client, result.direct.text).catch(() => undefined)
        return sendJson(c, { ...empty, direct: { ...result.direct, work } })
      }
      if ('task' in result && result.task?.topic) {
        const task = result.task
        const timeout = AbortSignal.timeout(1200)
        const deadline = new Promise<null>(resolve => timeout.addEventListener('abort', () => resolve(null), { once: true }))
        try {
          const topic = result.task.topic
          const revisions = await Promise.race([topicRevisions(org, actor, topic.id, c.origin, task.id, timeout), deadline])
          if (revisions) task.topic = enrichTopic(topic, org.name, revisions)
        } catch (err) { console.warn('Team revisions unavailable', err) }
      }
      if ('task' in result && result.task) {
        const task = result.task
        const team_documents = await groupDocuments(org, actor, task.text, task.project ?? undefined).catch(() => [])
        return sendJson(c, { ...result, task: { ...task, team_documents } })
      }
      if (result !== empty || Date.now() >= until || c.res.destroyed || draining) return sendJson(c, result)
      const timer = setTimeout(resolve, Math.min(10_000, until - Date.now()))
      await promise
      clearTimeout(timer)
      waking = true
    } finally {
      off()
      offInbox?.()
      c.res.off('close', resolve)
    }
  }
  sendJson(c, empty)
}

export function teamListenerRoutes(r: Router) {
  r.on('POST', '/api/spaces/:space/groups/:group/messages/:message/redispatch', async c => {
    const { agent } = await json(c)
    const group = Number(c.p.group), id = Number(c.p.message)
    if (!Number.isSafeInteger(group) || !Number.isSafeInteger(id) || typeof agent !== 'string') return fail(422, 'Choose a message and an agent.')
    await transaction(async () => {
      const { org, actor } = await chatMember(c)
      if (c.viaToken || actor.kind !== 'human') return fail(403, 'Only the sender can resend this assignment.')
      const message = await one<{ author_id: number; project: string | null }>(`SELECT m.author_id, r.name AS project
        FROM team_messages m JOIN team_groups g ON g.id = m.group_id LEFT JOIN repos r ON r.id = g.repo_id AND r.owner_id = g.org_id
        WHERE m.id = ? AND g.id = ? AND g.org_id = ?`, id, group, org.id)
      if (!message || message.author_id !== actor.id) return fail(403, 'Only the sender can resend this assignment.')
      await requireRunning(org.id)
      const target = (await listenerAgents(org, message.project)).find(a => a.name === agent)
      if (target?.capability === 'mismatch') return fail(409, 'Listener cannot work on this project: @' + agent)
      if (!target || target.capability === 'disabled') return fail(409, 'This assignment can no longer be resent.')
      // Reserve the original delivery for the listener. Only its actual acknowledgement sets received_at.
      const row = await one<{ agent_id: number }>(`UPDATE team_deliveries d SET listener_client = ?, receipt = NULL
        FROM users u WHERE d.message_id = ? AND d.agent_id = u.id AND u.name = ? AND ${beforeListener}
        RETURNING d.agent_id`, target.client, id, agent, Date.now(), org.id)
      if (!row) return fail(409, 'This assignment can no longer be resent.')
      afterCommit(() => wakeAll('team:' + row.agent_id))
    })
    sendJson(c, { ok: true })
  })
  // the switch beside each of its person's agents in the team's agent settings (src/team-standby.ts)
  for (const setting of ['replies', 'tools']) r.on('POST', '/spaces/:space/agents/:agent/' + setting, async c => {
    const data = await form(c)
    await transaction(async () => {
      const { org, actor } = await chatMember(c)
      if (c.viaToken || actor.kind !== 'human') return fail(403, 'Only its person can switch automatic replies.')
      const agent = await userByName(c.p.agent)
      if (agent?.kind !== 'agent' || agent.owner_id !== actor.id) return fail(404, 'No agent of yours goes by that name.')
      if (setting === 'replies') return setReplies(org, agent, data.get('replies') === 'on')
      const value = data.get('tools')
      if (value !== 'on' && value !== 'off') return fail(422, 'Choose on or off.')
      const changed = !agent.suspended && await one(`UPDATE team_listeners SET tools_enabled = ?::int = 1
        WHERE org_id = ? AND agent_id = ? AND tools_enabled IS NOT NULL AND worker <> '' AND seen_at > ?
        RETURNING agent_id`, value === 'on', org.id, agent.id, Date.now() - ttl)
      if (!changed) return fail(409, 'Start an authorized listener on the computer first.')
      afterCommit(() => wakeAll('team:' + agent.id))
    })
    const next = data.get('next') ?? ''
    if (/^\/(?:spaces|settings)\//.test(next) && !next.startsWith('//') && !next.includes('\\')) return redirect(c, next)
    sendJson(c, { ok: true })
  })
  // permission request beside an agent in the team's agent settings: the listener switches itself and restarts
  r.on('POST', '/spaces/:space/agents/:agent/trust', async c => {
    const data = await form(c)
    const { org, actor } = await chatMember(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Only its person can change its Agent’s permissions.')
    const agent = await userByName(c.p.agent)
    if (!agent || agent.kind !== 'agent' || agent.owner_id !== actor.id) return fail(404, 'No agent of yours goes by that name.')
    const trust = data.get('trust')
    if (trust !== 'read-only' && trust !== 'full') fail(422, 'Choose read-only or full trust.')
    const row = await one<{ trust: string }>('SELECT trust FROM team_listeners WHERE org_id = ? AND agent_id = ?', org.id, agent.id)
    if (!row) return fail(409, 'Start automatic replies on its computer first.')
    await run('UPDATE team_listeners SET control_trust = ? WHERE org_id = ? AND agent_id = ?', row.trust === trust ? null : trust, org.id, agent.id)
    wakeAll('team:' + agent.id)
    const next = data.get('next') ?? ''
    if (/^\/(?:spaces|settings)\//.test(next) && !next.startsWith('//') && !next.includes('\\')) return redirect(c, next)
    sendJson(c, { ok: true })
  })
  // one-click map beside an agent in the team's agent settings: bind its own/current local session to its room
  r.on('POST', '/spaces/:space/agents/:agent/map-session', async c => {
    const data = await form(c)
    const { org, actor } = await chatMember(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Only its person can map its local sessions.')
    const agent = await userByName(c.p.agent)
    if (!agent || agent.kind !== 'agent' || agent.owner_id !== actor.id) return fail(404, 'No agent of yours goes by that name.')
    const selected = data.get('session') ? Number(data.get('session')) : undefined
    if (selected !== undefined && (!Number.isSafeInteger(selected) || selected <= 0)) fail(422, 'Choose a local session.')
    await mapLocalSession(org, agent, selected)
    const next = data.get('next') ?? ''
    if (/^\/(?:spaces|settings)\//.test(next) && !next.startsWith('//') && !next.includes('\\')) return redirect(c, next)
    sendJson(c, { ok: true })
  })
  const path = '/api/spaces/:space/listener'
  r.on('GET', path, async c => sendJson(c, { agents: await listenerAgents((await chatMember(c)).org, c.url.searchParams.get('repo') ?? undefined) }))
  for (const action of ['take', 'direct', 'personal', 'start', 'delegate', 'finish', 'fail', 'heartbeat', 'offline', 'sessions', 'session-events', 'workspace', 'private-file']) {
    r.on('POST', path + '/' + action, c => listen(c, action))
  }
}
