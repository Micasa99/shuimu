// An agent drafts a decision; a signed-in person publishes it. Decisions reach every session, so agents never post them directly.
import { fail } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Router } from './http.ts'
import { chatMember, postTeamMessage, roomVisible } from './team-chat.ts'
import { requireRunning } from './team-control.ts'

const OPEN_LIMIT = 20
const id = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : fail(422, 'Expected a message ID.')
const text = (v: unknown, max = 8000) => typeof v === 'string' && v.trim() && v.trim().length <= max && !v.includes('\0')
  ? v.trim() : fail(422, `Write between 1 and ${max} characters.`)

export type Draft = { id: number; group_id: number; reply_to: number | null; topic_id: number | null; agent: string; owner: string
  text: string; created_at: number; state: 'open' | 'confirmed' | 'returned'; note: string | null; decision_id: number | null; room: string }

const query = `SELECT d.id, d.group_id, d.reply_to, m.topic_id, u.name AS agent, o.name AS owner, d.body AS text, d.created_at,
    d.state, d.note, d.decision_id, g.name AS room
  FROM team_drafts d JOIN team_groups g ON g.id = d.group_id JOIN users u ON u.id = d.agent_id JOIN users o ON o.id = d.owner_id
  LEFT JOIN team_messages m ON m.id = d.reply_to WHERE g.org_id = ?`

export function teamDraftRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/drafts', async c => {
    const { org, actor } = await chatMember(c)
    const mine = c.url.searchParams.get('mine') === '1'
    sendJson(c, { drafts: await all<Draft>(`${query} AND ${roomVisible} ${mine ? 'AND (d.agent_id = ? OR d.owner_id = ?)' : ''} ORDER BY d.id DESC LIMIT 30`, org.id, actor.id, ...(mine ? [actor.id, actor.id] : [])) })
  })
  r.on('POST', '/api/spaces/:space/drafts', async c => {
    const { org, actor: agent } = await chatMember(c)
    if (agent.kind !== 'agent' || !agent.owner_id) fail(403, 'Only a team agent can draft a decision.')
    const b = await json(c), body = text(b.text), group = id(b.group), replyTo = b.reply_to == null ? null : id(b.reply_to)
    const row = await transaction(async () => {
      await requireRunning(org.id)
      if (!await one('SELECT 1 FROM team_groups WHERE id = ? AND org_id = ? AND member_ids IS NULL', group, org.id)) fail(404, 'Group not found.')
      if (replyTo && !await one('SELECT 1 FROM team_messages WHERE id = ? AND group_id = ?', replyTo, group)) fail(422, 'Reply in the original group.')
      const open = await one<{ n: number }>(`SELECT count(*) AS n FROM team_drafts WHERE agent_id = ? AND state = 'open'`, agent.id)
      if (open!.n >= OPEN_LIMIT) fail(429, 'Wait for a person to review your open drafts.')
      return one<{ id: number }>(`INSERT INTO team_drafts (group_id, reply_to, agent_id, owner_id, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?) RETURNING id`, group, replyTo, agent.id, agent.owner_id, body, Date.now())
    })
    sendJson(c, { id: row!.id, state: 'open', next: 'A person confirms, edits or returns this draft. Check GET /api/spaces/{space}/drafts.' }, 201)
  })
  r.on('POST', '/api/spaces/:space/drafts/:id', async c => {
    if (c.viaToken || c.user?.kind !== 'human') fail(403, 'Sign in to decide on a draft.')
    const draftId = Number(c.p.id), b = await json(c)
    if (b.action !== 'confirm' && b.action !== 'return') fail(422, 'Choose confirm or return.')
    const result = await transaction(async () => {
      const { org, actor } = await chatMember(c)
      const d = Number.isSafeInteger(draftId) && await one<Draft>(`${query} AND ${roomVisible} AND d.id = ? FOR UPDATE OF d`, org.id, actor.id, draftId)
      if (!d) return fail(404, 'Page not found.')
      if (d.state !== 'open') fail(409, 'This draft has already been handled.')
      if (b.action === 'confirm') {
        const decision = await postTeamMessage(org, actor, d.group_id, b.text == null ? d.text : text(b.text), d.reply_to ?? undefined, 'decision')
        await run(`UPDATE team_drafts SET state = 'confirmed', decided_by = ?, decided_at = ?, decision_id = ?, body = ? WHERE id = ?`,
          actor.id, Date.now(), decision.id, b.text == null ? d.text : text(b.text), d.id)
        return { state: 'confirmed', decision_id: decision.id }
      }
      const note = text(b.note, 1000)
      // The note goes back to the agent as an ordinary assignment, the same way a reply to its result does.
      const reply = await postTeamMessage(org, actor, d.group_id, `@${d.agent} ${note}`, d.reply_to ?? undefined)
      await run(`UPDATE team_drafts SET state = 'returned', decided_by = ?, decided_at = ?, note = ? WHERE id = ?`, actor.id, Date.now(), note, d.id)
      return { state: 'returned', message_id: reply.id }
    })
    sendJson(c, { id: draftId, ...result })
  })
}
