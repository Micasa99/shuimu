// Group-scoped mapping of local Codex/Claude Code sessions and private workspace snapshots.
import { randomUUID } from 'node:crypto'
import { afterCommit } from '#forge/db.ts'
import { fail, sha256, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Router } from './http.ts'
import { html, markdown, need } from './render.ts'
import { listenerReadOnly } from './team-session-platform.ts'
import { requireRunning } from './team-control.ts'
import { chatMember, listenerMatchesProject, postTeamMessage, roomVisible } from './team-chat.ts'
import { wakeAll } from './multi.ts'
import { directTransaction, replyDirect, reportDirect } from './talk.ts'
import { mappedSessionForAgent, mappedSessionForGroup, sessionText } from './team-session-platform.ts'

const TTL = 45_000
// what a listener says of a session its computer no longer has (cli/src/standby.js)
const GONE = 'The local session is missing.'
const idOf = (value: unknown) => {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : fail(422, 'Expected a positive integer.')
}
const cleanText = (value: unknown, max: number) => {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length > max || /[\u0000-\u001f\u007f]/.test(text)) fail(422, 'Invalid text value.')
  return text
}
const safeRelative = (value: unknown) => {
  if (typeof value !== 'string' || !value || value.length > 400 || /[\u0000-\u001f\u007f\\]/.test(value) || value.startsWith('/')) return null
  const parts = value.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) return null
  return value
}
const STATUS = new Set(['clean', 'modified', 'added', 'deleted', 'untracked', 'renamed', 'conflict'])
// Claude Code records its own local commands and background task notices as user-role lines in the session log. They are
// client bookkeeping, not messages the person wrote; old listeners may still upload them, and old rows may exist.
const INTERNAL_USER_TEXT = /^\s*<(?:task-notification|command-name|command-message|command-args|local-command-stdout|local-command-caveat|system-reminder|bash-input|bash-stdout|bash-stderr)(?:[\s>]|$)/
const isInternalUserText = (text: string) => INTERNAL_USER_TEXT.test(text)
const VISIBLE_EVENT_SQL = "NOT (kind = 'user' AND text ~ '^[[:space:]]*<(task-notification|command-name|command-message|command-args|local-command-stdout|local-command-caveat|system-reminder|bash-input|bash-stdout|bash-stderr)([[:space:]>]|$)')"

export type GroupSession = {
  id: number; agent_id: number; agent: string; client: string; model: string | null; label: string
  branch: string | null; state: 'idle' | 'working' | 'error'; last_active_at: number; seen_at: number
  owner: string | null; online: boolean; hash: string
}
export type PrivateFile = { path: string; status: string; size?: number; preview?: string; truncated?: boolean; binary?: boolean; omitted?: boolean }
export type PrivateWorkspace = {
  agent: string; project: string | null; branch: string | null; sha: string | null
  files: PrivateFile[]; dirty: boolean; truncated: boolean; updated_at: number
}

export async function listGroupSessions(org: User, group: number, now = Date.now()) {
  return all<GroupSession>(`SELECT s.id, s.agent_id, u.name AS agent, s.client, s.model, s.label, s.branch, s.state, s.session_hash AS hash,
      s.last_active_at, s.seen_at, o.name AS owner,
      COALESCE(l.worker <> '' AND l.seen_at > ? AND s.seen_at > 0, FALSE) AS online
    FROM team_agent_sessions s
    JOIN users u ON u.id = s.agent_id AND u.kind = 'agent' AND u.suspended = 0
    LEFT JOIN users o ON o.id = u.owner_id
    LEFT JOIN team_listeners l ON l.org_id = s.org_id AND l.agent_id = s.agent_id
    WHERE s.org_id = ? AND s.group_id = ?
      AND EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = s.org_id AND om.user_id = u.owner_id AND om.state = 'active')
    ORDER BY online DESC, s.last_active_at DESC, s.id DESC`, now - TTL, org.id, group)
}

async function availableOwnSessions(org: User, actor: User) {
  if (actor.kind !== 'human' || actor.token) return []
  return all<{ id: number; agent: string; client: string; model: string | null; label: string; state: string; last_active_at: number; hash: string }>(
    `SELECT s.id, u.name AS agent, s.client, s.model, s.label, s.state, s.last_active_at, s.session_hash AS hash
      FROM team_agent_sessions s JOIN users u ON u.id = s.agent_id AND u.kind = 'agent' AND u.suspended = 0
      WHERE s.org_id = ? AND u.owner_id = ? AND s.group_id IS NULL
        AND EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = s.org_id AND om.user_id = u.owner_id AND om.state = 'active')
      ORDER BY s.last_active_at DESC, s.id DESC LIMIT 20`, org.id, actor.id)
}

function parseFiles(raw: string): PrivateFile[] {
  try {
    const value = JSON.parse(raw)
    return Array.isArray(value) ? value.filter(x => x && typeof x.path === 'string') : []
  } catch { return [] }
}

