// A blocker is a group message about shared work. It cannot answer a client's permission request (asks.ts).
import { fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Router } from './http.ts'
import { chatMember, postTeamMessage } from './team-chat.ts'
import { matchTeamMemory, teamFailures } from './team-memory.ts'

const OWNER_MS = 5 * 60_000
const MAX = 1000
const textOf = (v: unknown) => typeof v === 'string' && v.trim() && v.trim().length <= MAX ? v.trim() : fail(422, 'Write between 1 and 1000 characters.')

type Question = {
  id: number; group_id: number; topic_id: number | null; agent: string; owner: string; owner_id: number; text: string; created_at: number
  answer_id: number | null; by: string | null; answer: string | null; answered_at: number | null
}
const active = `agent.owner_id = q.owner_id AND agent.suspended = 0 AND EXISTS (
    SELECT 1 FROM org_members om WHERE om.org_id = g.org_id AND om.user_id = q.owner_id AND om.state = 'active')`
const query = `SELECT m.id, m.group_id, m.topic_id, agent.name AS agent, o.name AS owner, q.owner_id, m.body AS text, m.created_at,
  q.answer_id, u.name AS by, a.body AS answer, a.created_at AS answered_at
  FROM team_questions q JOIN team_messages m ON m.id = q.question_id JOIN team_groups g ON g.id = m.group_id
  JOIN users agent ON agent.id = m.author_id JOIN users o ON o.id = q.owner_id
  LEFT JOIN team_messages a ON a.id = q.answer_id LEFT JOIN users u ON u.id = a.author_id WHERE g.org_id = ?
  AND (q.answer_id IS NOT NULL OR (${active}))`

// Both reply forms use postTeamMessage, which checks the group and author and writes the reply in this transaction.
export async function answerIfOpen(actor: User, questionId: number, replyId: number) {
  if (actor.kind !== 'human' || actor.token) return false
  const { changes } = await run(`UPDATE team_questions q SET answer_id = ?
    FROM team_messages m JOIN team_groups g ON g.id = m.group_id JOIN users agent ON agent.id = m.author_id
    WHERE q.question_id = m.id AND m.id = ? AND q.answer_id IS NULL AND (${active})
      AND (q.owner_id = ? OR m.created_at <= ?)`, replyId, questionId, actor.id, Date.now() - OWNER_MS)
  return changes === 1
}
const canReply = 'NOT EXISTS (SELECT 1 FROM team_topics t WHERE t.root_id = m.topic_id AND t.closed_at IS NOT NULL)'
export async function queue(org: User, actionable = false) {
  const [open, answered] = await Promise.all([
    all<Question>(`${query} AND q.answer_id IS NULL ${actionable ? 'AND ' + canReply : ''} ORDER BY m.id`, org.id),
    all<Question>(`${query} AND q.answer_id IS NOT NULL ORDER BY q.answer_id DESC LIMIT 3`, org.id),
  ])
  return { open: open.map(q => ({ ...q, team_at: q.created_at + OWNER_MS })), answered }
}

async function hints(org: User, viewer: User, text: string) {
  const [decisions, failures] = await Promise.all([
    all<{ id: number; group_id: number; text: string }>(`SELECT m.id, m.group_id, m.body AS text
      FROM team_messages m JOIN team_groups g ON g.id = m.group_id
      WHERE g.org_id = ? AND m.decision ORDER BY m.id DESC`, org.id),
    teamFailures(org, viewer, text),
  ])
  return { decisions: decisions.filter(d => matchTeamMemory(text, d.text)).slice(0, 5), failures }
}

export function teamAskRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/questions', async c => {
    const { org, actor } = await chatMember(c), q = c.url.searchParams.get('q')
    sendJson(c, q ? await hints(org, actor, textOf(q)) : await queue(org))
  })
  r.on('POST', '/api/spaces/:space/questions', async c => {
    const { org, actor: agent } = await chatMember(c)
    if (agent.kind !== 'agent' || !agent.owner_id) fail(403, 'Only a team agent can ask for help here.')
    const b = await json(c), text = textOf(b.text), group = b.group
    if (typeof group !== 'number' || !Number.isSafeInteger(group) || !await one('SELECT 1 FROM team_groups WHERE id = ? AND org_id = ? AND member_ids IS NULL', group, org.id)) return fail(404, 'Group not found.')
    if (b.confirm !== true) {
      const found = await hints(org, agent, text)
      if (found.decisions.length || found.failures.length)
        return sendJson(c, { posted: false, ...found, next: 'Read these first. If you still need help, repeat the request with confirm: true.' })
    }
    const id = await transaction(async () => {
      const original = b.reply_to
      if (original != null && (typeof original !== 'number' || !Number.isSafeInteger(original) || original < 1))
        return fail(422, 'Expected a message ID.')
      const m = await postTeamMessage(org, agent, group, `@${agent.owner} ${text}`, original ?? undefined, 'question')
      await run('INSERT INTO team_questions (question_id, owner_id) VALUES (?, ?)', m.id, agent.owner_id)
      return m.id
    })
    sendJson(c, { posted: true, id }, 201)
  })
}
