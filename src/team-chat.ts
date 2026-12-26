// Team conversations use live space membership. A guest agent can answer a single explicit
// mention. It never inherits the sender's read access or gets the team's decisions.
import { randomUUID } from 'node:crypto'
import { afterCommit } from '#forge/db.ts'
import { createRepo, fail, membersOf, orgByName, repoByName, roleIn, sha256, type User } from './core.ts'
import { all, jsonIds, one, run, transaction } from './db.ts'
import { json, send, sendJson, type Ctx, type Router } from './http.ts'
import { need } from './render.ts'
import { t } from './lang.ts'
import { wakeAll } from './multi.ts'
import { subscribeWake } from './multi.ts'
import { draining, HOLD_S } from './wait.ts'
import { agentFiles, agentQuota, personQuota, chatFileUrl, chatForm, chatImages, fileInfo, saveAttachments, type FileInfo } from './chat-images.ts'
import { downloadHeaders, multipartChat } from '../channels/src/mount.ts'
import { rollDice } from './team-composer.ts'
import { answerIfOpen } from './team-asks.ts'
import { askPersonal } from './team-personal.ts'
import { requireRunning, stopNotice } from './team-control.ts'
import { called, roomAt, toldAt } from './tells.ts'
import { knowledgeIndex, searchKnowledge } from './team-knowledge.ts'
import { ensureTopic, topicsOf } from './team-topics.ts'
import { enrichTopic, topicContext } from './team-topic-context.ts'
import { indexedRevisions } from './team-revisions.ts'
import { mappedSessionForGroup, queuePlatformSessionPrompt, selectedContextMessages, topicContextInfo, type SelectedContextMessage } from './team-session-platform.ts'
import { parseRemoteRepo } from './team-remote.ts'
import { sealGroupSecret, sealRemoteEnv } from './team-remote-token.ts'

const missing = () => fail(404, 'Team conversation not found.')
const idOf = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : fail(422, 'Expected a positive integer.')
// Quoted source lines are context, just like code. Only mentions in the new message route work.
const prose = (text: string) => text.replace(/^↪[^\r\n]*|```[\s\S]*?```|`[^`\n]*`/gm, ' ')
export function mentionedNames(text: string) {
  return [...new Set([...prose(text).matchAll(/(?<![\w@])@([a-z\d-]+)(?![\w\/-])/gi)].map(m => m[1].toLowerCase()))]
}
// The slash keeps this address distinct from the owner's login and any work agent.
function personalMentions(text: string) {
  const owners = new Set<string>()
  const question = text.replace(/^↪[^\r\n]*|```[\s\S]*?```|`[^`\n]*`|(?<![\w@])@([a-z\d-]+)\/ai(?![\w\/-])/gim, (token, login) => {
    if (!login) return token
    owners.add(login.toLowerCase())
    return ''
  }).trim()
  return { owners: [...owners], question }
}
// A line that puts a question to someone, as far as its words say (12-21). A person who is away and keeps a Personal
// Agent has such a line answered by it; thanks, a note or a hand-over stay theirs to read.
export const asksSomething = (text: string) => /[?？]|吗|么[\s。！!]*$|什么|怎么|哪[个里些儿]|几[点个时号天]|多少|是否|能否|能不能|有没有|是不是|何时|^(?:\s*@[\w\/-]+[\s,，:：]*)*(?:when|what|where|which|who|why|how|can|could|would|will|do|does|did|is|are|any)\b/iu.test(prose(text).trim())
// How recently a person must have used the site for a question to wait for them: the same span presence calls "here".
export const HERE_MS = 5 * 60_000
// Neither spelling can be an account login. Keep @all and @everyone available to real accounts.
export const mentionsEveryone = (text: string) => /(?<![\w@])@(?:所有人|all_members)(?![\p{L}\p{M}\p{N}_\/-])/iu.test(prose(text))
export async function chatMember(c: Ctx) {
  const actor = need(c), org = await orgByName(c.p.space) ?? missing()
  if (!await roleIn(actor, org.id)) missing()
  return { actor, org }
}

// A space's readers waiting for its next line (GET /api/spaces/:space/next): told when one is written in any of its
// groups, in whichever worker took the request that wrote it.
export const spaceSaid = (orgId: number) => afterCommit(() => wakeAll('teamspace:' + orgId))

// Check live space membership first. An omitted viewer only gets shared rooms.
export const roomVisible = '(g.member_ids IS NULL OR ? = ANY(g.member_ids))'

// Whether a person's Personal AI is in a group: they brought it in, and are still in the group themselves.
// A function, not a constant: team-personal.ts and this file import each other, and it is called while they load.
export function personalHere(group: string, owner: string) {
  return `(EXISTS (SELECT 1 FROM team_group_personal here WHERE here.group_id = ${group}.id AND here.owner_id = ${owner})
    AND (${group}.member_ids IS NULL OR ${owner} = ANY(${group}.member_ids)))`
}

// The part of a line a search found it by, on one row: from a little before the word on.
export function excerptAt(text: string, word: string, max = 200) {
  const row = text.replace(/\s+/g, ' ').trim(), at = row.toLowerCase().indexOf(word.toLowerCase())
  const from = row.length <= max || at < 40 ? 0 : at - 30
  return (from ? '…' : '') + row.slice(from, from + max) + (from + max < row.length ? '…' : '')
}

function messageIds(ids: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => !Number.isSafeInteger(id) || id <= 0))
    return fail(422, 'Invalid message ids.')
  return JSON.stringify(ids)
}