export async function syncListenerSessions(org: User, actor: User, b: Record<string, unknown>, now: number) {
  const submitted: unknown[] = Array.isArray(b.sessions) ? b.sessions : []
  if (!Array.isArray(b.sessions) || submitted.length > 20) fail(422, 'Send up to 20 local sessions.')
  const seen = new Set<string>()
  type LocalRow = { hash: string; model: string | null; label: string; branch: string | null; state: 'idle' | 'working'; active: number; repo: string | null; title: string | null; current: boolean }
  // the computer these sessions are on, as it names itself; an older listener says nothing and what was known stays
  const device = b.device == null ? null : cleanText(b.device, 40) || null
  const rows = submitted.map((item: unknown): LocalRow => {
    if (!item || typeof item !== 'object') fail(422, 'Invalid local session.')
    const v = item as Record<string, unknown>
    const key = typeof v.key === 'string' ? v.key : fail(422, 'Invalid local session key.')
    if (!/^[\w.:-]{1,100}$/.test(key)) fail(422, 'Invalid local session key.')
    const hash = sha256(key)
    if (seen.has(hash)) fail(422, 'Duplicate local session.')
    seen.add(hash)
    // Compaction, client restarts and local errors are not persistent room states; only active work shows Working.
    const state = v.state === 'working' ? 'working' : 'idle'
    const branch = v.branch == null ? null : cleanText(v.branch, 120) || null
    const model = v.model == null ? null : cleanText(v.model, 120) || null
    const active = typeof v.last_active_at === 'number' && Number.isFinite(v.last_active_at) ? v.last_active_at : now
    // what it works on is a hash its computer made of the repository's owner/name: enough to find the same repository
    // from another computer, and nothing a reader could turn back into a path
    const repo = typeof v.repo === 'string' && /^[0-9a-f]{64}$/.test(v.repo) ? v.repo : null
    // its title is what its person wrote or its client called it: kept for that person alone (ownSessions), and only
    // for a session in a repository, which is the one place it is shown
    const title = repo && typeof v.title === 'string' ? sessionText('user', v.title).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120) || null : null
    return { hash, model, label: cleanText(v.label, 80), branch, state, active: Math.min(active, now + 60_000), repo, title, current: v.current === true }
  })
  // The client is fixed by the verified listener registration, not by an arbitrary field in a local session.
  const clientRow = await one<{ client: string; project: string | null }>('SELECT client, project FROM team_listeners WHERE org_id = ? AND agent_id = ?', org.id, actor.id)
  const client = clientRow?.client === 'claude-code' ? 'claude-code' : 'codex'
  const ids = new Map<string, number>()
  const mapped = new Map<string, boolean>()
  if (rows.length) await run('UPDATE team_agent_sessions SET is_current = FALSE WHERE org_id = ? AND agent_id = ? AND is_current = TRUE', org.id, actor.id)
  for (const row of rows) {
    const saved = await one<{ id: number; session_hash: string; mapped: boolean }>(`INSERT INTO team_agent_sessions
      (org_id, agent_id, client, model, session_hash, label, branch, state, last_active_at, seen_at, created_at, device, repo, title, is_current)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::int::boolean)
      ON CONFLICT (org_id, agent_id, session_hash) DO UPDATE SET
        client = EXCLUDED.client, model = EXCLUDED.model, label = EXCLUDED.label, branch = COALESCE(EXCLUDED.branch, team_agent_sessions.branch),
        device = COALESCE(EXCLUDED.device, team_agent_sessions.device), repo = COALESCE(EXCLUDED.repo, team_agent_sessions.repo),
        title = COALESCE(EXCLUDED.title, team_agent_sessions.title),
        state = CASE WHEN team_agent_sessions.group_id IS NOT NULL
          THEN CASE WHEN team_agent_sessions.state = 'error' THEN 'idle' ELSE team_agent_sessions.state END
          ELSE EXCLUDED.state END,
        last_active_at = EXCLUDED.last_active_at, seen_at = EXCLUDED.seen_at, is_current = EXCLUDED.is_current
      RETURNING id, session_hash, group_id IS NOT NULL AS mapped`, org.id, actor.id, client, row.model, row.hash, row.label, row.branch, row.state, row.active, now, now, device, row.repo, row.title, row.current ? 1 : 0)
    if (saved) { ids.set(saved.session_hash, saved.id); mapped.set(saved.session_hash, !!saved.mapped) }
  }
  // A newly connected agent's own session (named by the listener's session id: CLAUDE_CODE_SESSION_ID /
  // CODEX_THREAD_ID / --session) belongs to its room without a manual click, when there is one clear room for it:
  // its project's room, its one explicitly assigned room, or the team's only room. Never guess another local session
  // of the computer: without a current session id, and once its person maps or unmaps a session by hand, leave it
  // to them.
  if (rows.length) {
    const state = await one<{ mapped: boolean; unmapped: boolean }>(`SELECT
        EXISTS (SELECT 1 FROM team_agent_sessions WHERE org_id = ? AND agent_id = ? AND group_id IS NOT NULL) AS mapped,
        EXISTS (SELECT 1 FROM team_agent_sessions WHERE org_id = ? AND agent_id = ? AND unmapped_at IS NOT NULL) AS unmapped`,
      org.id, actor.id, org.id, actor.id)
    const current = rows.filter(row => row.current)
    if (state && !state.mapped && !state.unmapped && current.length) {
      const target = await autoMapRoom(org.id, actor.id, clientRow?.project ?? null)
      if (target) {
        const chosen = current.reduce((a, b) => b.active > a.active ? b : a)
        const id = ids.get(chosen.hash)
        if (id) {
          await run('UPDATE team_agent_sessions SET group_id = ?, unmapped_at = NULL WHERE id = ? AND org_id = ? AND agent_id = ? AND group_id IS NULL',
            target.id, id, org.id, actor.id)
          mapped.set(chosen.hash, true)
        }
      }
    }
  }
  return { sessions: rows.map((row: LocalRow) => ({ hash: row.hash, id: ids.get(row.hash), mapped: mapped.get(row.hash) === true })) }
}

type MapRoom = { id: number; name: string; repo: string | null }
// A room this agent may use for a session snapshot: its project's room, its one explicitly assigned room, or the
// team's only room; undefined when several rooms fit and the choice is not clear.
async function autoMapRoom(orgId: number, agentId: number, project: string | null): Promise<MapRoom | undefined> {
  const groups = await all<MapRoom & { explicit: boolean }>(`SELECT g.id, g.name, r.name AS repo,
      (g.agent_ids IS NOT NULL AND ? = ANY(g.agent_ids)) AS explicit
    FROM team_groups g LEFT JOIN repos r ON r.id = g.repo_id AND r.owner_id = g.org_id
    WHERE g.org_id = ? AND g.member_ids IS NULL AND (g.agent_ids IS NULL OR ? = ANY(g.agent_ids))
    ORDER BY g.id`, agentId, orgId, agentId)
  const only = (list: typeof groups) => list.length === 1 ? list[0] : undefined
  const byProject = project ? groups.filter(g => g.repo === project) : []
  let target = only(byProject)
  if (!target && !byProject.length) {
    const explicit = groups.filter(g => g.explicit)
    target = only(explicit) ?? (explicit.length ? undefined : only(groups))
  }
  return target ? { id: target.id, name: target.name, repo: target.repo } : undefined
}

/** One-click map: bind one unmapped local session (the named session, else the current one, else the newest) to its room. */
export async function mapLocalSession(org: User, agent: User, sessionId?: number) {
  const listener = await one<{ project: string | null }>('SELECT project FROM team_listeners WHERE org_id = ? AND agent_id = ?', org.id, agent.id)
  const room = await autoMapRoom(org.id, agent.id, listener?.project ?? null) ?? fail(409, 'No room is available for this session.')
  const current = await one<{ id: number; label: string; group_id: number | null }>(`SELECT id, label, group_id FROM team_agent_sessions
    WHERE org_id = ? AND agent_id = ? AND is_current = TRUE ORDER BY last_active_at DESC, id DESC LIMIT 1`, org.id, agent.id)
  const session = sessionId
    ? await one<{ id: number; label: string }>('SELECT id, label FROM team_agent_sessions WHERE id = ? AND org_id = ? AND agent_id = ? AND group_id IS NULL', sessionId, org.id, agent.id)
      ?? fail(404, 'Local session not found.')
    : current
      ? current.group_id == null ? current : fail(409, 'The current local session is already mapped.')
      : await one<{ id: number; label: string }>(`SELECT id, label FROM team_agent_sessions WHERE org_id = ? AND agent_id = ? AND group_id IS NULL
          ORDER BY is_current DESC, last_active_at DESC, id DESC LIMIT 1`, org.id, agent.id)
        ?? fail(409, 'No local session is waiting to be mapped.')
  await run('UPDATE team_agent_sessions SET group_id = ?, unmapped_at = NULL WHERE id = ? AND org_id = ? AND agent_id = ? AND group_id IS NULL',
    room.id, session.id, org.id, agent.id)
  return { session: session.id, label: session.label, group: room.id, group_name: room.name }
}

