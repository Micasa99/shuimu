// An active row is a barrier for this team only. A receipt proves delivery, not process termination.
import { randomUUID } from 'node:crypto'
import { afterCommit } from '#forge/db.ts'
import { fail, roleIn, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Router } from './http.ts'
import { wakeAll } from './multi.ts'
import { chatMember, teamAgents } from './team-chat.ts'

export const teamStopped = async (orgId: number) => !!await one('SELECT 1 FROM team_controls WHERE org_id = ?', orgId)
export async function requireRunning(orgId: number) {
  if (await teamStopped(orgId)) fail(409, 'Team work is paused.')
}

// Fence the active lease and accepted queue together, including across a quick stop/resume.
export async function interruptListeners(org: number, agent?: number) {
  await run(`UPDATE team_personal_questions SET deadline = 0 WHERE org_id = ? AND deadline > 0
    AND owner_id IN (SELECT owner_id FROM team_personal WHERE org_id = ? ${agent ? 'AND agent_id = ?' : ''})`, org, org, ...(agent ? [agent] : []))
  // A listener going offline or switching devices stops its lease, but a prompt already handed to its mapped
  // actual session keeps running there; only the dedicated reply endpoint can finish that delivery.
  await run(`UPDATE team_deliveries d SET leased_until = 0, listener_error = ?, listener_failed_at = ?
    FROM team_messages m JOIN team_groups g ON m.group_id = g.id
    WHERE d.message_id = m.id AND g.org_id = ? AND d.listener_client IS NOT NULL
      AND d.listener_error IS NULL AND d.completed_at IS NULL ${agent ? 'AND d.agent_id = ? AND d.group_session_id IS NULL' : ''}`,
    agent ? 'interrupted' : 'stopped', Date.now(), org, ...(agent ? [agent] : []))
}

export const stopNotice = (agent: User) => one<{ receipt: string; space: string; at: number }>(
  `SELECT r.receipt, o.name AS space, c.stopped_at AS at FROM team_stop_receipts r JOIN team_controls c USING (org_id)
    JOIN users o ON o.id = r.org_id WHERE r.agent_id = ? AND r.received_at IS NULL ORDER BY c.stopped_at LIMIT 1`, agent.id)

export async function controlState(org: User) {
  const stopped = await one<{ at: number; by: string }>(`SELECT c.stopped_at AS at, u.name AS by FROM team_controls c
    JOIN users u ON u.id = c.changed_by WHERE org_id = ?`, org.id)
  const receipts = stopped ? await all<{ name: string; received_at: number | null }>(`SELECT u.name, r.received_at
    FROM team_stop_receipts r JOIN users u ON u.id = r.agent_id WHERE org_id = ? ORDER BY u.name`, org.id) : []
  // a pause the site's staff put on with a freeze (src/space-limits.ts) is theirs to lift, not the team's
  const held = (await one<{ state: string }>('SELECT state FROM space_holds WHERE org_id = ?', org.id))?.state ?? null
  return { stopped: !!stopped, ...stopped, receipts, held }
}

// Pause or resume a team's work, inside the caller's transaction: its admins' button here, and the site staff's freeze
// (src/space-limits.ts), which pauses the same way and which only the staff lift.
export async function setStopped(org: User, actor: User, stop: boolean) {
  if (await teamStopped(org.id) === stop) return
  const ids = new Set((await teamAgents(org)).map(a => a.id))
  const guests = await all<{ id: number }>(`SELECT DISTINCT d.agent_id AS id FROM team_deliveries d
    JOIN team_messages m ON m.id = d.message_id JOIN team_groups g ON g.id = m.group_id
    WHERE g.org_id = ? AND d.guest AND d.received_at IS NOT NULL AND d.completed_at IS NULL`, org.id)
  for (const guest of guests) ids.add(guest.id)
  if (!stop) {
    await run('DELETE FROM team_controls WHERE org_id = ?', org.id)
  } else {
    await run('INSERT INTO team_controls (org_id, stopped_at, changed_by) VALUES (?, ?, ?)', org.id, Date.now(), actor.id)
    await interruptListeners(org.id)
    await run('UPDATE team_listeners SET busy = NULL WHERE org_id = ? AND busy IS NOT NULL', org.id)
    await run(`UPDATE team_deliveries d SET leased_until = 0, receipt = NULL FROM team_messages m JOIN team_groups g ON m.group_id = g.id
      WHERE d.message_id = m.id AND g.org_id = ? AND d.received_at IS NULL`, org.id)
    for (const id of ids) await run('INSERT INTO team_stop_receipts (org_id, agent_id, receipt) VALUES (?, ?, ?)', org.id, id, randomUUID())
  }
  afterCommit(() => { for (const id of ids) wakeAll('team:' + id) })
}

export function teamControlRoutes(r: Router) {
  const path = '/api/spaces/:space/control'
  r.on('GET', path, async c => sendJson(c, await controlState((await chatMember(c)).org)))
  r.on('POST', path, async c => {
    const { org, actor } = await chatMember(c)
    const { action } = await json(c)
    if (action !== 'stop' && action !== 'resume') fail(422, 'Choose stop or resume.')
    await transaction(async () => {
      if (c.viaToken || actor.kind !== 'human' || await roleIn(actor, org.id) !== 'admin') fail(403, 'Only a signed-in team admin can pause or resume work.')
      await setStopped(org, actor, action === 'stop')
    })
    sendJson(c, await controlState(org))
  })
}