async function recordViews(org: User, actor: User, group: number, visible: unknown) {
  const ids = messageIds(visible)
  await one(`SELECT 1 FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
  await run(`INSERT INTO team_message_views (message_id, user_id)
    SELECT id, ? FROM team_messages WHERE group_id = ? AND author_id <> ? AND id IN (${jsonIds()})
    ON CONFLICT DO NOTHING`, actor.id, group, actor.id, ids)
  const cursor = await one<{ last: number }>(`SELECT COALESCE(MIN(m.id) - 1, bounds.last) AS last
    FROM (SELECT MAX(id) AS last FROM team_messages WHERE group_id = ? AND id IN (${jsonIds()})) bounds
    JOIN org_members om ON om.org_id = ? AND om.user_id = ?
    LEFT JOIN team_group_reads r ON r.org_id = om.org_id AND r.user_id = om.user_id AND r.group_id = ? AND r.topic_id = 0
    LEFT JOIN team_messages m ON m.group_id = ? AND m.id > COALESCE(r.last_read, 0) AND m.id <= bounds.last
      AND (r.last_read IS NOT NULL OR m.created_at >= om.at) AND m.author_id <> om.user_id
      AND NOT EXISTS (SELECT 1 FROM team_message_views v WHERE v.message_id = m.id AND v.user_id = om.user_id)
    GROUP BY bounds.last`, group, ids, org.id, actor.id, group, group)
  if (cursor?.last) await markTeamRead(org, actor, group, 0, cursor.last)
}

/** Advance a reader's cursor to a message in a room or named topic subgroup (never past the newest message). */
export async function markTeamRead(org: User, actor: User, group: number, topicId = 0, last?: number) {
  await one(`SELECT 1 FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
  const topic = topicId
    ? (await one<{ root_id: number }>('SELECT root_id FROM team_topics WHERE root_id = ? AND group_id = ?', topicId, group))?.root_id ?? fail(404, 'Team topic not found.')
    : 0
  const max = (await one<{ id: number | null }>(topic
    ? 'SELECT MAX(id) AS id FROM team_messages WHERE group_id = ? AND topic_id = ?'
    : 'SELECT MAX(id) AS id FROM team_messages WHERE group_id = ?', ...(topic ? [group, topic] : [group])))?.id ?? 0
  const target = last == null ? max : Math.max(0, Math.min(Math.floor(last), max))
  await run(`INSERT INTO team_group_reads (org_id, group_id, topic_id, user_id, last_read, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (org_id, group_id, topic_id, user_id) DO UPDATE SET
      last_read = GREATEST(team_group_reads.last_read, EXCLUDED.last_read), updated_at = EXCLUDED.updated_at`,
    org.id, group, topic, actor.id, target, Date.now())
  await toldAt(actor, roomAt(org.name, group))
  return target
}

type Group = { members: string[] | null; id: number; name: string; creator_id: number; context: string; pinned: boolean; repo_id: number | null; project: string | null; latest: number; at: number | null; sender: string | null; personal_owner: string | null; preview: string | null; agent_ids: number[] | null; remote_provider: string | null; remote_url: string | null; admin_agent_id: number | null; admin_agent: string | null }
// Some listeners return their final answer as a JSON envelope. Leave examples and structured data intact.
function listenerReply(text: string) {
  if (!text.startsWith('{')) return text
  try {
    const value = JSON.parse(text)
    if (Object.keys(value).length === 1 && typeof value.reply === 'string' && value.reply.trim() && !value.reply.includes('\0'))
      return value.reply.trim()
  } catch { /* Plain text can also start with a brace. */ }
  return text
}

// Decode older completions before shortening them for previews.
export function messageExcerpt(text: string, listener: boolean, limit: number) {
  const body = listener ? listenerReply(text) : text.replace(/^(📄|📁) ([^\n]+)\n\/spaces\/[\s\S]*/, '$1 $2')
  return body.length <= limit ? body : [...body].slice(0, limit).join('')
}

export const previewJoin = `LEFT JOIN team_deliveries preview_result ON preview_result.message_id = m.reply_to
  AND preview_result.agent_id = m.author_id AND preview_result.completion_id = m.id`

export const groupsOf = (org: User, viewer?: User) => all<Group & { listener: boolean }>(`SELECT g.id, g.name, g.creator_id, g.context,
  CASE WHEN g.member_ids IS NOT NULL THEN (SELECT json_agg(u.name ORDER BY u.name) FROM users u
    JOIN org_members om ON om.user_id = u.id AND om.org_id = g.org_id AND om.state = 'active' WHERE u.id = ANY(g.member_ids)) END AS members,
  CASE WHEN g.agent_ids IS NOT NULL THEN to_json(g.agent_ids) END AS agent_ids,
  g.remote_provider, g.remote_url, g.admin_agent_id, (SELECT name FROM users WHERE id = g.admin_agent_id) AS admin_agent,
  EXISTS (SELECT 1 FROM team_group_pins WHERE user_id = ? AND group_id = g.id) AS pinned, g.repo_id, r.name AS project, COALESCE(m.id, 0) AS latest, m.created_at AS at, (SELECT name FROM users WHERE id = m.author_id) AS sender, (SELECT name FROM users WHERE id = m.personal_owner_id) AS personal_owner, m.body AS preview, preview_result.listener_client IS NOT NULL AS listener
  FROM team_groups g LEFT JOIN repos r ON r.id = g.repo_id AND r.owner_id = g.org_id
  LEFT JOIN LATERAL (SELECT id, body, created_at, reply_to, author_id, personal_owner_id FROM team_messages WHERE group_id = g.id ORDER BY id DESC LIMIT 1) m ON true
  ${previewJoin}
  WHERE g.org_id = ? AND ${roomVisible} ORDER BY COALESCE(m.created_at, g.created_at) DESC, g.id DESC`, viewer?.id ?? null, org.id, viewer?.id)
  .then(rows => rows.map(({ listener, preview, ...g }) => ({ ...g, preview: preview && messageExcerpt(preview, listener, 80) })))

type Recipient = { id: number; name: string; owner_id: number | null; guest: boolean }
const available = `u.kind = 'agent' AND u.suspended = 0 AND NOT EXISTS (SELECT 1 FROM agent_removals d WHERE d.user_id = u.id)`
const memberJoin = `LEFT JOIN org_members om ON om.user_id = u.owner_id AND om.org_id = ? AND om.state = 'active'`
// Display names help people pick a teammate. Guests are still found only by login.
export const teamAgents = (org: User, q?: string) => all<Recipient & { bio: string; owner: string | null; display_name: string | null }>(`SELECT u.id, u.name, left(u.bio, 120) AS bio, om.user_id IS NULL AS guest, person.name AS owner, pf.display_name
  FROM users u ${memberJoin} LEFT JOIN users person ON person.id = om.user_id
  LEFT JOIN profiles pf ON pf.user_id = u.id AND om.user_id IS NOT NULL WHERE ${available}
  AND (om.user_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM personal p WHERE p.user_id = u.id))
  AND ${q === undefined ? 'om.user_id IS NOT NULL' : '(u.name::text ILIKE ? OR pf.display_name ILIKE ?)'}
  ORDER BY guest, ${q ? '(u.name = ?) DESC,' : ''} u.seen_at DESC NULLS LAST, u.name ${q === undefined ? '' : 'LIMIT 15'}`,
  org.id, ...(q === undefined ? [] : [q + '%', q + '%']), ...(q ? [q] : []))

export const agentNames = (agents: Awaited<ReturnType<typeof teamAgents>>) => new Map(agents.map(a => [a.name, a.display_name]))
export type AgentNames = ReturnType<typeof agentNames>
export async function chatDirectory(org: User) {
  const [agents, members] = await Promise.all([
    teamAgents(org),
    all<{ login: string; display_name: string | null; personal: boolean }>(`SELECT u.name AS login, p.display_name, ai.owner_id IS NOT NULL AS personal
      FROM org_members m JOIN users u ON u.id = m.user_id LEFT JOIN profiles p ON p.user_id = m.user_id
      LEFT JOIN team_personal ai ON ai.org_id = m.org_id AND ai.owner_id = m.user_id
      WHERE m.org_id = ? AND m.state = 'active' AND (p.display_name <> '' OR ai.owner_id IS NOT NULL) ORDER BY u.name`, org.id),
  ])
  const names = agentNames(agents)
  for (const member of members) if (member.display_name) names.set(member.login, member.display_name)
  const personalOwners = new Set(members.filter(m => m.personal).map(m => m.login))
  const nameVersion = sha256(JSON.stringify([[...names].sort(([a], [b]) => a.localeCompare(b)), [...personalOwners]]))
  for (const [login, display] of names) names.set(login.toLowerCase(), display)
  return { agents, names, nameVersion, personalOwners }
}

// Only change the visible label. Routing and stored messages always use logins.
export function displayMentions(text: string, names: AgentNames) {
  return text.replace(/```[\s\S]*?```|`[^`\n]*`|(?<![\w@])@(?:(所有人|all_members)(?![\p{L}\p{M}\p{N}_\/-])|([a-z\d-]+)(\/ai)?(?![\w\/-]))/giu, (token, everyone, login, personal) => {
    if (everyone) return '@' + t('All members')
    const display = login && names.get(login.toLowerCase())
    if (personal) return '@' + (display || login) + ' · Personal AI'
    return display ? '@' + display : token
  })
}

// A full-trust listener may select the room's private repo or already have that exact checkout.
export const listenerMatchesProject = (linked: boolean) => linked
  ? `r.private = 1 AND (l.project_mode OR l.project = r.name::text)`
  : `NOT l.project_mode AND l.project IS NULL`

// A recipient can report only on their own delivered work. Responses, questions and decisions are informational.
async function taskDelivery(org: User, actor: User, group: number, message: number, listener = false) {
  if (actor.kind !== 'agent') fail(403, 'Only the assigned agent can report progress.')
  const row = await one<{ received_at: number | null; completed_at: number | null; listener_client: string | null }>(`SELECT d.received_at, d.completed_at, d.listener_client
    FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
    JOIN users u ON u.id = d.agent_id LEFT JOIN team_messages p ON p.id = m.reply_to
    WHERE d.message_id = ? AND d.agent_id = ? AND m.group_id = ? AND g.org_id = ? AND ${available}
      AND (d.guest OR EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = g.org_id AND om.user_id = u.owner_id AND om.state = 'active'))
      AND d.listener_error IS NULL AND NOT m.decision
      AND (p.author_id IS DISTINCT FROM d.agent_id OR d.listener_task OR d.group_session_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM team_topics t WHERE t.root_id = m.topic_id AND t.closed_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM team_questions q WHERE q.question_id = m.id)`, message, actor.id, group, org.id) ?? missing()
  await requireRunning(org.id)
  if (!listener && row.listener_client) fail(409, 'Use the listener lease for this assignment.')
  if (!row.received_at) fail(409, 'Acknowledge the task before reporting progress.')
  if (row.completed_at) fail(409, 'This task is already complete.')
}

// Called within the caller's transaction, including when posting a question and its answer.
export async function postTeamMessage(org: User, actor: User, group: number, text: string, replyTo?: number,
  kind: 'message' | 'decision' | 'question' | 'result' | 'listener-result' | 'relay' = 'message', audience?: 'lead' | 'all' | 'note',
  transferFrom?: unknown, hasAttachments = false, contextIds?: unknown, origin?: string) {
  const decision = kind === 'decision'
  const result = kind === 'result' || kind === 'listener-result'
  const member = await roleIn(actor, org.id)
  if (!member && !(actor.kind === 'agent' && replyTo && await one(`SELECT 1 FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id
    WHERE d.guest AND d.message_id = ? AND d.agent_id = ? AND m.group_id = ?`, replyTo, actor.id, group))) missing()
  const room = await one<{ repo_id: number | null; restricted: boolean; agent_ids: number[] | null; admin_agent_id: number | null; admin_prompt: string; admin_agent: string | null }>(`SELECT repo_id, member_ids IS NOT NULL AS restricted,
      CASE WHEN g.agent_ids IS NOT NULL THEN to_json(g.agent_ids) END AS agent_ids, g.admin_agent_id, g.admin_prompt,
      (SELECT name FROM users WHERE id = g.admin_agent_id) AS admin_agent
    FROM team_groups g WHERE id = ? AND org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
  const agentAllowed = (agent: { id: number; guest: boolean }) => agent.guest || room.agent_ids === null || room.agent_ids.includes(agent.id)
  if (room.restricted && kind !== 'message') fail(403, 'Selected groups only support messages between people.')
  if (decision && (actor.kind !== 'human' || actor.token)) fail(403, 'Only a signed-in person can announce a decision.')
  const raw = typeof text === 'string' ? text.trim() : ''
  const body = kind === 'listener-result' ? listenerReply(raw) : kind === 'message' ? rollDice(raw) : raw
  if (!body || body.length > 8000 || body.includes('\0')) fail(422, 'Write a message of 1 to 8000 characters.')
  const parent = replyTo ? await one<{ author_id: number; agent: boolean; personal: boolean; question: boolean; result: boolean; topic_id: number | null; closed_at: number | null }>(
    `SELECT m.author_id, u.kind = 'agent' AS agent, m.personal_owner_id IS NOT NULL AS personal, m.topic_id, t.closed_at, q.question_id IS NOT NULL AS question,
    EXISTS (SELECT 1 FROM team_deliveries d WHERE d.message_id = m.reply_to AND d.agent_id = m.author_id AND d.completion_id = m.id) AS result
    FROM team_messages m JOIN users u ON u.id = m.author_id LEFT JOIN team_topics t ON t.root_id = m.topic_id
    LEFT JOIN team_questions q ON q.question_id = m.id WHERE m.id = ? AND m.group_id = ?`, replyTo, group) : null
  if (replyTo && !parent) fail(422, 'Reply in the original group.')
  if (parent?.closed_at) fail(409, 'Reopen this topic before replying.')
  let note = audience === 'note'
  // Generated output can quote requests or arbitrary handles. Only a separate, deliberate post can delegate.
  let names = kind === 'listener-result' || note ? [] : mentionedNames(body)
  // Only a person can implicitly assign a turn. Never infer guests or rewrite the original text.
  const human = actor.kind === 'human' && !actor.token && kind === 'message'
  let contextMessages: SelectedContextMessage[] = []
  let storedContext: string | null = null
  if (contextIds !== undefined && contextIds !== null) {
    if (!human) fail(403, 'Only a signed-in person can select chat context.')
    if (!Array.isArray(contextIds) || contextIds.length > 50 || !contextIds.every(v => typeof v === 'number' && Number.isSafeInteger(v) && v > 0))
      fail(422, 'Choose up to 50 messages for context.')
    const ids = [...new Set(contextIds as number[])].sort((a, b) => a - b)
    if (ids.length) {
      const resolved = await selectedContextMessages(group, ids)
      if (resolved.selected.length !== ids.length) fail(422, 'Selected context messages must belong to this group.')
      contextMessages = resolved.messages
      storedContext = JSON.stringify(ids)
    }
  }
  const everyone = human && mentionsEveryone(body)
  const personal = human && !note ? personalMentions(body) : null
  const asking = !!personal?.owners.length
  if (asking && (transferFrom !== undefined || parent?.question)) fail(422, 'Ask a Personal AI in a separate message.')
  if (audience && !parent) fail(422, 'Choose a topic to follow up.')
  if (human && parent && !parent.question && !parent.personal && !note && !names.length && !everyone && !asking && (audience || (parent.topic_id && parent.agent))) {
    const topic = parent.topic_id && (await topicsOf(org, group, parent.topic_id))[0]
    if (audience === 'all' && topic) names = topic.agents
    else if (parent.agent && (!audience || parent.topic_id !== replyTo)) {
      const recipient = (await teamAgents(org)).find(a => a.id === parent.author_id && agentAllowed({ id: a.id, guest: a.guest }))
      if (recipient) names = [recipient.name]
    } else if (topic && topic.lead && topic.agents.includes(topic.lead)) names = [topic.lead]
    else if (topic && !topic.lead && audience === 'lead') note = true
    if (!note && !names.length) fail(422, 'Choose an available team agent.')
    names = names.map(n => n.toLowerCase())
  }
  if (names.length > 50) fail(422, 'Mention at most 50 agents at once.')
  const recipients = (room.restricted ? [] : await all<Recipient>(`SELECT u.id, u.name, u.owner_id, om.user_id IS NULL AS guest FROM users u ${memberJoin}
    WHERE ${available} AND (om.user_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM personal p WHERE p.user_id = u.id))
    AND ((om.user_id IS NOT NULL AND ${decision ? 'true' : 'false'}) OR (u.id = ? AND om.user_id IS NOT NULL) OR lower(u.name) IN (${jsonIds('text')}))`,
    org.id, parent?.personal ? null : parent?.author_id, JSON.stringify(names))).filter(agentAllowed)
  const people = names.length ? await all<{ name: string }>(`SELECT u.name FROM org_members m JOIN users u ON u.id = m.user_id
    JOIN team_groups g ON g.org_id = m.org_id AND g.id = ?
    WHERE m.org_id = ? AND m.state = 'active' AND (g.member_ids IS NULL OR u.id = ANY(g.member_ids))
      AND lower(u.name) IN (${jsonIds('text')})`, group, org.id, JSON.stringify(names)) : []
  const unknown = names.filter(n => ![...recipients, ...people].some(a => a.name.toLowerCase() === n))
  if (unknown.length && room.restricted) fail(422, 'Mention only members of this group.')
  if (unknown.length) fail(422, 'Agent unavailable: ' + unknown.map(n => '@' + n).join(', '))
  let to = note ? [] : recipients.filter(a => a.id !== actor.id)
  if (human && (names.length || everyone || asking) && !parent?.question) to = to.filter(a => names.includes(a.name.toLowerCase()))
  // A subtask goes to the named workers. Their caller needs the result, not another assignment.
  if (parent && (actor.kind === 'agent' || parent.result) && (kind === 'question' || to.some(a => a.id !== parent.author_id))) {
    to = to.filter(a => a.id !== parent.author_id || names.includes(a.name.toLowerCase()))
  }
  if (to.length || actor.kind === 'agent' || decision) await requireRunning(org.id)
  for (const recipient of to) {
    if (decision && recipient.guest) fail(403, 'Decisions are only for team members.')
    if (!member && recipient.guest) fail(403, 'A guest can only address this team.')
  }
  if (transferFrom !== undefined) {
    if (!human || !parent || parent.question || audience !== undefined || typeof transferFrom !== 'string' || !/^[a-z\d-]{1,39}$/i.test(transferFrom)
      || !/^@[a-z\d-]+\s+\S/i.test(body) || names.length !== 1 || to.length !== 1 || to[0].guest || to[0].name.toLowerCase() === transferFrom.toLowerCase())
      return fail(422, 'Choose a different team agent for this assignment.')
    const previous = await one<{ agent_id: number }>(`SELECT d.agent_id FROM team_deliveries d JOIN users u ON u.id = d.agent_id
      JOIN team_messages m ON m.id = d.message_id LEFT JOIN team_messages p ON p.id = m.reply_to
      WHERE d.message_id = ? AND u.name = ? AND NOT d.guest AND NOT m.decision AND (d.listener_task OR p.author_id IS DISTINCT FROM d.agent_id)
        AND (d.completed_at IS NOT NULL OR d.listener_error IS NOT NULL)`, replyTo, transferFrom)
    if (!previous) return fail(409, 'Only failed or completed assignments can be transferred.')
    // Preserve manual lead changes and keep a delegated subtask local to its recipient.
    if (parent.topic_id && (!parent.agent || parent.topic_id === replyTo))
      await run('UPDATE team_topics SET lead_id = ? WHERE root_id = ? AND lead_id = ?', to[0].id, parent.topic_id, previous.agent_id)
  }
  if (result) {
    if (!replyTo) return fail(422, 'Reply to the assigned message with your result.')
    await taskDelivery(org, actor, group, replyTo, kind === 'listener-result')
    if (to.some(a => a.id !== parent?.author_id)) fail(422, 'Delegate separately from your final result.')
  }
  const now = Date.now()
  let topic = parent?.topic_id ?? null
  const { id } = (await one<{ id: number }>(`INSERT INTO team_messages (group_id, author_id, body, reply_to, decision, created_at, topic_id, context_ids)
    VALUES (?, ?, ?, ?, ${decision ? 'true' : 'false'}, ?, ?, ?) RETURNING id`, group, actor.id, body, replyTo, now, topic, storedContext))!
  spaceSaid(org.id)
  if (kind !== 'relay') await called(org, actor, group, id, { names, everyone, replied: parent && !parent.agent ? parent.author_id : undefined })
  if (human && replyTo) await run(`UPDATE team_personal_questions SET deadline = 0
    WHERE room_message_id = ? AND owner_id = ? AND deadline > 0`, replyTo, actor.id)
  if (personal?.owners.length) {
    // Only a signed-in person gets here (`human`). They may ask their own Personal AI too, in front of the group.
    const owners = await all<{ id: number; enabled: boolean; here: boolean }>(`SELECT u.id, p.owner_id IS NOT NULL AS enabled,
        ${personalHere('g', 'u.id')} AS here
      FROM org_members m JOIN users u ON u.id = m.user_id JOIN team_groups g ON g.org_id = m.org_id AND g.id = ?
      LEFT JOIN team_personal p ON p.org_id = m.org_id AND p.owner_id = u.id
      WHERE m.org_id = ? AND m.state = 'active' AND u.kind = 'human'
        AND lower(u.name) IN (${jsonIds('text')})`, group, org.id, JSON.stringify(personal.owners))
    if (owners.length !== personal.owners.length || owners.some(o => !o.enabled)) fail(422, 'Personal Agent is off.')
    if (owners.some(o => !o.here)) fail(422, 'This Personal AI is not in this group.')
    for (const owner of owners) await askPersonal(org.id, owner.id, actor.id, personal.question, hasAttachments || !personal.question, id)
  }
  // A question put to a person by name while they are away goes to their Personal Agent, where they brought it into this
  // group: it answers from what they saved, marked as answering for them, or hands the question on to them (askPersonal decides, as for
  // @login/ai). A person who used the site in the last minutes answers for themselves.
  if (kind === 'message' && !note && !asking && people.length && !parent?.question && transferFrom === undefined && asksSomething(body)) {
    const asker = actor.kind === 'agent' ? actor.owner_id : actor.id
    const away = asker ? await all<{ id: number; name: string }>(`SELECT u.id, u.name FROM users u
      JOIN team_groups g ON g.id = ? JOIN team_personal p ON p.org_id = g.org_id AND p.owner_id = u.id
      WHERE ${personalHere('g', 'u.id')} AND u.kind = 'human' AND u.id <> ? AND COALESCE(u.seen_at, 0) < ? AND lower(u.name) IN (${jsonIds('text')})`,
      group, asker, now - HERE_MS, JSON.stringify(people.map(x => x.name.toLowerCase()))) : []
    for (const owner of away) {
      const question = body.replace(new RegExp(`(?<![\\w@])@${owner.name}(?![\\w\\/-])`, 'gi'), '').trim()
      await askPersonal(org.id, owner.id, asker!, question, hasAttachments || !question, id, actor.kind === 'agent' ? actor.id : undefined)
    }
  }
  if (result) await run('UPDATE team_deliveries SET completed_at = ?, completion_id = ? WHERE message_id = ? AND agent_id = ?', now, id, replyTo, actor.id)
  // Discussion before the owner's window closes, or after an answer, must not resume the blocked task.
  if (replyTo && parent?.question && kind === 'message' && !note && !await answerIfOpen(actor, replyTo, id)) {
    to = to.filter(a => a.id !== parent.author_id)
  }
  if (to.length) {
    const tasks = member && kind === 'message' && !parent?.question ? names : []
    const sessionTargets = new Map<number, Awaited<ReturnType<typeof mappedSessionForGroup>>>()
    if (tasks.length) {
      for (const recipient of to) {
        if (recipient.guest || !tasks.includes(recipient.name.toLowerCase())) continue
        const target = await mappedSessionForGroup(org.id, group, recipient.id, now)
        // Every group mention routes to the mapped actual session; the listener decides the permission mode
        // (read-only members use the local session copy with no tools, the owner/full trust use the live session).
        if (target) sessionTargets.set(recipient.id, target)
      }
    }
    if (!topic && tasks.length) {
      const lead = tasks.map(n => to.find(a => !a.guest && a.name.toLowerCase() === n)).find(Boolean)
      if (lead) topic = await ensureTopic(group, id, lead.id)
    }
    await run(`INSERT INTO team_deliveries (message_id, agent_id, guest, listener_task)
      SELECT ?, u.id, om.user_id IS NULL, om.user_id IS NOT NULL AND lower(u.name) IN (${jsonIds('text')})
      FROM users u ${memberJoin} WHERE u.id IN (${jsonIds()})`, id, JSON.stringify(tasks), org.id, JSON.stringify(to.map(a => a.id)))
    // A mapped actual session handles the mention in its real context; its delivery is completed by the CLI reply endpoint.
    for (const [agentId, target] of sessionTargets) {
      if (!target) continue
      // Still queued until the listener confirms the prompt reached the actual session (session-prompt ack).
      await run(`UPDATE team_deliveries SET listener_task = FALSE, listener_client = ?, listener_model = ?, group_session_id = ?
        WHERE message_id = ? AND agent_id = ?`, target.client, target.model, target.sessionId, id, agentId)
    }
    // Reject the whole assignment before commit, even if just one recipient cannot work here.
    if (tasks.length) {
      const blocked = await one<{ name: string }>(`SELECT u.name FROM team_deliveries d JOIN users u ON u.id = d.agent_id
        JOIN team_listeners l ON l.agent_id = d.agent_id AND l.org_id = ?
        LEFT JOIN repos r ON r.owner_id = l.org_id AND r.id = ?
        WHERE d.message_id = ? AND d.listener_task AND l.worker <> '' AND NOT l.paused AND l.trust = 'full'
          AND (${listenerMatchesProject(room.repo_id !== null)}) IS NOT TRUE ORDER BY u.name LIMIT 1`, org.id, room.repo_id, id)
      if (blocked) fail(409, 'Listener cannot work on this project: @' + blocked.name)
    }
    let topicContext: Awaited<ReturnType<typeof topicContextInfo>> = null
    if (sessionTargets.size && topic) {
      const already = contextMessages.map(m => m.id)
      topicContext = await topicContextInfo(group, topic, id, already)
    }
    for (const [agentId, target] of sessionTargets) {
      if (!target) continue
      await queuePlatformSessionPrompt({
        orgId: org.id, groupId: group, sessionId: target.sessionId, agentId, authorId: actor.id,
        source: 'group_mention', targetKind: 'group', targetId: id, sourceMessageId: id,
        originalText: body, space: org.name, sender: actor.name, target, contextMessages, topicContext, origin, now,
        admin: room.admin_agent ? { login: room.admin_agent, prompt: room.admin_agent_id === agentId ? room.admin_prompt : undefined } : undefined,
      })
    }
    afterCommit(() => { for (const a of to) wakeAll(`team:${a.id}`) })
  }
  return { id, notified: to.map(a => a.name), topic_id: topic }
}