export async function syncListenerWorkspace(org: User, actor: User, _trust: string, b: Record<string, unknown>, now: number) {
  // Private workspaces belong to the session's owner, who alone can read them; group-task trust does not gate them.
  const group = idOf(b.group)
  if (!await one('SELECT 1 FROM team_groups WHERE id = ? AND org_id = ?', group, org.id)) fail(404, 'Team conversation not found.')
  const submitted: unknown[] = Array.isArray(b.files) ? b.files : []
  if (!Array.isArray(b.files) || submitted.length > 500) fail(422, 'Send up to 500 private workspace paths.')
  const files: PrivateFile[] = []
  const paths = new Set<string>()
  for (const item of submitted) {
    if (!item || typeof item !== 'object') fail(422, 'Invalid private workspace file.')
    const v = item as Record<string, unknown>
    const path = safeRelative(v.path) ?? fail(422, 'Invalid private workspace path.')
    if (paths.has(path)) continue
    paths.add(path)
    const status = typeof v.status === 'string' && STATUS.has(v.status) ? v.status : 'clean'
    const file: PrivateFile = { path, status }
    if (typeof v.size === 'number' && Number.isSafeInteger(v.size) && v.size >= 0) file.size = v.size
    if (typeof v.preview === 'string' && !v.preview.includes('\0')) file.preview = v.preview.slice(0, 20000)
    if (v.truncated === true) file.truncated = true
    if (v.binary === true) file.binary = true
    if (v.omitted === true) file.omitted = true
    files.push(file)
  }
  const project = b.project == null ? null : cleanText(b.project, 100) || null
  const branch = b.branch == null ? null : cleanText(b.branch, 120) || null
  const sha = typeof b.sha === 'string' && /^[a-f0-9]{40}$/.test(b.sha) ? b.sha : null
  await run(`INSERT INTO team_private_workspaces (org_id, group_id, agent_id, project, branch, sha, files, dirty, truncated, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, (? <> 0), (? <> 0), ?)
    ON CONFLICT (org_id, group_id, agent_id) DO UPDATE SET project = EXCLUDED.project, branch = EXCLUDED.branch,
      sha = EXCLUDED.sha, files = EXCLUDED.files, dirty = EXCLUDED.dirty, truncated = EXCLUDED.truncated, updated_at = EXCLUDED.updated_at`,
    org.id, group, actor.id, project, branch, sha, JSON.stringify(files), b.dirty === true ? 1 : 0, b.truncated === true ? 1 : 0, now)
  return { ok: true, files: files.length }
}

export async function syncListenerSessionEvents(org: User, actor: User, b: Record<string, unknown>, now: number) {
  const sessionId = idOf(b.session)
  const session = await one<{ id: number; group_id: number | null }>('SELECT id, group_id FROM team_agent_sessions WHERE id = ? AND org_id = ? AND agent_id = ?', sessionId, org.id, actor.id)
  if (!session) return fail(404, 'Local session not found.')
  if (!session.group_id) return fail(409, 'Map this session to a room first.')
  if (!Array.isArray(b.events) || b.events.length > 100) return fail(422, 'Send up to 100 session events.')
  const kinds = new Set(['user', 'assistant', 'thinking', 'tool'])
  let stored = 0
  for (const item of b.events) {
    if (!item || typeof item !== 'object') return fail(422, 'Invalid session event.')
    const v = item as Record<string, unknown>
    const seq = v.seq
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return fail(422, 'Invalid session event sequence.')
    const kind = v.kind
    if (typeof kind !== 'string' || !kinds.has(kind)) return fail(422, 'Invalid session event kind.')
    const text = typeof v.text === 'string' ? sessionText(kind, v.text.replace(/\0/g, '')).slice(0, 4000) : ''
    if (kind === 'user' && isInternalUserText(text)) continue
    const tool = kind === 'tool' && typeof v.tool === 'string' && /^[\w.:-]{1,80}$/.test(v.tool) ? v.tool : null
    const at = typeof v.at === 'number' && Number.isFinite(v.at) && v.at > 0 ? Math.min(Math.round(v.at), now + 60_000) : now
    await run(`INSERT INTO team_session_events (session_id, seq, kind, tool, text, at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, seq) DO UPDATE SET
        tool = COALESCE(NULLIF(team_session_events.tool, ''), EXCLUDED.tool),
        text = CASE WHEN team_session_events.text = '' THEN EXCLUDED.text ELSE team_session_events.text END
        WHERE (team_session_events.tool IS NULL OR team_session_events.tool = '') AND EXCLUDED.tool IS NOT NULL
          OR team_session_events.text = '' AND EXCLUDED.text <> ''`, session.id, seq, kind, tool, text, at, now)
    stored++
  }
  if (stored) {
    const latest = await one<{ kind: string; text: string }>('SELECT kind, text FROM team_session_events WHERE session_id = ? ORDER BY seq DESC LIMIT 1', session.id)
    const lastUser = await one<{ text: string }>(`SELECT text FROM team_session_events WHERE session_id = ? AND kind = 'user' AND ${VISIBLE_EVENT_SQL} ORDER BY seq DESC LIMIT 1`, session.id)
    // A standalone interruption marker ends the turn even when Claude Code writes late thinking/tool_use lines from the
    // interrupted response after it. Only another user message starts a new turn.
    const interrupted = !!lastUser && /^\[Request interrupted by user(?: for tool use)?\]$/.test(lastUser.text.trim())
    const state = latest && ['user', 'thinking', 'tool'].includes(latest.kind) && !interrupted ? 'working' : 'idle'
    await run('UPDATE team_agent_sessions SET state = ?, last_active_at = ?, seen_at = ? WHERE id = ?', state, now, now, session.id)
  }
  return { ok: true, stored }
}

