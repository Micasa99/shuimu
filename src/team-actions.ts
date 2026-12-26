// Reactions, edits and forwards. A forward copies one message. Quoted mentions never become assignments in the destination.
import { fail, personOf, roleIn, userByName, type User } from './core.ts'
import { one, run, transaction } from './db.ts'
import { json, sendJson, type Ctx, type Router } from './http.ts'
import { t, withPageLanguage } from './lang.ts'
import { html } from './render.ts'
import { forwardDirect, talkLink } from './talk.ts'
import { type AgentNames, chatDirectory, chatMember, reactionsFor, roomVisible, spaceSaid, teamAgents, type Reaction } from './team-chat.ts'
import { topicTitle } from './team-topics.ts'
import { chat } from '../channels/src/mount.ts'

const missing = () => fail(404, 'Team message or recipient not found.')
function idOf(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return missing()
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : missing()
}
async function source(c: Ctx) {
  const { org, actor } = await chatMember(c)
  if (c.viaToken || actor.kind !== 'human') fail(403, 'Only a signed-in person can perform this action.')
  const message = await one<{ id: number; body: string; author: string; group_id: number; topic_id: number | null }>(
    `SELECT m.id, m.body, u.name AS author, m.group_id, m.topic_id FROM team_messages m
     JOIN team_groups g ON g.id = m.group_id JOIN users u ON u.id = m.author_id
     WHERE m.id = ? AND m.group_id = ? AND g.org_id = ? AND ${roomVisible}`, idOf(c.p.message), idOf(c.p.group), org.id, actor.id) ?? missing()
  return { org, actor, message }
}

export function reactionChips(reactions: Reaction[], viewer: string, displays: AgentNames) {
  return html`<div class="tchat-reactions">${reactions.map(({ emoji, names }) => {
    const who = names.map(login => displays.get(login) || login).join(', ')
    return html`<button type="button" data-emoji="${emoji}" aria-pressed="${names.includes(viewer)}" title="${who}" aria-label="${emoji} · ${who}">
      <span>${emoji}</span>${names.length > 2 ? names.length : who}</button>`
  })}</div>`
}

export function teamActionRoutes(r: Router) {
  const base = '/api/spaces/:space/groups/:group/messages/:message'
  r.on('POST', base + '/reaction', async c => {
    const b = await json(c)
    const { org, actor, message } = await source(c)
    if (typeof b.emoji !== 'string' || !chat.oneEmoji(b.emoji) || typeof b.active !== 'boolean') return fail(422, 'Choose an emoji and its state.')
    await run(b.active ? 'INSERT INTO team_reactions (message_id, user_id, emoji) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
      : 'DELETE FROM team_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', message.id, actor.id, b.emoji)
    const list = (await reactionsFor([message.id]))[0]?.reactions ?? []
    sendJson(c, { html: reactionChips(list, actor.name, (await chatDirectory(org)).names).s })
  })
  // Only the words change: whom a message was sent to, and what an agent has already been handed, stay as they were. A
  // decision is what the agents were told to follow, a closed topic keeps its record, and a forward is someone else's.
  r.on('POST', base + '/edit', async c => {
    const b = await json(c)
    const { actor, message } = await source(c)
    const typed = typeof b.text === 'string' ? b.text.trim() : ''
    const text = typed || (await one('SELECT 1 FROM team_chat_files WHERE message_id = ?', message.id) ? '📎'
      : await one('SELECT 1 FROM team_chat_images WHERE message_id = ?', message.id) ? '📷' : '')
    if (!text || text.length > 8000 || text.includes('\0')) return fail(422, 'Write a message of 1 to 8000 characters.')
    const edited_at = Date.now()
    await transaction(async () => {
      await one(`UPDATE team_messages m SET body = ?, edited_at = ? WHERE m.id = ? AND m.author_id = ? AND NOT m.decision
        AND m.personal_owner_id IS NULL AND m.forwarded_from IS NULL
        AND NOT EXISTS (SELECT 1 FROM team_topics t WHERE t.root_id = m.topic_id AND t.closed_at IS NOT NULL) RETURNING m.id`,
        text, edited_at, message.id, actor.id) ?? fail(403, 'You can edit your own messages, but not decisions, forwards or messages in a closed topic.')
      await run('UPDATE team_topics SET title = ? WHERE root_id = ? AND title = ?', topicTitle(text), message.id, topicTitle(message.body))
    })
    sendJson(c, { id: message.id, text, edited_at })
  })
  r.on('POST', base + '/forward', async c => {
    const b = await json(c)
    const { org, actor, message } = await source(c)
    return deliverToChat(c, org, actor, b, message)
  })
}

// A forwarded message or shared file is informational. Neither its name nor its note starts an agent task.
export async function deliverToChat(c: Ctx, org: User, actor: User, b: Record<string, unknown>,
  message: { id: number | null; body: string; group_id?: number; topic_id?: number | null; author?: string }) {
  if ([b.recipient, b.group, b.subgroup].filter(x => x != null).length !== 1) fail(422, 'Choose one recipient.')
  const chat = `/spaces/${org.name}/chat`
  if (b.recipient != null && typeof b.recipient !== 'string') return missing()
  if (typeof b.recipient === 'string') {
    const name = b.recipient
    const target = await userByName(name)
    if (!target || target.id === actor.id || !await roleIn(await personOf(target), org.id) ||
        (target.kind === 'agent' && !(await teamAgents(org)).some(a => a.id === target.id))) return missing()
    const text = message.id ? t('Forwarded from @{author}', { author: message.author! }) + '\n' + message.body : message.body
    const id = await forwardDirect(actor, name, text)
    return sendJson(c, { id, url: withPageLanguage(c, talkLink(`/dm/${name}/${id}`)) }, 201)
  }
  const target = idOf(b.subgroup ?? b.group)
  const topic = b.subgroup == null ? null : target
  if (message.id && (topic ? topic === message.topic_id : target === message.group_id)) missing()
  const copy = await one<{ id: number; group_id: number }>(`INSERT INTO team_messages (group_id, author_id, body, reply_to, topic_id, forwarded_from, created_at)
    SELECT g.id, ?, ?, ?, ?, ?, ? FROM team_groups g JOIN org_members om ON om.org_id = g.org_id
    WHERE om.user_id = ? AND om.state = 'active' AND g.org_id = ? AND ${roomVisible} AND g.id = ${topic
      ? '(SELECT group_id FROM team_topics WHERE root_id = ? AND subgroup IS NOT NULL AND closed_at IS NULL)' : '?'}
    RETURNING id, group_id`, actor.id, message.body, topic, topic, message.id, Date.now(), actor.id, org.id, actor.id, target) ?? missing()
  spaceSaid(org.id)
  const url = chat + '?group=' + copy.group_id + (topic ? '&thread=' + topic : '') + '#msg-' + copy.id
  sendJson(c, { id: copy.id, url: withPageLanguage(c, url) }, 201)
}