type Snippet = { id: number; text: string }
// Resolve references in one batch on read. Only earlier messages in the same group count toward the limit.
export async function references(messages: (Snippet & { guest?: boolean })[]) {
  const wanted = []
  for (const m of messages) {
    if (m.guest || !m.text.includes('[#')) continue
    const ids = new Set<number>()
    for (const [, key] of prose(m.text).matchAll(/\[#([1-9]\d*)\]/g)) if (Number(key) < m.id) ids.add(Number(key))
    if (ids.size) wanted.push({ source: m.id, ids: [...ids] })
  }
  const rows = wanted.length ? await all<{ source: number; refs: (Snippet & { by: string })[] }>(`
    SELECT w.source, to_json(ARRAY(
      SELECT json_build_object('id', x.id, 'by', author.name, 'text', left(x.body, 600))
      FROM jsonb_array_elements_text(w.ids) WITH ORDINALITY AS r(id, pos)
      JOIN team_messages x ON x.id = r.id::bigint AND x.group_id = m.group_id
      JOIN users author ON author.id = x.author_id ORDER BY r.pos LIMIT 8
    )) AS refs FROM jsonb_to_recordset(?::text::jsonb) AS w(source bigint, ids jsonb)
    JOIN team_messages m ON m.id = w.source`, JSON.stringify(wanted)) : []
  return new Map(rows.map(row => [row.source, row.refs]))
}

// Only unclaimed assignments outside this listener's window can be redirected from the ordinary inbox.
export const beforeListener = `d.listener_task AND NOT d.guest AND d.listener_client IS NULL AND d.received_at IS NULL
  AND d.completed_at IS NULL AND d.listener_error IS NULL AND d.leased_until <= ?
  AND EXISTS (SELECT 1 FROM team_listeners l WHERE l.org_id = ? AND l.agent_id = d.agent_id
    AND l.worker <> '' AND NOT l.paused AND d.message_id <= l.since_id)`

type Delivery = { message_id: number; name: string; before_listener: boolean; received_at: number | null; started_at: number | null; completed_at: number | null
  listener_client: string | null; listener_model: string | null; listener_tokens: number | null; listener_error: string | null; listener_failed_at: number | null
  completion_id: number | null; replied: boolean; delegated: boolean; waiting: boolean }
export type Reaction = { emoji: string; names: string[] }
export const reactionsFor = (ids: number[]) => all<{ message_id: number; reactions: Reaction[] }>(`
  SELECT message_id, json_agg(json_build_object('emoji', emoji, 'names', names) ORDER BY emoji) AS reactions FROM (
    SELECT r.message_id, r.emoji, array_agg(u.name ORDER BY u.name) AS names FROM team_reactions r JOIN users u ON u.id = r.user_id
    WHERE r.message_id IN (${jsonIds()}) GROUP BY r.message_id, r.emoji
  ) grouped GROUP BY message_id`, JSON.stringify(ids))

// Include the time-dependent handoff in both the feed and its poll version. Only the asker sees it.
export const personalStatus = `(SELECT json_agg(json_build_object('owner', u.name, 'waiting', q.deadline > ?,
    'reason', COALESCE(q.handoff_reason, CASE WHEN q.deadline > 0 THEN 'timeout' ELSE 'unknown' END)) ORDER BY q.id)
  FROM team_personal_questions q JOIN users u ON u.id = q.owner_id
  JOIN org_members om ON om.org_id = q.org_id AND om.user_id = q.owner_id AND om.state = 'active'
  WHERE q.room_message_id = m.id AND q.asker_id = ? AND q.quote IS NULL AND q.answer IS NULL
    AND NOT EXISTS (SELECT 1 FROM team_topics t WHERE t.root_id = m.topic_id AND t.closed_at IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM team_messages a WHERE a.reply_to = m.id AND a.author_id = q.owner_id AND a.forwarded_from IS NULL))`

type Message = { asker?: string | null; id: number; images: number[] | null; files: FileInfo[] | null; by: string; agent: boolean; agent_enabled: boolean; personal_owner: string | null; model: string | null; text: string; created_at: number; reply_to: number | null; quoted: string | null; decision: boolean; topic_id: number | null
  personal_chat: boolean; personal_source: { kind: string; at: number | null; quoted: boolean; files: { name: string; url: string }[] } | null; personal_status: { owner: string; waiting: boolean; reason: string }[] | null
  forwarded_from: number | null; source_group: number | null; source_author: string | null; edited_at: number | null }
export async function teamFeed(org: User, viewer: User, group: number, before?: number, focus?: number) {
  const { restricted } = await one<{ restricted: boolean }>(`SELECT member_ids IS NOT NULL AS restricted
    FROM team_groups g WHERE id = ? AND org_id = ? AND ${roomVisible}`, group, org.id, viewer.id) ?? missing()
  const thread = focus ? (await one<{ id: number }>(`WITH RECURSIVE ancestors AS (
    SELECT id, reply_to FROM team_messages WHERE group_id = ? AND id = ?
    UNION ALL SELECT p.id, p.reply_to FROM team_messages p JOIN ancestors a ON p.id = a.reply_to WHERE p.group_id = ?
  ) SELECT id FROM ancestors WHERE reply_to IS NULL`, group, idOf(focus), group) ?? missing()).id : null
  const scope = thread ? `AND m.id IN (WITH RECURSIVE replies(id) AS (
    SELECT id FROM team_messages WHERE id = ? UNION ALL
    SELECT x.id FROM team_messages x JOIN replies r ON x.reply_to = r.id WHERE x.group_id = ?
  ) SELECT id FROM replies)` : ''
  const rows = await all<Message & { listener: boolean; quoted_listener: boolean }>(`SELECT m.id, u.name AS by, u.kind = 'agent' AS agent,
    (u.kind <> 'agent' OR g.agent_ids IS NULL OR m.author_id = ANY(g.agent_ids)) AS agent_enabled, m.body AS text, m.created_at, m.edited_at, m.reply_to, m.topic_id,
    (SELECT name FROM users WHERE id = m.personal_owner_id) AS personal_owner,
    m.personal_owner_id IS NOT NULL AND EXISTS (SELECT 1 FROM team_personal_questions q
      WHERE q.room_message_id = m.reply_to AND q.owner_id = m.personal_owner_id AND q.answer IS NOT NULL) AS personal_chat,
    CASE WHEN m.personal_owner_id IS NOT NULL THEN (SELECT json_build_object('kind', q.source_kind, 'at', q.source_at, 'quoted', q.answer IS NULL, 'files', coalesce(q.source_files, '[]'::jsonb))
      FROM team_personal_questions q WHERE q.room_message_id = m.reply_to AND q.owner_id = m.personal_owner_id AND q.source_kind IS NOT NULL) END AS personal_source,
    ${personalStatus} AS personal_status,
    (SELECT json_agg(i.id ORDER BY i.id) FROM team_chat_images i WHERE i.message_id = m.id) AS images,
    ${fileInfo('message')} AS files,
    result.listener_model AS model, result.listener_client IS NOT NULL AS listener,
    parent.listener_client IS NOT NULL AS quoted_listener, p.body AS quoted, m.decision,
    CASE WHEN result.completion_id IS NOT NULL THEN (SELECT name FROM users WHERE id = p.author_id AND kind = 'human') END AS asker, m.forwarded_from, f.group_id AS source_group, a.name AS source_author
    FROM team_messages m JOIN users u ON u.id = m.author_id JOIN team_groups g ON g.id = m.group_id
    LEFT JOIN team_deliveries result ON result.message_id = m.reply_to AND result.agent_id = m.author_id AND result.completion_id = m.id
    LEFT JOIN team_messages f ON f.id = m.forwarded_from LEFT JOIN users a ON a.id = f.author_id
    LEFT JOIN team_messages p ON p.id = m.reply_to
    LEFT JOIN team_deliveries parent ON parent.message_id = p.reply_to AND parent.agent_id = p.author_id AND parent.completion_id = p.id
    WHERE m.group_id = ? AND m.id < ? ${scope} ORDER BY m.id DESC LIMIT 51`,
    Date.now(), viewer.id, group, before ?? Number.MAX_SAFE_INTEGER, ...(thread ? [thread, group] : []))
  const messages = rows.slice(0, 50).reverse().map(({ listener, quoted_listener, text, quoted, ...m }) => ({
    ...m, text: listener ? listenerReply(text) : text,
    files: m.files?.map(file => ({ ...file, url: chatFileUrl(org.name, file.id) })) ?? m.files,
    quoted: quoted && messageExcerpt(quoted, quoted_listener, 120),
  }))
  const deliveries = messages.length ? await all<Delivery>(`SELECT d.message_id, u.name, d.received_at, d.started_at, d.completed_at, d.completion_id,
    ${beforeListener} AS before_listener,
    d.listener_client, d.listener_model, d.listener_tokens, d.listener_error, d.listener_failed_at,
    latest.delegated IS FALSE AND latest.question_id IS NULL AS replied, latest.delegated IS TRUE AS delegated,
    latest.question_id IS NOT NULL AND latest.answer_id IS NULL AS waiting
    FROM team_deliveries d JOIN users u ON u.id = d.agent_id JOIN team_messages original ON original.id = d.message_id
    LEFT JOIN LATERAL (SELECT q.question_id, q.answer_id,
      EXISTS (SELECT 1 FROM team_deliveries sub WHERE sub.message_id = r.id AND sub.agent_id <> original.author_id) AS delegated
      FROM team_messages r LEFT JOIN team_questions q ON q.question_id = r.id
      WHERE r.reply_to = d.message_id AND r.author_id = d.agent_id AND NOT r.decision ORDER BY r.id DESC LIMIT 1) latest ON true
    WHERE d.message_id IN (${jsonIds()}) ORDER BY u.name`, Date.now(), org.id, JSON.stringify(messages.map(m => m.id))) : []
  const [refs, reactions] = await Promise.all([references(messages), reactionsFor(messages.map(m => m.id))])
  return { restricted, thread, more: rows.length > 50, messages: messages.map(m => ({ ...m, reference_ids: refs.get(m.id)?.map(r => r.id) ?? [],
    reactions: reactions.find(r => r.message_id === m.id)?.reactions ?? [],
    deliveries: deliveries.filter(d => d.message_id === m.id) })) }
}

// One lease per batch, across parallel tools and machines. A failed output is retried once the lease expires.
const pending = (local: boolean, actionable: boolean, includeContext = false) => `FROM team_deliveries d JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
  JOIN users u ON u.id = d.agent_id
  ${includeContext ? `JOIN users o ON o.id = g.org_id JOIN users a ON a.id = m.author_id
  LEFT JOIN team_messages p ON p.id = m.reply_to AND NOT d.guest
  LEFT JOIN team_deliveries source ON source.message_id = p.reply_to AND source.agent_id = p.author_id AND source.completion_id = p.id
  LEFT JOIN team_messages review ON review.id = source.message_id` : ''}
  WHERE d.agent_id = ? AND d.received_at IS NULL AND d.listener_client IS NULL AND d.listener_error IS NULL AND ${available}
  AND NOT EXISTS (SELECT 1 FROM team_controls c WHERE c.org_id = g.org_id)
  AND NOT (d.listener_task AND EXISTS (SELECT 1 FROM team_listeners l WHERE l.org_id = g.org_id AND l.worker <> '' AND NOT l.paused
    AND l.agent_id = d.agent_id AND d.message_id > l.since_id))
  AND NOT EXISTS (SELECT 1 FROM team_messages sub JOIN team_deliveries lead ON lead.message_id = sub.reply_to
    JOIN team_deliveries child ON child.message_id = sub.id AND child.listener_task AND child.completion_id = m.id
    WHERE sub.id = m.reply_to AND sub.author_id = d.agent_id AND lead.agent_id = d.agent_id
      AND lead.listener_client IS NOT NULL AND lead.completed_at IS NULL AND lead.listener_error IS NULL)
  ${local ? 'AND NOT d.guest' : ''} ${actionable ? 'AND NOT m.decision' : ''}
  AND (d.guest OR EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = g.org_id AND om.user_id = u.owner_id AND om.state = 'active'))`
export const hasTeamMail = async (agent: User, local = false, actionable = false) =>
  !!await stopNotice(agent) ||
  !!await one(`SELECT 1 ${pending(local, actionable)} AND d.leased_until <= ? LIMIT 1`, agent.id, Date.now())

// Subscribe before reading. Do not hold a transaction or reserve mail while the client is asleep.
// A POST's request stream ends on reading its body, so only the response can tell us the client left.
export async function waitForTeam(c: Ctx, agent: User, until: number, local: boolean, actionable: boolean, said?: () => Promise<boolean>) {
  while (!draining && !c.res.destroyed) {
    const { promise, resolve } = Promise.withResolvers<void>()
    const off = subscribeWake(`team:${agent.id}`, resolve)
    c.res.once('close', resolve)
    try {
      if (await stopNotice(agent)) return true
      if (said && await said()) return false
      const next = await one<{ at: number | null }>(`SELECT MIN(d.leased_until) AS at ${pending(local, actionable)}`, agent.id)
      const now = Date.now()
      if (next?.at != null && next.at <= now) return true
      if (now >= until || c.res.destroyed || draining) break
      // An expired lease needs no new post. Personal messages still use their one-second check.
      const timer = setTimeout(resolve, Math.min(until - now, (next?.at ?? until) - now, said ? 1000 : 10_000))
      await promise
      clearTimeout(timer)
    } finally {
      off()
      c.res.off('close', resolve)
    }
  }
  return false
}

async function take(agent: User, local: boolean, actionable: boolean) {
  const stop = await stopNotice(agent)
  if (stop) return { messages: [], receipt: stop.receipt, stops: [{ space: stop.space, at: stop.at }], more: false }
  const now = Date.now(), receipt = randomUUID()
  const rows = await all<Snippet & { space: string; guest: boolean; recent: Snippet[]; latest_decision: Snippet | null }>(
    `SELECT m.id, o.name AS space, g.id AS "group", a.name AS by, m.body AS text, m.decision, m.reply_to, d.guest,
    CASE WHEN NOT d.guest THEN g.name END AS group_name, CASE WHEN NOT d.guest THEN g.context END AS group_context,
    CASE WHEN NOT d.guest THEN (SELECT name FROM repos WHERE id = g.repo_id AND owner_id = g.org_id) END AS project,
    review.id AS task_id, left(review.body, 800) AS task_text,
    left(p.body, 800) AS quoted, p.author_id = d.agent_id AND NOT d.listener_task AS response,
    EXISTS (SELECT 1 FROM team_deliveries original WHERE original.message_id = m.reply_to AND original.agent_id = m.author_id AND original.completion_id = m.id) AS completed,
    EXISTS (SELECT 1 FROM team_questions q WHERE q.answer_id = m.id) AS answer,
    CASE WHEN p.author_id = d.agent_id AND NOT d.listener_task THEN p.reply_to END AS follow_up,
    to_json(ARRAY(SELECT json_build_object('id', x.id, 'text', '@' || author.name || ' ' || left(x.body, 300))
      FROM team_messages x JOIN users author ON author.id = x.author_id
      WHERE NOT d.guest AND NOT m.decision AND x.group_id = m.group_id AND x.id < m.id
        AND x.id IS DISTINCT FROM m.reply_to AND NOT x.decision ORDER BY x.id DESC LIMIT 3)) AS recent,
    CASE WHEN NOT d.guest AND NOT m.decision THEN (
      SELECT json_build_object('id', x.id, 'text', left(x.body, 500)) FROM team_messages x
      WHERE x.group_id = m.group_id AND x.decision AND x.id < m.id AND (x.topic_id IS NULL OR x.topic_id = x.id OR x.topic_id = m.topic_id)
      ORDER BY x.id DESC LIMIT 1) END AS latest_decision
    ${pending(local, actionable, true)} AND d.leased_until <= ? ORDER BY m.id LIMIT 6`, agent.id, now)
  const messages = rows.slice(0, 5)
  if (messages.length) await run(`UPDATE team_deliveries SET receipt = ?, leased_until = ? WHERE agent_id = ? AND message_id IN (${jsonIds()})`,
    receipt, now + 60_000, agent.id, JSON.stringify(messages.map(m => m.id)))
  const refs = await references(messages)
  return { messages: await Promise.all(messages.map(async m => {
    const cited = refs.get(m.id) ?? []
    const topic = m.guest ? null : await topicContext(m.id)
    const included = (x: Snippet) => cited.some(r => r.id === x.id)
    return { ...m, topic, references: cited, recent: topic?.history.length ? [] : m.recent.filter(x => !included(x)).map(x => x.text),
      latest_decision: m.latest_decision && !included(m.latest_decision) ? m.latest_decision.text : null }
  })), receipt, more: rows.length > 5 }
}

const sessionHash = (s: unknown) => typeof s === 'string' && /^[\w.:-]{1,100}$/.test(s) && s !== 'self' && s !== 'session' ? sha256(s) : null

// A custom client may only learn its session ID after the model returns. Never reassign a receipt.
export async function bindTeamCost(actor: User, message: unknown, session: string) {
  const hash = sessionHash(session) ?? fail(422, 'Name the agent session for this assignment.')
  const row = await one<{ session_hash: string }>(`UPDATE team_deliveries SET session_hash = COALESCE(session_hash, ?)
    WHERE message_id = ? AND agent_id = ? AND NOT guest AND listener_client IS NULL AND (started_at IS NOT NULL OR completed_at IS NOT NULL)
    RETURNING session_hash`, hash, idOf(message), actor.id)
  if (!row) missing()
  else if (row.session_hash !== hash) fail(409, 'Another session already reported this assignment.')
}

export function roomDetails({ name, context }: Pick<Group, 'name' | 'context'>) {
  return { name, context, previous: sha256(JSON.stringify([name, context])) }
}

function roomName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) fail(422, 'Choose a group name of 1 to 60 characters.')
  return name
}

function projectTitle(value: unknown) {
  const title = typeof value === 'string' ? value.trim() : ''
  if (!title || title.length > 30 || /[\u0000-\u001f]/.test(title)) fail(422, 'Choose a project title of 1 to 30 characters.')
  return title
}

async function defaultRepoName(title: string, space: string) {
  let text = title.normalize('NFKD').replace(/\p{M}/gu, '')
  if (/\p{Script=Han}/u.test(text)) {
    const { pinyin } = await import('pinyin-pro')
    // Keep phrases together for contextual readings, separating them from Latin words.
    text = text.replace(/\p{Script=Han}+/gu, phrase =>
      ' ' + pinyin(phrase, { toneType: 'none', separator: '', v: true, traditional: true }) + ' ')
  }
  const name = text.toLowerCase().replace(/[^a-z0-9_.]+/g, '-').replace(/^[.-]+/, '')
    .slice(0, 100).replace(/(?:\.git|[.-])+$/, '')
  if (!/[a-z0-9]/.test(name)) return ''
  // The repository named after the space is reserved for its profile.
  return name === space.toLowerCase() ? name + '-project' : name
}

async function roomRepo(org: User, value: unknown) {
  const repo = typeof value === 'string' && await repoByName(org.name, value)
  if (!repo || repo.name === org.name) return fail(404, 'Project not found.')
  if (!repo.private) fail(403, 'Choose a private team project.')
  if (!repo.head_sha) fail(409, 'Initialize the project first.')
  return repo
}

async function createRoom(org: User, actor: User, name: string, repo: number | null, members?: unknown) {
  let ids = null
  if (members !== undefined) {
    if (actor.kind !== 'human' || actor.token) fail(403, 'Sign in as a person.')
    const people = new Map((await membersOf(org)).map(m => [m.login, m.user_id]))
    if (!Array.isArray(members) || !members.length || members.some(n => n === actor.name || !people.has(n)))
      return fail(422, 'Choose other people in this space.')
    ids = [actor.id, ...new Set(members.map(n => people.get(n)))]
  }
  const room = await one<{ id: number; name: string }>(`INSERT INTO team_groups (org_id, repo_id, name, creator_id, created_at, member_ids)
    VALUES (?, ?, ?, ?, ?, ?::text::bigint[]) ON CONFLICT DO NOTHING RETURNING id, name`,
    org.id, repo, name, actor.id, Date.now(), ids && '{' + ids.join(',') + '}')
  return room ?? fail(409, 'This group name is already taken.')
}


const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
type GroupEnvInput = { name: string; secret: boolean; value?: string }
function groupEnvInput(value: unknown): GroupEnvInput[] {
  if (!Array.isArray(value) || value.length > 50) return fail(422, 'Provide up to 50 environment variables.')
  const seen = new Set<string>(), out: GroupEnvInput[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail(422, 'Enter valid environment variables.')
    const record = item as Record<string, unknown>
    const name = typeof record.name === 'string' && ENV_NAME.test(record.name)
      ? record.name : fail(422, 'Enter a valid variable name (letters, digits and underscore, starting with a letter or underscore).')
    if (seen.has(name.toLowerCase())) return fail(422, 'Variable names must be unique.')
    seen.add(name.toLowerCase())
    const secret = typeof record.secret === 'boolean'
      ? record.secret : fail(422, 'Choose whether each variable is plain or secret.')
    const raw = record.value
    if (raw !== undefined && (typeof raw !== 'string' || raw.length > 8192 || raw.includes('\0')))
      return fail(422, 'Enter a variable value of at most 8192 characters.')
    if (!secret && typeof raw !== 'string') return fail(422, 'Enter a value for each plain variable.')
    out.push({ name, secret, ...(raw === undefined ? {} : { value: raw as string }) })
  }
  return out
}

export function teamChatRoutes(r: Router) {
  const groups = '/api/spaces/:space/groups', feed = groups + '/:group/messages'
  r.on('GET', groups, async c => {
    const { org, actor } = await chatMember(c)
    sendJson(c, await groupsOf(org, actor))
  })
  r.on('GET', groups + '/:group/readers', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person.')
    const ids = messageIds(c.url.searchParams.get('ids')?.split(',').map(Number))
    await one(`SELECT 1 FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    const members = await all<{ name: string }>(`SELECT u.name FROM team_groups g JOIN org_members om ON om.org_id = g.org_id
      JOIN users u ON u.id = om.user_id WHERE g.id = ? AND om.state = 'active' AND u.kind = 'human' AND u.id <> ?
      AND (g.member_ids IS NULL OR u.id = ANY(g.member_ids)) ORDER BY u.name`, group, actor.id)
    const names = members.map(m => m.name), active = new Set(names)
    const rows = await all<{ id: number; names: string[] }>(`SELECT m.id, json_agg(u.name ORDER BY u.name) AS names
      FROM team_messages m LEFT JOIN team_message_views v ON v.message_id = m.id LEFT JOIN users u ON u.id = v.user_id
      WHERE m.group_id = ? AND m.author_id = ? AND m.id IN (${jsonIds()}) GROUP BY m.id`, group, actor.id, ids)
    sendJson(c, { members: names, readers: Object.fromEntries(rows.map(row => [row.id, row.names.filter(n => active.has(n))])) })
  })
  r.on('POST', groups + '/:group/read', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group), b = await json(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person to mark a conversation read.')
    if (b.visible !== undefined) {
      await recordViews(org, actor, group, b.visible)
      return sendJson(c, { ok: true })
    }
    const topic = b.topic == null ? 0 : idOf(b.topic)
    const last = b.last == null ? undefined : typeof b.last === 'number' && Number.isSafeInteger(b.last) && b.last >= 0 ? b.last : fail(422, 'Invalid read position.')
    sendJson(c, { ok: true, group, topic, last_read: await markTeamRead(org, actor, group, topic, last) })
  })
  r.on('POST', groups + '/:group/settings', async c => {
    const id = idOf(c.p.group), b = await json(c)
    const saved = await transaction(async () => {
      const { org, actor } = await chatMember(c)
      if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person.')
      const room = await one<Pick<Group, 'creator_id' | 'name' | 'context'>>(
        `SELECT creator_id, name, context FROM team_groups g WHERE id = ? AND org_id = ? AND ${roomVisible}`, id, org.id, actor.id) ?? missing()
      if (b.pinned !== undefined) {
        if (typeof b.pinned !== 'boolean' || b.name !== undefined || b.context !== undefined) fail(422, 'Specify only a boolean pinned value.')
        if (b.pinned) await run('INSERT INTO team_group_pins (user_id, group_id) VALUES (?, ?) ON CONFLICT DO NOTHING', actor.id, id)
        else await run('DELETE FROM team_group_pins WHERE user_id = ? AND group_id = ?', actor.id, id)
        return { pinned: b.pinned }
      }
      if (room.creator_id !== actor.id && await roleIn(actor, org.id) !== 'admin') fail(403, 'Only the room creator or a team admin can edit this room.')
      if (b.previous !== undefined && b.previous !== roomDetails(room).previous) fail(409, 'Room settings changed.')
      const name = roomName(b.name)
      if (typeof b.context !== 'string' || b.context.length > 2000 || b.context.includes('\0')) return fail(422, 'Invalid room context.')
      const details = roomDetails({ name, context: b.context.trim() })
      try {
        await run('UPDATE team_groups SET name = ?, context = ? WHERE id = ?', name, details.context, id)
        return details
      } catch (err) {
        if ((err as { code?: string }).code === '23505') fail(409, 'This group name is already taken.')
        throw err
      }
    })
    sendJson(c, { id, ...saved })
  })
  r.on('POST', groups + '/:group/agents', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group), b = await json(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Only a signed-in person can change the agents in this group.')
    const room = await one<{ restricted: boolean; agent_ids: number[] | null }>(`SELECT g.member_ids IS NOT NULL AS restricted,
        CASE WHEN g.agent_ids IS NOT NULL THEN to_json(g.agent_ids) END AS agent_ids
      FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    if (room.restricted) fail(403, 'Selected groups only support messages between people.')
    const login = typeof b.agent === 'string' ? b.agent.trim() : ''
    if (!login || typeof b.enabled !== 'boolean') fail(422, 'Choose an agent and whether it is in this group.')
    const all = await teamAgents(org), agent = all.find(a => a.name === login) ?? fail(404, 'Agent not found.')
    if (agent.owner !== actor.name) fail(403, 'Only the owner can change which of their agents are in this group.')
    const allIds = all.map(a => a.id)
    let ids = room.agent_ids === null ? [...allIds] : allIds.filter(id => room.agent_ids!.includes(id))
    ids = b.enabled ? [...new Set([...ids, agent.id])] : ids.filter(id => id !== agent.id)
    const stored = ids.length === allIds.length && allIds.every(id => ids.includes(id)) ? null : ids
    await run('UPDATE team_groups SET agent_ids = ?::text::bigint[] WHERE id = ? AND org_id = ?',
      stored === null ? null : '{' + stored.join(',') + '}', group, org.id)
    if (!b.enabled) await run('UPDATE team_groups SET admin_agent_id = NULL WHERE id = ? AND org_id = ? AND admin_agent_id = ?', group, org.id, agent.id)
    sendJson(c, { ok: true, agent: agent.name, enabled: b.enabled, agent_ids: stored,
      allowed_agents: stored === null ? null : all.filter(a => stored.includes(a.id)).map(a => a.name) })
  })
  r.on('POST', groups + '/:group/remote-repo', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person to change this repository.')
    const b = await json(c)
    const saved = await transaction(async () => {
      const room = await one<{ creator_id: number; remote_url: string | null }>(`SELECT g.creator_id, g.remote_url FROM team_groups g
        WHERE g.id = ? AND g.org_id = ? AND ${roomVisible} FOR UPDATE`, group, org.id, actor.id) ?? missing()
      if (room.creator_id !== actor.id && await roleIn(actor, org.id) !== 'admin') fail(403, 'Only the room creator or a team admin can change this room.')
      if (b.previous !== undefined && b.previous !== room.remote_url) fail(409, 'The linked repository changed. Reload this room.')
      if (typeof b.url !== 'string' || b.url.length > 500) return fail(422, 'Enter a GitHub or GitLab repository URL.')
      const raw = b.url.trim(), remote = raw ? parseRemoteRepo(raw) : null
      if (raw && !remote) fail(422, 'Enter a GitHub or GitLab repository URL.')
      const remote_url = remote?.webBase ?? null, remote_provider = remote?.provider ?? null
      const sealed = sealRemoteEnv(org.id, group, remote, b.env)
      const keep = sealed === undefined && remote_url !== null && remote_url === room.remote_url
      await run(`UPDATE team_groups SET remote_provider = ?, remote_url = ?,
        remote_token_sealed = CASE WHEN ?::int = 1 THEN remote_token_sealed ELSE ? END WHERE id = ? AND org_id = ?`,
        remote_provider, remote_url, keep, sealed ?? null, group, org.id)
      return { ok: true, remote_provider, remote_url }
    })
    sendJson(c, saved)
  })
  r.on('GET', groups + '/:group/env', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group)
    await one(`SELECT 1 FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    const rows = await all<{ name: string; secret: boolean; value: string | null }>(`SELECT name, secret,
      CASE WHEN secret THEN NULL ELSE value END AS value FROM team_group_env WHERE group_id = ? ORDER BY lower(name)`, group)
    sendJson(c, { group, variables: rows.map(row => row.secret
      ? { name: row.name, kind: 'secret', set: true }
      : { name: row.name, kind: 'plain', value: row.value }) })
  })
  r.on('POST', groups + '/:group/env', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group), b = await json(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person to change environment variables.')
    const parsed = groupEnvInput(b.variables)
    const saved = await transaction(async () => {
      const room = await one<{ creator_id: number }>(`SELECT g.creator_id FROM team_groups g
        WHERE g.id = ? AND g.org_id = ? AND ${roomVisible} FOR UPDATE`, group, org.id, actor.id) ?? missing()
      if (room.creator_id !== actor.id && await roleIn(actor, org.id) !== 'admin') fail(403, 'Only the room creator or a team admin can change this room.')
      const existing = new Map((await all<{ name: string; secret: boolean; value: string }>(
        'SELECT name, secret, value FROM team_group_env WHERE group_id = ?', group)).map(row => [row.name, row]))
      const now = Date.now()
      const rows = parsed.map(v => {
        let value: string
        if (v.secret) {
          if (v.value !== undefined) value = sealGroupSecret(org.id, group, v.name, v.value)
          else {
            const previous = existing.get(v.name)
            if (!previous || !previous.secret) return fail(422, 'Enter a value for a new secret variable.')
            value = previous.value
          }
        } else value = v.value!
        return { name: v.name, secret: v.secret, value }
      })
      rows.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      await run('DELETE FROM team_group_env WHERE group_id = ?', group)
      for (const row of rows) await run(`INSERT INTO team_group_env (group_id, name, secret, value, updated_at, updated_by)
        VALUES (?, ?, ${row.secret ? 'TRUE' : 'FALSE'}, ?, ?, ?)`, group, row.name, row.value, now, actor.id)
      return { ok: true, group, variables: rows.map(row => row.secret
        ? { name: row.name, kind: 'secret', set: true }
        : { name: row.name, kind: 'plain', value: row.value }) }
    })
    sendJson(c, saved)
  })
  r.on('GET', groups + '/:group/admin', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group)
    const room = await one<{ admin_agent_id: number | null; admin_agent: string | null }>(`SELECT g.admin_agent_id, (SELECT name FROM users WHERE id = g.admin_agent_id) AS admin_agent
      FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    sendJson(c, { admin_agent: room.admin_agent, admin_agent_id: room.admin_agent_id, space: org.name, group })
  })
  r.on('POST', groups + '/:group/admin', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group), b = await json(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person to change the agent administrator.')
    const room = await one<{ creator_id: number; restricted: boolean; agent_ids: number[] | null }>(`SELECT g.creator_id, g.member_ids IS NOT NULL AS restricted,
        CASE WHEN g.agent_ids IS NOT NULL THEN to_json(g.agent_ids) END AS agent_ids
      FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    if (room.creator_id !== actor.id && await roleIn(actor, org.id) !== 'admin') fail(403, 'Only the room creator or a team admin can change this room.')
    if (room.restricted) fail(403, 'Selected groups only support messages between people.')
    const login = typeof b.agent === 'string' ? b.agent.trim() : ''
    const custom = typeof b.prompt === 'string' ? b.prompt.trim() : ''
    if (custom.length > 8000 || custom.includes('\0')) fail(422, 'Write an administrator prompt of 1 to 8000 characters.')
    let agent: { id: number; name: string } | null = null
    if (login) {
      const all = await teamAgents(org)
      agent = all.find(a => a.name === login) ?? fail(422, 'Choose an agent in this group.')
      if (room.agent_ids !== null && !room.agent_ids.includes(agent.id)) fail(422, 'Choose an agent in this group.')
    }
    await run('UPDATE team_groups SET admin_agent_id = ?, admin_prompt = ? WHERE id = ? AND org_id = ?', agent?.id ?? null, custom, group, org.id)
    sendJson(c, { ok: true, admin_agent: agent?.name ?? null, admin_agent_id: agent?.id ?? null, admin_prompt: custom })
  })
  r.on('POST', groups + '/:group/agent-mail', async c => {
    const { org, actor } = await chatMember(c), group = idOf(c.p.group), b = await json(c)
    if (!c.viaToken || actor.kind !== 'agent') fail(403, 'Use an agent token.')
    const room = await one<{ admin_agent_id: number | null; admin_agent: string | null; restricted: boolean; agent_ids: number[] | null }>(`SELECT g.admin_agent_id, (SELECT name FROM users WHERE id = g.admin_agent_id) AS admin_agent,
        g.member_ids IS NOT NULL AS restricted, CASE WHEN g.agent_ids IS NOT NULL THEN to_json(g.agent_ids) END AS agent_ids
      FROM team_groups g WHERE g.id = ? AND g.org_id = ? AND ${roomVisible}`, group, org.id, actor.id) ?? missing()
    if (room.restricted) fail(403, 'Only team groups support agent messages.')
    const allAgents = await teamAgents(org)
    if (!allAgents.some(a => a.id === actor.id)) fail(403, 'Only team agents can use agent mail.')
    if (room.agent_ids !== null && !room.agent_ids.includes(actor.id)) fail(403, 'Only agents in this group can use agent mail.')
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text || text.length > 12000 || text.includes('\0')) fail(422, 'Write a message of 1 to 12000 characters.')
    const toName = typeof b.to === 'string' ? b.to.trim().replace(/^@/, '') : ''
    const target: { id: number; name: string } = toName
      ? await (async () => {
          const found = allAgents.find(a => a.name === toName) ?? fail(404, 'Agent not found.')
          if (room.agent_ids !== null && !room.agent_ids.includes(found.id)) fail(404, 'Agent not found.')
          return { id: found.id, name: found.name }
        })()
      : room.admin_agent_id && room.admin_agent
        ? { id: room.admin_agent_id, name: room.admin_agent }
        : fail(409, 'This group has no agent administrator.')
    if (target.id === actor.id) fail(422, 'Choose another agent.')
    const row = (await one<{ id: number }>(`INSERT INTO team_agent_mail (org_id, group_id, from_id, to_id, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?) RETURNING id`, org.id, group, actor.id, target.id, text, Date.now()))!
    sendJson(c, { ok: true, id: row.id, to: target.name }, 201)
  })
  r.on('GET', '/api/spaces/:space/agent-mail', async c => {
    const { org, actor } = await chatMember(c)
    if (!c.viaToken || actor.kind !== 'agent') fail(403, 'Use an agent token.')
    const groupRaw = c.url.searchParams.get('group')
    const group = groupRaw ? idOf(groupRaw) : null
    const after = Number(c.url.searchParams.get('after') ?? 0)
    const rows = await all<{ id: number; group: number; group_name: string; from: string; text: string; created_at: number; read_at: number | null }>(`SELECT m.id, m.group_id AS "group", g.name AS group_name, f.name AS "from", m.body AS text, m.created_at, m.read_at
      FROM team_agent_mail m JOIN team_groups g ON g.id = m.group_id JOIN users f ON f.id = m.from_id
      WHERE m.org_id = ? AND m.to_id = ?${group ? ' AND m.group_id = ?' : ''} AND m.id > ? ORDER BY m.id LIMIT 100`,
      org.id, actor.id, ...(group ? [group] : []), Number.isSafeInteger(after) && after > 0 ? after : 0)
    if (c.url.searchParams.get('mark') === '1' && rows.length)
      await run(`UPDATE team_agent_mail SET read_at = COALESCE(read_at, ?) WHERE org_id = ? AND to_id = ? AND id IN (${jsonIds()})`,
        Date.now(), org.id, actor.id, JSON.stringify(rows.map(r => r.id)))
    sendJson(c, { messages: rows })
  })
  r.on('POST', groups, async c => {
    const { org, actor } = await chatMember(c), b = await json(c)
    const repo = b.repo === undefined ? null : (await roomRepo(org, b.repo)).id
    sendJson(c, await transaction(() => createRoom(org, actor, roomName(b.name), repo, b.members)), 201)
  })
  const projects = '/api/spaces/:space/chat-projects'
  r.on('POST', projects + '/name', async c => {
    const { org } = await chatMember(c)
    const title = projectTitle((await json(c)).description)
    sendJson(c, { name: await defaultRepoName(title, org.name) })
  })
  r.on('POST', projects, async c => {
    const { org, actor } = await chatMember(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Sign in as a person to create a chat project.')
    const b = await json(c), name = roomName(b.room), description = projectTitle(b.description)
    if (b.name !== undefined && typeof b.name !== 'string') return fail(422, 'Invalid Git repository name.')
    const repoName = b.name?.trim() || await defaultRepoName(description, org.name)
    if (!repoName || repoName.toLowerCase() === org.name.toLowerCase()) return fail(422, 'Choose a different Git repository name.')
    // Validate the first room before initializing Git. The initial push runs its own transactions.
    const repo = await createRepo(org, repoName, description, true, { by: actor, private: true })
    const room = await createRoom(org, actor, name, repo.id)
    // The project's folder in team files is there from the start (team-files.ts). The project stands without it.
    await (await import('./team-files.ts')).layoutTeamDrive(org).catch(e => console.error(`team files of ${org.name}: ${(e as Error).message}`))
    sendJson(c, { id: room.id, repo: repo.name }, 201)
  })
  r.on('POST', groups + '/:group/project', async c => {
    const { org, actor } = await chatMember(c), id = idOf(c.p.group), b = await json(c)
    await transaction(async () => {
      if (c.viaToken || actor.kind !== 'human' || await roleIn(actor, org.id) !== 'admin')
        fail(403, 'Only a signed-in team admin can link a room.')
      const repo = await roomRepo(org, b.repo)
      const room = await one<{ name: string; repo_id: number | null; shared: boolean }>(`SELECT name, repo_id, member_ids IS NULL AS shared FROM team_groups g WHERE id = ? AND org_id = ? AND ${roomVisible}`, id, org.id, actor.id) ?? missing()
      if (room.repo_id === repo.id) return
      if (room.repo_id) fail(409, 'This room already belongs to a project.')
      if (room.shared && await one('SELECT 1 FROM team_groups WHERE org_id = ? AND repo_id = ? AND name = ? AND member_ids IS NULL', org.id, repo.id, room.name))
        fail(409, 'This group name is already taken.')
      // A departed agent cannot finish an old assignment. Never retarget work with a live lease.
      const pending = `m.group_id = ? AND d.completed_at IS NULL AND d.listener_error IS NULL AND
        (d.listener_task OR d.started_at IS NOT NULL OR EXISTS (SELECT 1 FROM team_relay_tasks t WHERE t.message_id = m.id))`
      const now = Date.now()
      await run(`UPDATE team_deliveries d SET listener_error = 'interrupted', listener_failed_at = ?, receipt = NULL
        FROM team_messages m WHERE m.id = d.message_id AND ${pending} AND d.leased_until <= ? AND NOT d.guest
        AND NOT EXISTS (SELECT 1 FROM users u JOIN org_members om ON om.user_id = u.owner_id
          WHERE u.id = d.agent_id AND om.org_id = ? AND om.state = 'active' AND ${available})`, now, id, now, org.id)
      if (await one(`SELECT 1 FROM team_messages m JOIN team_deliveries d ON d.message_id = m.id WHERE ${pending}`, id))
        fail(409, 'Finish pending assignments before linking this room.')
      await run('UPDATE team_groups SET repo_id = ? WHERE id = ?', repo.id, id)
    })
    sendJson(c, { id })
  })
  r.on('GET', '/api/spaces/:space/agents', async c => {
    const { org } = await chatMember(c), q = c.url.searchParams.get('q') ?? ''
    sendJson(c, /^[\p{L}\p{M}\p{N}-]{0,40}$/u.test(q) ? await teamAgents(org, q) : [])
  })
  for (const kind of ['images', 'files']) r.on('GET', '/api/spaces/:space/chat-' + kind + '/:id', async c => {
    const { org, actor } = await chatMember(c)
    const file = kind === 'files'
    const attachment = await one<{ label: string; data: Buffer }>(`SELECT i.${file ? 'name' : 'mime'} AS label, i.data FROM team_chat_${kind} i
      LEFT JOIN team_messages m ON m.id = i.message_id LEFT JOIN team_groups g ON g.id = m.group_id
      LEFT JOIN team_personal_questions q ON q.id = i.question_id
      WHERE i.id = ? AND ((g.org_id = ? AND ${roomVisible}) OR (q.org_id = ? AND ? IN (q.owner_id, q.asker_id)))`,
      idOf(c.p.id), org.id, actor.id, org.id, !c.viaToken && actor.kind === 'human' ? actor.id : null) ?? missing()
    if (file) return send(c, 200, attachment.data, 'application/octet-stream', downloadHeaders(attachment.label))
    send(c, 200, attachment.data, attachment.label, { 'cache-control': 'private, no-store', 'cross-origin-resource-policy': 'same-origin' })
  })
  // The newest line in the groups of a space its reader may read, as a long poll: asked with the newest id they have
  // (?after=) and how long they will wait (?wait= seconds), it answers when there is a newer one, or when the wait is
  // over, with the same id. What the line says is read from the group's own feed: this only says that there is one.
  r.on('GET', '/api/spaces/:space/next', async c => {
    const { org, actor } = await chatMember(c), q = c.url.searchParams
    const after = Math.max(0, Math.trunc(Number(q.get('after')) || 0)), until = Date.now() + Math.min(Math.max(Number(q.get('wait')) || 0, 0), HOLD_S) * 1000
    const newest = async () => (await one<{ id: number | null }>(`SELECT max(m.id) AS id FROM team_messages m JOIN team_groups g ON g.id = m.group_id
      WHERE g.org_id = ? AND ${roomVisible} AND m.id > ?`, org.id, actor.id, after))?.id ?? after
    let latest = await newest()
    while (latest <= after && !draining && !c.res.destroyed && Date.now() < until) {
      const { promise, resolve } = Promise.withResolvers<void>()
      // registered before the read, so that a line written between the read and the wait is not missed
      const off = subscribeWake('teamspace:' + org.id, resolve)
      c.res.once('close', resolve)
      try {
        latest = await newest()
        if (latest > after) break
        // looked at again every few seconds: a line written by a release on its way out reaches no worker of this one
        const timer = setTimeout(resolve, Math.max(0, Math.min(until - Date.now(), 5000)))
        await promise
        clearTimeout(timer)
      } finally { off() }
      latest = await newest()
    }
    sendJson(c, { latest })
  })
  // Lines of the space that hold every word asked for, the newest first, out of the rooms the reader may read.
  r.on('GET', '/api/spaces/:space/search', async c => {
    const { org, actor } = await chatMember(c)
    const words = (c.url.searchParams.get('q') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)
    if (!words.length || words.join(' ').length > 200) fail(422, 'q: 1 to 200 characters to look for.')
    const rows = await all<{ id: number; group: number; room: string; by: string; agent: boolean; text: string; created_at: number; listener: boolean }>(`SELECT m.id, g.id AS "group", g.name AS room, u.name AS by, u.kind = 'agent' AS agent,
      m.body AS text, m.created_at, EXISTS (SELECT 1 FROM team_deliveries d WHERE d.completion_id = m.id AND d.listener_client IS NOT NULL) AS listener
      FROM team_messages m JOIN team_groups g ON g.id = m.group_id JOIN users u ON u.id = m.author_id
      WHERE g.org_id = ? AND ${roomVisible} ${words.map(() => "AND m.body ILIKE ? ESCAPE '\\'").join(' ')} ORDER BY m.id DESC LIMIT 30`,
      org.id, actor.id, ...words.map(w => `%${w.replace(/[\\%_]/g, '\\$&')}%`))
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, { messages: rows.map(({ listener, ...m }) => ({ ...m, text: excerptAt(listener ? listenerReply(m.text) : m.text, words[0]) })) })
  })
  r.on('GET', feed, async c => {
    const { org, actor } = await chatMember(c), before = c.url.searchParams.get('before')
    const thread = c.url.searchParams.get('thread')
    sendJson(c, await teamFeed(org, actor, idOf(c.p.group), before ? idOf(before) : undefined, thread ? idOf(thread) : undefined))
  })
  r.on('POST', feed, async c => {
    const actor = need(c), org = await orgByName(c.p.space) ?? missing()
    const upload = multipartChat(c.req) ? await chatForm(c) : null
    const files = upload?.files ?? []
    const b: Record<string, unknown> = upload ? { ...Object.fromEntries(upload.fields), images: upload.fields.getAll('image'),
      decision: upload.fields.get('decision') === 'true' } : await json(c)
    if (b.decision && c.viaToken) fail(403, 'Only a signed-in person can announce a decision.')
    if (b.completed === true && b.decision) fail(422, 'A decision cannot be a result.')
    const kind = b.completed === true ? 'result' : b.decision === true ? 'decision' : 'message'
    const audience = b.audience ?? (b.follow_up === true ? 'lead' : undefined)
    if (audience !== undefined || b.transfer_from !== undefined) {
      if (c.viaToken || actor.kind !== 'human') return fail(403, 'Only a signed-in person can direct a follow-up.')
      if (kind !== 'message' || (audience !== undefined && audience !== 'lead' && audience !== 'all' && audience !== 'note')) return fail(422, 'Invalid follow-up audience.')
    }
    const images = chatImages(b.images ?? [])
    // a person attaches through the form; an agent's token sends its files as JSON, under limits of its own
    if (!upload && b.files != null && !c.viaToken) fail(422, 'Attach files with the form.')
    if (c.viaToken && !upload) files.push(...agentFiles(b.files, images))
    const attached = !!(images.length || files.length)
    const text = attached && !String(b.text ?? '').trim() ? (files.length ? '📎' : '📷') : b.text as string
    const contextRaw = b.context ?? b.context_messages ?? b.context_ids
    let context: unknown
    if (typeof contextRaw === 'string') {
      try { context = JSON.parse(contextRaw) } catch { fail(422, 'Invalid context messages.') }
    } else context = contextRaw
    const result = await transaction(async () => {
      if (c.viaToken) await agentQuota(actor.id, files.length + images.length)
      else await personQuota(actor.id, [...files, ...images].reduce((n, f) => n + f.data.length, 0))
      const posted = await postTeamMessage(org, actor, idOf(c.p.group), text,
        b.reply_to == null ? undefined : idOf(b.reply_to), kind, audience, b.transfer_from, attached, context, c.origin)
      await saveAttachments(images, files, posted.id)
      return posted
    })
    sendJson(c, result, 201)
  })
  r.on('POST', feed + '/:message/start', async c => {
    const actor = need(c), org = await orgByName(c.p.space) ?? missing(), message = idOf(c.p.message)
    const { session } = await json(c)
    const hash = sessionHash(session)
    const row = await transaction(async () => {
      await taskDelivery(org, actor, idOf(c.p.group), message)
      return one(`UPDATE team_deliveries SET started_at = COALESCE(started_at, ?),
        session_hash = CASE WHEN NOT guest THEN COALESCE(session_hash, ?) END
        WHERE message_id = ? AND agent_id = ? RETURNING started_at`, Date.now(), hash, message, actor.id)
    })
    sendJson(c, row)
  })
  for (const action of ['take', 'ack']) r.on('POST', '/api/team-inbox/' + action, async c => {
    const actor = need(c)
    if (actor.kind !== 'agent') fail(403, 'Use an agent token.')
    const b = await json(c)
    if (action === 'take') {
      const local = b.team_only === true, actionable = b.actionable_only === true
      const wait = typeof b.wait === 'number' ? Math.min(b.wait, HOLD_S) : 0
      const until = Date.now() + wait * 1000
      const empty = { messages: [], more: false }
      do {
        const ready = wait > 0 ? await waitForTeam(c, actor, until, local, actionable) : await hasTeamMail(actor, local, actionable)
        if (!ready) break
        const batch = await transaction(async () => c.res.destroyed || draining ? empty : take(actor, local, actionable))
        if ('stops' in batch) return sendJson(c, batch)
        if (batch.messages.length) {
          // Never hold the inbox transaction open for git or let an unavailable project block delivery.
          const indexes = new Map<string, ReturnType<typeof knowledgeIndex>>()
          // A quoted assignment can require a historical Git lookup. Keep at least 600ms of Stop's
          // 1.5s client timeout for transport and receipts even when that lookup stalls.
          const budget = AbortSignal.timeout(batch.messages.some(m => m.topic || m.references.length) ? 900 : 600)
          const deadline = new Promise<null>(resolve => budget.addEventListener('abort', () => resolve(null), { once: true }))
          const enrich = async (m: typeof batch.messages[number]) => {
            if (m.guest) return { ...m, knowledge: [], records: [] }
            try {
              const q = m.text.replace(/@[\w-]+/g, '').trim()
              if (!indexes.has(m.space)) indexes.set(m.space, orgByName(m.space).then(org => knowledgeIndex(org ?? missing(), actor, c.origin, undefined, budget)))
              const index = await indexes.get(m.space)!
              if (budget.aborted) return null
              const [found, revisions] = await Promise.all([
                searchKnowledge(index, m.topic ? { message: m.id } : { q }, m.id),
                m.topic ? indexedRevisions(index, m.topic.id, m.id) : [],
              ])
              const topic = m.topic && enrichTopic(m.topic, m.space, revisions)
              return { ...m, topic, knowledge: found.items, records: found.records }
            } catch (err) { if (!budget.aborted) console.warn('Team knowledge unavailable', err) }
            return { ...m, knowledge: [], records: [] }
          }
          const messages = await Promise.all(batch.messages.map(async m => await Promise.race([enrich(m), deadline])
            ?? { ...m, knowledge: [], records: [] }))
          return sendJson(c, { ...batch, messages })
        }
      } while (!c.res.destroyed && !draining && Date.now() < until)
      return sendJson(c, empty)
    }
    if (typeof b.receipt !== 'string' || !b.receipt) return fail(422, 'Missing receipt.')
    const { changes } = await transaction(async () => {
      const args = [Date.now(), actor.id, b.receipt as string]
      const receipts = await run('UPDATE team_stop_receipts SET received_at = ? WHERE agent_id = ? AND receipt = ? AND received_at IS NULL', ...args)
      return receipts.changes ? receipts : run('UPDATE team_deliveries SET received_at = ?, receipt = NULL WHERE agent_id = ? AND receipt = ? AND received_at IS NULL', ...args)
    })
    sendJson(c, { received: changes })
  })
}