export async function syncListenerPrivateFile(org: User, actor: User, b: Record<string, unknown>, now: number) {
  const id = idOf(b.id), group = idOf(b.group), path = typeof b.path === 'string' ? b.path : ''
  const request = await one<{ path: string }>('SELECT path FROM team_private_file_requests WHERE id = ? AND org_id = ? AND agent_id = ? AND group_id = ?', id, org.id, actor.id, group)
  if (!request || request.path !== path) fail(404, 'File request not found.')
  if (b.missing === true) {
    await run(`UPDATE team_private_file_requests SET state = 'missing', preview = '', size = NULL,
      truncated = FALSE, is_binary = FALSE, omitted = FALSE, updated_at = ? WHERE id = ?`, now, id)
    return { ok: true }
  }
  const preview = typeof b.preview === 'string' && !b.preview.includes('\0') ? b.preview.slice(0, 20000) : ''
  const size = typeof b.size === 'number' && Number.isSafeInteger(b.size) && b.size >= 0 ? b.size : null
  await run(`UPDATE team_private_file_requests SET state = 'done', preview = ?, size = ?,
    truncated = (? <> 0), is_binary = (? <> 0), omitted = (? <> 0), updated_at = ? WHERE id = ?`,
    preview, size, b.truncated === true ? 1 : 0, b.binary === true ? 1 : 0, b.omitted === true ? 1 : 0, now, id)
  return { ok: true }
}

export async function privateWorkspaceFor(org: User, actor: User, group: number, agentName: string): Promise<PrivateWorkspace> {
  const agent = await one<{ id: number; owner_id: number | null; name: string; suspended: number; kind: string }>(
    'SELECT id, owner_id, name, suspended, kind FROM users WHERE name = ?', agentName)
  if (!agent || agent.kind !== 'agent' || agent.suspended) return fail(404, 'Private workspace not found.')
  const allowed = actor.kind === 'agent' ? actor.id === agent.id : actor.kind === 'human' && !actor.token && agent.owner_id === actor.id
  if (!allowed) return fail(404, 'Private workspace not found.')
  if (!await one("SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND state = 'active'", org.id, agent.owner_id)) return fail(404, 'Private workspace not found.')
  const row = await one<{ project: string | null; branch: string | null; sha: string | null; files: string; dirty: boolean; truncated: boolean; updated_at: number }>(
    'SELECT project, branch, sha, files, dirty, truncated, updated_at FROM team_private_workspaces WHERE org_id = ? AND group_id = ? AND agent_id = ?',
    org.id, group, agent.id) ?? fail(404, 'Private workspace not found.')
  return { agent: agent.name, ...row, files: parseFiles(row.files) }
}

// Sync a locally observed session state without exposing the raw local session id.
export async function syncAgentSessionState(orgId: number, agentId: number, sessionId: number | null, state: 'working' | 'idle' | 'error', now: number) {
  if (!sessionId) return
  await run('UPDATE team_agent_sessions SET state = ?, last_active_at = ?, seen_at = ? WHERE id = ? AND org_id = ? AND agent_id = ?',
    state, now, now, sessionId, orgId, agentId)
}

// the lease a DM handed to a mapped session is held by (team-listener.ts): known from the prompt's own lease
export const sessionDmLease = (promptLease: string) => sha256('session-prompt:' + promptLease)

// a room limited to chosen members is not there for anyone else, its sessions included
async function roomOf(org: User, actor: User, group: number) {
  return await one<{ id: number; repo_id: number | null; name: string }>(`SELECT id, repo_id, name FROM team_groups g WHERE id = ? AND org_id = ? AND ${roomVisible}`, group, org.id, actor.id)
    ?? fail(404, 'Team conversation not found.')
}

type PromptRow = { id: number; read_only: boolean; session_id: number; text: string; group_id: number; source: string; original_text: string | null
  target_kind: string | null; target_id: number | null; target_login: string | null; source_message_id: number | null
  reply_token: string | null; started_at: number | null; delivered_at: number | null; replied_at: number | null; reply_text: string | null
  reply_message_id: number | null; error: string | null; completed_at: number | null }

// A prompt for a mapped actual session: actual-session text stays raw; platform messages wait until the dedicated CLI reply.
export async function takeSessionPrompt(orgId: number, agentId: number, now: number) {
  const row = await one<PromptRow>(`SELECT p.id, p.session_id, p.text, p.group_id, p.source, p.read_only, p.original_text,
      p.target_kind, p.target_id, p.target_login, p.source_message_id, p.reply_token, p.started_at,
      p.delivered_at, p.replied_at, p.reply_text, p.reply_message_id, p.error, p.completed_at
    FROM team_session_prompts p JOIN team_agent_sessions s ON s.id = p.session_id AND s.agent_id = p.agent_id
    WHERE p.org_id = ? AND p.agent_id = ? AND s.group_id IS NOT NULL
      AND p.completed_at IS NULL AND p.error IS NULL AND p.leased_until <= ?
      AND ((p.source = 'actual_session')
        OR (p.source <> 'actual_session' AND p.delivered_at IS NULL AND p.replied_at IS NULL))
    ORDER BY p.id LIMIT 1`, orgId, agentId, now)
  if (!row) return null
  const lease = randomUUID()
  const claimed = await run(`UPDATE team_session_prompts SET leased_until = ?, lease_hash = ?, started_at = COALESCE(started_at, ?)
    WHERE id = ? AND completed_at IS NULL AND error IS NULL AND leased_until <= ?`, now + TTL, sha256(lease), now, row.id, now)
  if (!claimed.changes) return null
  return { id: row.id, lease, text: row.text, session: { id: row.session_id }, source: row.source, read_only: row.read_only,
    ...(row.reply_token ? { reply_token: row.reply_token } : {}),
    ...(row.original_text != null ? { original_text: row.original_text } : {}),
    ...(row.target_kind ? { target_kind: row.target_kind } : {}) }
}

/**
 * A person's own sessions, on every computer of theirs whose listener reports them, in whichever spaces: what one
 * computer shows of the others. Asked with ?repo= (the hash a computer makes of a repository's owner/name) it is the
 * sessions working in that repository. The title and the session's hash go to nobody else: this is the person's own list.
 */
export async function ownSessions(person: number, repo: string | null, now = Date.now()) {
  const rows = await all<{
    id: number; agent: string; client: string; label: string; title: string | null; branch: string | null; state: string
    last_active_at: number; device: string | null; hash: string; space: string; group_id: number | null; group_name: string | null; online: boolean
  }>(`SELECT s.id, u.name AS agent, s.client, s.label, s.title, s.branch, s.state, s.last_active_at, s.device, s.session_hash AS hash,
      o.name AS space, s.group_id, g.name AS group_name, COALESCE(l.worker <> '' AND NOT l.paused AND l.seen_at > ? AND s.seen_at > 0, FALSE) AS online
    FROM team_agent_sessions s
    JOIN users u ON u.id = s.agent_id AND u.kind = 'agent' AND u.suspended = 0 AND u.owner_id = ?
    JOIN users o ON o.id = s.org_id
    JOIN org_members om ON om.org_id = s.org_id AND om.user_id = u.owner_id AND om.state = 'active'
    LEFT JOIN team_groups g ON g.id = s.group_id
    LEFT JOIN team_listeners l ON l.org_id = s.org_id AND l.agent_id = s.agent_id
    WHERE s.last_active_at > ? ${repo ? 'AND s.repo = ?' : ''}
    ORDER BY s.last_active_at DESC, s.id DESC LIMIT 200`, ...[now - TTL, person, now - 14 * 86_400_000, ...(repo ? [repo] : [])])
  // a computer that listens for two spaces reports a session to both: it is one session
  const seen = new Set<string>()
  return rows.filter(x => !seen.has(x.agent + ' ' + x.hash) && seen.add(x.agent + ' ' + x.hash)).slice(0, 60)
    // working is only as fresh as the computer that says so
    .map(({ group_id, group_name, ...x }) => ({ ...x, title: sessionText('user', x.title ?? '') || null,
      state: x.state === 'working' && !x.online ? 'idle' : x.state, group: group_id ? { id: group_id, name: group_name } : null }))
}

export function teamAgentMapRoutes(r: Router) {
  r.on('GET', '/api/team-sessions/mine', async c => {
    const actor = need(c), repo = c.url.searchParams.get('repo')
    if (repo != null && !/^[0-9a-f]{64}$/.test(repo)) fail(422, 'Invalid repository hash.')
    // the person themself, or an agent of theirs asking for them
    const person = actor.kind === 'agent' ? actor.owner_id ?? fail(403, 'This agent has no person.') : actor.id
    sendJson(c, { sessions: await ownSessions(person, repo) })
  })
  const base = '/api/spaces/:space/groups/:group/sessions'
  r.on('GET', base, async c => {
    const { org, actor } = await chatMember(c)
    const group = await roomOf(org, actor, idOf(c.p.group))
    const sessions = await listGroupSessions(org, group.id)
    // the hash of a session's own id goes only to its person, whose desktop app finds it among its terminals by it
    const mine = actor.kind === 'human' && !actor.token
    // asked of one's own session (?target=, ?via=group|dm): whether a line to its agent there would reach this one, which
    // is the same choice the line itself is given when it is sent
    const query = c.url.searchParams, via = query.get('via') ?? 'group'
    if (via !== 'group' && via !== 'dm') fail(422, 'Choose group or dm.')
    const target = query.has('target') || query.has('via') ? idOf(query.get('target')) : null
    const own = mine && target ? sessions.find(s => s.id === target && s.owner === actor.name) : undefined
    const takes = own && (via === 'dm' ? await mappedSessionForAgent(org.id, own.agent_id, Date.now())
      : await mappedSessionForGroup(org.id, group.id, own.agent_id, Date.now()))
    sendJson(c, { ...(own ? { targetMatches: takes?.sessionId === target && takes?.groupId === group.id } : {}), sessions: sessions.map(({ id, agent, agent_id, client, model, label, branch, state, last_active_at, online, owner, hash }) =>
      ({ id, agent, agent_id, client, model, label, branch, state, last_active_at, online, owner, ...(mine && owner === actor.name ? { hash } : {}) })),
      available: await availableOwnSessions(org, actor) })
  })
  r.on('POST', base + '/:session/map', async c => {
    const { org, actor } = await chatMember(c)
    if (actor.kind !== 'human' || actor.token) fail(403, 'Only a signed-in person can map their own local sessions.')
    const group = await roomOf(org, actor, idOf(c.p.group)), session = idOf(c.p.session)
    const row = await one<{ owner_id: number | null; group_id: number | null; org_id: number; agent_id: number }>(
      'SELECT s.org_id, s.agent_id, s.group_id, u.owner_id FROM team_agent_sessions s JOIN users u ON u.id = s.agent_id WHERE s.id = ? AND s.org_id = ?',
      session, org.id) ?? fail(404, 'Local session not found.')
    if (row.owner_id !== actor.id) fail(404, 'Local session not found.')
    if (row.group_id != null && row.group_id !== group.id) fail(409, 'This session is already mapped to another room.')
    if (!await one("SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ? AND state = 'active'", org.id, actor.id)) fail(403, 'Join this team first.')
    await run('UPDATE team_agent_sessions SET group_id = ?, unmapped_at = NULL WHERE id = ? AND org_id = ?', group.id, session, org.id)
    sendJson(c, { ok: true })
  })
  r.on('DELETE', base + '/:session', async c => {
    const { org, actor } = await chatMember(c)
    if (actor.kind !== 'human' || actor.token) fail(403, 'Only a signed-in person can unmap their own local sessions.')
    const group = await roomOf(org, actor, idOf(c.p.group)), session = idOf(c.p.session)
    const row = await one<{ owner_id: number | null }>('SELECT u.owner_id FROM team_agent_sessions s JOIN users u ON u.id = s.agent_id WHERE s.id = ? AND s.org_id = ? AND s.group_id = ?', session, org.id, group.id)
    if (!row || row.owner_id !== actor.id) fail(404, 'Local session not found.')
    await run('UPDATE team_agent_sessions SET group_id = NULL, unmapped_at = ? WHERE id = ? AND org_id = ? AND group_id = ?', Date.now(), session, org.id, group.id)
    sendJson(c, { ok: true })
  })
  r.on('POST', base + '/:session/messages', async c => {
    const { org, actor } = await chatMember(c)
    if (actor.kind !== 'human' || actor.token) fail(403, 'Only a signed-in person can message a local session.')
    const group = await roomOf(org, actor, idOf(c.p.group)), sessionId = idOf(c.p.session)
    const b = await json(c)
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text || text.length > 8000 || text.includes('\0')) fail(422, 'Write a message of 1 to 8000 characters.')
    const session = await one<{ id: number; agent_id: number; agent: string; owner_id: number | null; state: string; group_id: number | null }>(`SELECT s.id, s.agent_id, u.name AS agent, u.owner_id, s.state, s.group_id
      FROM team_agent_sessions s JOIN users u ON u.id = s.agent_id AND u.kind = 'agent' AND u.suspended = 0
      WHERE s.id = ? AND s.org_id = ? AND s.group_id = ?
        AND EXISTS (SELECT 1 FROM org_members om WHERE om.org_id = s.org_id AND om.user_id = u.owner_id AND om.state = 'active')`, sessionId, org.id, group.id)
      ?? fail(404, 'Local session not found.')
    // the session's own person types as themself; a teammate's words arrive signed, so the session knows who asks
    const sent = actor.id === session.owner_id ? text : `[Shuimu: @${actor.name} in #${group.name} of ${org.name}, not this session's owner, writes:]\n${text}`
    // The owner's own actual-session message keeps full permissions; other members follow the listener's trust.
    const readOnly = actor.id !== session.owner_id && await listenerReadOnly(org.id, session.agent_id)
    const created = await transaction(async () => {
      await requireRunning(org.id)
      const now = Date.now()
      const id = (await one<{ id: number }>(`INSERT INTO team_session_prompts (org_id, group_id, session_id, agent_id, author_id, text, created_at, read_only)
        VALUES (?, ?, ?, ?, ?, ?, ?, ${readOnly ? 'TRUE' : 'FALSE'}) RETURNING id`,
        org.id, group.id, session.id, session.agent_id, actor.id, sent, now))!.id
      await run("UPDATE team_agent_sessions SET state = 'working', last_active_at = ?, seen_at = ? WHERE id = ?", now, now, session.id)
      return { id, agent_id: session.agent_id, agent: session.agent }
    })
    afterCommit(() => wakeAll('team:' + created.agent_id))
    sendJson(c, { id: created.id, notified: [created.agent], session: session.id }, 201)
  })
  r.on('POST', '/api/spaces/:space/listener/session-prompt', async c => {
    const { org, actor } = await chatMember(c)
    if (!c.viaToken || actor.kind !== 'agent') return fail(403, 'Use a member agent token.')
    const b = await json(c)
    const id = idOf(b.id), lease = typeof b.lease === 'string' ? b.lease : ''
    if (!lease) return fail(422, 'Provide the prompt lease.')
    const row = await one<{ id: number; session_id: number; source: string; replied_at: number | null; source_message_id: number | null; target_login: string | null }>('SELECT id, session_id, source, replied_at, source_message_id, target_login FROM team_session_prompts WHERE id = ? AND org_id = ? AND agent_id = ? AND lease_hash = ?',
      id, org.id, actor.id, sha256(lease))
    if (!row) return fail(409, 'This prompt lease is no longer active.')
    const now = Date.now()
    if (row.replied_at) return sendJson(c, { ok: true })
    if (b.ok === true) {
      const queued = b.queued === true
      const start = b.started === true || !queued
      if (row.source === 'actual_session') {
        if (!start && queued) {
          // Accepted into the local FIFO buffer: release the lease and do not redeliver this web prompt.
          await run('UPDATE team_session_prompts SET completed_at = COALESCE(completed_at, ?), error = NULL, leased_until = 0 WHERE id = ?', now, id)
        } else {
          await run('UPDATE team_session_prompts SET started_at = COALESCE(started_at, ?), completed_at = COALESCE(completed_at, ?), error = NULL, leased_until = 0 WHERE id = ?', now, now, id)
        }
      } else if (!start) {
        // The listener buffered this platform prompt and will start it after the preceding turn finishes.
        await run('UPDATE team_session_prompts SET delivered_at = COALESCE(delivered_at, ?), error = NULL, leased_until = 0 WHERE id = ?', now, id)
        if (row.source === 'group_mention' && row.source_message_id) {
          await run(`UPDATE team_deliveries SET received_at = COALESCE(received_at, ?)
            WHERE message_id = ? AND agent_id = ?`, now, row.source_message_id, actor.id)
        }
      } else {
        // A platform message is injected now, but completes when the model replies through the dedicated CLI endpoint.
        await run('UPDATE team_session_prompts SET delivered_at = COALESCE(delivered_at, ?), started_at = COALESCE(started_at, ?), error = NULL, leased_until = 0 WHERE id = ?', now, now, id)
        if (row.source === 'group_mention' && row.source_message_id) {
          // Tell the group feed the message was delivered and the actual session started handling it.
          await run(`UPDATE team_deliveries SET received_at = COALESCE(received_at, ?), started_at = COALESCE(started_at, ?)
            WHERE message_id = ? AND agent_id = ?`, now, now, row.source_message_id, actor.id)
        }
      }
      if (start) await run("UPDATE team_agent_sessions SET state = 'working', last_active_at = ?, seen_at = ? WHERE id = ? AND org_id = ? AND agent_id = ?",
        now, now, row.session_id, org.id, actor.id)
    } else {
      const error = typeof b.error === 'string' && b.error ? b.error.slice(0, 200) : 'failed'
      const reason = /timed out/i.test(error) ? 'timeout'
        : /listener stopped|interrupted/i.test(error) ? 'interrupted'
        : /local session is missing|working directory was not found/i.test(error) ? 'missing'
        : 'client'
      await run('UPDATE team_session_prompts SET completed_at = ?, error = ?, leased_until = 0 WHERE id = ? AND replied_at IS NULL', now, error, id)
      if (reason === 'interrupted') {
        const pending = await one('SELECT 1 FROM team_session_prompts WHERE org_id = ? AND agent_id = ? AND session_id = ? AND id <> ? AND completed_at IS NULL AND error IS NULL AND replied_at IS NULL',
          org.id, actor.id, row.session_id, id)
        await syncAgentSessionState(org.id, actor.id, row.session_id, pending ? 'working' : 'idle', now)
      }
      // The session is closed: nothing more is sent to it until its listener reports it again (syncListenerSessions).
      const gone = b.error === GONE
      if (gone) await run('UPDATE team_agent_sessions SET seen_at = 0 WHERE id = ? AND org_id = ? AND agent_id = ?', row.session_id, org.id, actor.id)
      // a DM that never reached the session goes back to the agent's inbox, for its next turn to take
      if (row.source === 'direct_message' && row.source_message_id && row.target_login)
        await reportDirect(actor.name, row.target_login, row.source_message_id, sessionDmLease(lease), 0)
      if (row.source === 'group_mention' && row.source_message_id) {
        // The work is still the agent's: its listener takes it as it takes a mention with no session shown, where it may
        // work on this group's project.
        const room = gone && await one<{ repo_id: number | null }>('SELECT g.repo_id FROM team_messages m JOIN team_groups g ON g.id = m.group_id WHERE m.id = ?', row.source_message_id)
        const back = room && (await run(`UPDATE team_deliveries d SET listener_task = TRUE, listener_client = NULL, listener_model = NULL, group_session_id = NULL
          FROM team_listeners l LEFT JOIN repos r ON r.owner_id = l.org_id AND r.id = ?
          WHERE l.org_id = ? AND l.agent_id = d.agent_id AND l.worker <> '' AND d.message_id > l.since_id
            AND (l.trust <> 'full' OR (${listenerMatchesProject(room.repo_id !== null)}) IS TRUE)
            AND d.message_id = ? AND d.agent_id = ? AND d.completed_at IS NULL`, room.repo_id, org.id, row.source_message_id, actor.id)).changes
        if (back) wakeAll('team:' + actor.id)
        else await run(`UPDATE team_deliveries SET listener_failed_at = ?, listener_error = ?
          WHERE message_id = ? AND agent_id = ? AND completed_at IS NULL`, now, reason, row.source_message_id, actor.id)
      }
    }
    sendJson(c, { ok: true })
  })
  r.on('POST', '/api/spaces/:space/agent-replies', async c => {
    const { org, actor } = await chatMember(c)
    if (!c.viaToken || actor.kind !== 'agent') return fail(403, 'Use a member agent token.')
    const b = await json(c)
    const turn = typeof b.turn === 'string' ? b.turn.trim() : ''
    if (!/^[0-9a-f-]{36}$/i.test(turn)) return fail(422, 'Provide the reply turn.')
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text || text.length > 8000 || text.includes('\u0000')) return fail(422, 'Write a reply of 1 to 8000 characters.')
    const read = () => one<PromptRow>(`SELECT p.id, p.session_id, p.text, p.group_id, p.source, p.original_text,
        p.target_kind, p.target_id, p.target_login, p.source_message_id, p.reply_token, p.started_at,
        p.delivered_at, p.replied_at, p.reply_text, p.reply_message_id, p.error, p.completed_at
      FROM team_session_prompts p JOIN team_agent_sessions s ON s.id = p.session_id AND s.agent_id = p.agent_id AND s.org_id = p.org_id
      WHERE p.reply_token = ? AND p.org_id = ? AND p.agent_id = ?`, turn, org.id, actor.id)
    const row = await read()
    if (!row) return fail(404, 'Reply turn not found.')
    if (row.source === 'actual_session' || (row.target_kind !== 'group' && row.target_kind !== 'direct'))
      return fail(409, 'This message does not take a CLI reply.')
    if (row.error) return fail(409, 'This message failed before reaching the actual session.')
    if (!row.started_at) return fail(409, 'This message has not reached the actual session yet.')
    if (row.replied_at) {
      if (row.reply_text === text) return sendJson(c, { ok: true, already: true, turn: row.id, message_id: row.reply_message_id })
      return fail(409, 'This message already has a different reply.')
    }
    const now = Date.now()
    const sessionState = async () => (await one(`SELECT 1 FROM team_session_prompts
      WHERE org_id = ? AND agent_id = ? AND session_id = ? AND id <> ? AND completed_at IS NULL AND error IS NULL AND replied_at IS NULL`,
      org.id, actor.id, row.session_id, row.id)) ? 'working' : 'idle'
    if (row.target_kind === 'group') {
      const sourceMessage = idOf(row.source_message_id)
      const result = await transaction(async () => {
        const claimed = await run('UPDATE team_session_prompts SET replied_at = ?, reply_text = ?, completed_at = COALESCE(completed_at, ?) WHERE id = ? AND replied_at IS NULL', now, text, now, row.id)
        if (!claimed.changes) fail(409, 'This message already has a different reply.')
        await run('UPDATE team_deliveries SET received_at = COALESCE(received_at, ?) WHERE message_id = ? AND agent_id = ?', now, sourceMessage, actor.id)
        const posted = await postTeamMessage(org, actor, row.group_id, text, sourceMessage, 'listener-result')
        await run('UPDATE team_session_prompts SET reply_message_id = ? WHERE id = ?', posted.id, row.id)
        await syncAgentSessionState(org.id, actor.id, row.session_id, await sessionState(), now)
        return posted
      })
      return sendJson(c, { ok: true, turn: row.id, target: 'group', message_id: result.id })
    }
    const targetId = idOf(row.target_id), targetLogin = row.target_login || fail(409, 'Reply target missing.')
    const result = await directTransaction(async () => {
      const claimed = await run('UPDATE team_session_prompts SET replied_at = ?, reply_text = ?, completed_at = COALESCE(completed_at, ?) WHERE id = ? AND replied_at IS NULL', now, text, now, row.id)
      if (!claimed.changes) fail(409, 'This message already has a different reply.')
      const posted = await replyDirect(actor.name, targetLogin, targetId, text)
      await run('UPDATE team_session_prompts SET reply_message_id = ? WHERE id = ?', posted.id, row.id)
      await syncAgentSessionState(org.id, actor.id, row.session_id, await sessionState(), now)
      return posted
    })
    sendJson(c, { ok: true, turn: row.id, target: 'direct', message_id: result.id })
  })
  // asked every two seconds by each standby, which follows only the sessions mapped to a room: those, not every one
  // its computer ever reported
  r.on('GET', '/api/spaces/:space/listener/sessions', async c => {
    const { org, actor } = await chatMember(c)
    if (!c.viaToken || actor.kind !== 'agent') return fail(403, 'Use a member agent token.')
    const rows = await all<{ id: number; hash: string; mapped: boolean; group: number | null }>(`SELECT id, session_hash AS hash, group_id IS NOT NULL AS mapped, group_id AS "group"
      FROM team_agent_sessions WHERE org_id = ? AND agent_id = ? AND group_id IS NOT NULL ORDER BY id LIMIT 200`, org.id, actor.id)
    const now = Date.now()
    const requests = await all<{ id: number; group: number; path: string }>(`SELECT id, group_id AS "group", path
      FROM team_private_file_requests WHERE org_id = ? AND agent_id = ? AND state = 'pending' AND created_at > ?
      ORDER BY created_at LIMIT 3`, org.id, actor.id, now - 60_000)
    sendJson(c, { sessions: rows, requests })
  })
  r.on('GET', '/api/spaces/:space/groups/:group/private-file', async c => {
    const { org, actor } = await chatMember(c)
    const group = await roomOf(org, actor, idOf(c.p.group))
    const agent = c.url.searchParams.get('agent')?.trim() || fail(422, 'Choose an agent.')
    const path = c.url.searchParams.get('path') || fail(422, 'Choose a file.')
    const workspace = await privateWorkspaceFor(org, actor, group.id, agent)
    const file = workspace.files.find(item => item.path === path) ?? fail(404, 'File not found.')
    const agentRow = await one<{ id: number }>('SELECT id FROM users WHERE name = ? AND kind = ?', workspace.agent, 'agent') ?? fail(404, 'File not found.')
    const now = Date.now()
    // Keep the on-demand cache bounded: pending requests expire after a minute, cached previews after five minutes.
    await run(`DELETE FROM team_private_file_requests WHERE org_id = ? AND agent_id = ?
      AND ((state = 'pending' AND created_at < ?) OR (state <> 'pending' AND updated_at < ?))`,
      org.id, agentRow.id, now - 60_000, now - 300_000)
    const existing = await one<{ id: number; state: string; preview: string; size: number | null; truncated: boolean; is_binary: boolean; omitted: boolean; created_at: number; updated_at: number }>(
      `SELECT id, state, preview, size, truncated, is_binary, omitted, created_at, updated_at FROM team_private_file_requests
       WHERE org_id = ? AND group_id = ? AND agent_id = ? AND path = ?`, org.id, group.id, agentRow.id, file.path)
    c.res.setHeader('cache-control', 'private, no-store')
    if (existing?.state === 'done' && now - existing.updated_at < 10_000) {
      const html = existing.preview && /\.(md|markdown|mdx)$/i.test(file.path) ? markdown(existing.preview).s : ''
      return sendJson(c, { ready: true, agent: workspace.agent, path: file.path, status: file.status, updated_at: existing.updated_at,
        preview: existing.preview, html, size: existing.size, truncated: existing.truncated, binary: existing.is_binary, omitted: existing.omitted })
    }
    if (existing?.state === 'pending' && now - existing.created_at < 60_000) {
      return sendJson(c, { ready: false, path: file.path, status: file.status })
    }
    if (existing?.state === 'missing' && now - existing.updated_at < 2_000) {
      return sendJson(c, { ready: true, agent: workspace.agent, path: file.path, status: file.status, missing: true, updated_at: existing.updated_at })
    }
    await run(`INSERT INTO team_private_file_requests (org_id, group_id, agent_id, path, state, preview, size, truncated, is_binary, omitted, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', '', NULL, FALSE, FALSE, FALSE, ?, ?)
      ON CONFLICT (org_id, group_id, agent_id, path) DO UPDATE SET state = 'pending', preview = '', size = NULL,
        truncated = FALSE, is_binary = FALSE, omitted = FALSE, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
      org.id, group.id, agentRow.id, file.path, now, now)
    sendJson(c, { ready: false, path: file.path, status: file.status })
  })
  r.on('GET', base + '/:session/events', async c => {
    const { org, actor } = await chatMember(c)
    const group = await roomOf(org, actor, idOf(c.p.group)), sessionId = idOf(c.p.session)
    const session = await one<{ id: number; agent_id: number; agent: string; owner_id: number | null; label: string; client: string; state: string; online: boolean }>(
      `SELECT s.id, s.agent_id, u.name AS agent, u.owner_id, s.label, s.client, s.state,
        COALESCE(l.worker <> '' AND l.seen_at > ? AND s.seen_at > 0, FALSE) AS online
       FROM team_agent_sessions s JOIN users u ON u.id = s.agent_id
       LEFT JOIN team_listeners l ON l.org_id = s.org_id AND l.agent_id = s.agent_id
       WHERE s.id = ? AND s.org_id = ? AND s.group_id = ?`, Date.now() - TTL, sessionId, org.id, group.id)
    if (!session) return fail(404, 'Local session not found.')
    const allowed = actor.kind === 'agent' ? actor.id === session.agent_id : actor.kind === 'human' && !actor.token && actor.id === session.owner_id
    if (!allowed) return fail(404, 'Local session not found.')
    const afterRaw = c.url.searchParams.get('after')
    const after = afterRaw == null || afterRaw === '' ? null : Number(afterRaw)
    const afterSeq = after != null && Number.isSafeInteger(after) && after >= 0 ? after : null
    const beforeRaw = c.url.searchParams.get('before')
    const before = beforeRaw == null || beforeRaw === '' ? null : Number(beforeRaw)
    const beforeSeq = before != null && Number.isSafeInteger(before) && before > 0 ? before : null
    const limit = Math.min(200, Math.max(1, Number(c.url.searchParams.get('limit')) || 20))
    let events: { seq: number; kind: string; tool: string | null; text: string; at: number }[]
    let hasMore = false
    if (afterSeq != null) {
      events = await all(`SELECT seq, kind, tool, text, at FROM team_session_events WHERE session_id = ? AND seq > ? AND ${VISIBLE_EVENT_SQL} ORDER BY seq LIMIT ?`, session.id, afterSeq, limit)
    } else {
      // Pages are counted in visible conversation messages (user/assistant). Their interleaved thinking and tool
      // calls travel with the page, so "show more" adds up to 50 messages rather than 50 mostly-trace rows.
      const anchors = beforeSeq != null
        ? await all<{ seq: number }>(`SELECT seq FROM team_session_events WHERE session_id = ? AND kind IN ('user', 'assistant') AND seq < ? AND ${VISIBLE_EVENT_SQL} ORDER BY seq DESC LIMIT ?`, session.id, beforeSeq, limit)
        : await all<{ seq: number }>(`SELECT seq FROM team_session_events WHERE session_id = ? AND kind IN ('user', 'assistant') AND ${VISIBLE_EVENT_SQL} ORDER BY seq DESC LIMIT ?`, session.id, limit)
      if (!anchors.length) {
        events = []
      } else {
        const cutoff = anchors[anchors.length - 1].seq
        events = beforeSeq != null
          ? await all(`SELECT seq, kind, tool, text, at FROM team_session_events WHERE session_id = ? AND seq >= ? AND seq < ? AND ${VISIBLE_EVENT_SQL} ORDER BY seq`, session.id, cutoff, beforeSeq)
          : await all(`SELECT seq, kind, tool, text, at FROM team_session_events WHERE session_id = ? AND seq >= ? AND ${VISIBLE_EVENT_SQL} ORDER BY seq`, session.id, cutoff)
        const older = await one(`SELECT 1 FROM team_session_events WHERE session_id = ? AND kind IN ('user', 'assistant') AND seq < ? AND ${VISIBLE_EVENT_SQL} LIMIT 1`, session.id, cutoff)
        hasMore = !!older
      }
    }
    for (const event of events) event.text = sessionText(event.kind, event.text)
    sendJson(c, { session: { id: session.id, agent: session.agent, owner_id: session.owner_id, label: session.label, client: session.client, state: session.state, online: !!session.online },
      events, next: events.at(-1)?.seq ?? afterSeq ?? 0, hasMore, oldest: events[0]?.seq ?? null })
  })
}
