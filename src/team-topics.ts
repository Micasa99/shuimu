// A task, its replies and a promoted subgroup all refer to one original message tree.
import { clip, fail, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { json, sendJson, type Router } from './http.ts'
import { t } from './lang.ts'
import { chatMember, messageExcerpt, previewJoin, teamAgents } from './team-chat.ts'
import { topicRevisions, type TopicRevision } from './team-revisions.ts'

export type TopicLine = { id: number; by: string; agent: boolean; text: string; at: number }
export type Topic = { id: number; group: number; title: string; subgroup: string | null; lead: string | null; agents: string[]
  count: number; latest: number; at: number; preview: string; closed_at: number | null; summary: string | null; items: TopicLine[] }

const missing = () => fail(404, 'Team topic not found.')
const idOf = (s: unknown) => (typeof s === 'string' || typeof s === 'number') && Number.isSafeInteger(Number(s)) && Number(s) > 0 ? Number(s) : missing()

// A topic is called after its first message, without the names it is addressed to.
export const topicTitle = (body: string) => clip((body.replace(/^(@[a-z\d-]+\s*)+/i, '').trim() || body).replace(/\s+/g, ' '), 60)

// Called within a transaction, either for a new task or to group an existing conversation.
export async function ensureTopic(group: number, message: number, lead: number | null): Promise<number> {
  const root = await one<{ id: number; body: string }>(`WITH RECURSIVE ancestors AS (
    SELECT id, reply_to FROM team_messages WHERE group_id = ? AND id = ?
    UNION ALL SELECT m.id, m.reply_to FROM ancestors a JOIN team_messages m ON m.id = a.reply_to AND m.group_id = ?
  ) SELECT m.id, m.body FROM ancestors a JOIN team_messages m ON m.id = a.id WHERE a.reply_to IS NULL`, group, message, group) ?? missing()
  const title = topicTitle(root.body)
  await run('INSERT INTO team_topics (root_id, group_id, lead_id, title) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', root.id, group, lead, title)
  if (lead !== null && root.id === message) {
    await run('UPDATE team_messages SET topic_id = id WHERE id = ?', message)
  } else {
    await run(`WITH RECURSIVE tree(id) AS (
      SELECT id FROM team_messages WHERE id = ?
      UNION ALL SELECT m.id FROM team_messages m JOIN tree t ON t.id = m.reply_to WHERE m.group_id = ?
    ) UPDATE team_messages SET topic_id = ? WHERE id IN (SELECT id FROM tree) AND topic_id IS NULL`, root.id, group, root.id)
  }
  return root.id
}

// Recipients of announcements do not become participants. Recheck team membership on every read.
export function topicsOf(org: User, group?: number, root?: number) {
  return all<Topic & { listener: boolean; items: TopicLine[] }>(`SELECT t.root_id AS id, t.group_id AS "group", t.title, t.subgroup, lead.name AS lead,
    t.closed_at, t.summary, stats.count, stats.latest, m.created_at AS at, m.body AS preview, preview_result.listener_client IS NOT NULL AS listener,
    COALESCE((SELECT json_agg(json_build_object('id', x.id, 'by', ux.name, 'agent', ux.kind = 'agent', 'text', left(x.body, 500), 'at', x.created_at) ORDER BY x.id)
      FROM team_messages x JOIN users ux ON ux.id = x.author_id WHERE x.topic_id = t.root_id), '[]'::json) AS items,
    to_json(ARRAY(
      SELECT u.name FROM (
        SELECT t.lead_id AS id
        UNION SELECT x.author_id FROM team_messages x WHERE x.topic_id = t.root_id
        UNION SELECT d.agent_id FROM team_messages x JOIN team_deliveries d ON d.message_id = x.id
          WHERE x.topic_id = t.root_id AND NOT x.decision AND NOT d.guest AND (x.reply_to IS NULL OR d.listener_task)
      ) p JOIN users u ON u.id = p.id JOIN org_members om ON om.user_id = u.owner_id AND om.org_id = g.org_id
      WHERE u.kind = 'agent' AND u.suspended = 0 AND om.state = 'active'
        AND NOT EXISTS (SELECT 1 FROM agent_removals r WHERE r.user_id = u.id)
      ORDER BY u.name
    )) AS agents
    FROM team_topics t JOIN team_groups g ON g.id = t.group_id LEFT JOIN users lead ON lead.id = t.lead_id
    JOIN LATERAL (SELECT count(*) AS count, MAX(id) AS latest FROM team_messages WHERE topic_id = t.root_id) stats ON true
    JOIN team_messages m ON m.id = stats.latest ${previewJoin}
    WHERE g.org_id = ? ${group ? 'AND g.id = ?' : ''} ${root ? 'AND t.root_id = ?' : ''}
    ORDER BY stats.latest DESC`, org.id, ...(group ? [group] : []), ...(root ? [root] : []))
    .then(rows => rows.map(({ listener, preview, items, ...t }) => ({ ...t, preview: messageExcerpt(preview, listener, 140),
      items: (items ?? []).map(x => ({ ...x, text: messageExcerpt(x.text, x.agent, 500) })) })))
}

// Keep the tail of legacy reports too. Findings and follow-ups often come after a long test log.
function excerpt(text: string, limit: number) {
  const chars = [...text.replace(/\s+/g, ' ').trim()]
  if (chars.length <= limit) return chars.join('')
  const tail = Math.floor(limit / 2)
  return chars.slice(0, limit - tail - 3).join('') + ' … ' + chars.slice(-tail).join('')
}

function deliverySummary(body: string, hasGit: boolean, integrated: boolean) {
  const result: string[] = [], checks: string[] = [], limits: string[] = [], next: string[] = []
  let section = result, label = ''
  for (const raw of body.split('\n')) {
    let line = raw.trim().replace(/^(?:#{1,6}|[-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '')
    // A heading can introduce an entire list. Ignore parenthesized tool notes on the heading.
    const heading = line.match(/^(完成|done|验证|检验|检查|checks?|tests?|限制|limitations?|未解决|blockers?|下一步|next(?: steps?)?|提交|commit)\s*(?:[（(].*?[）)])?(?:\s*[:：|｜]\s*(.*))?$/i)
    if (heading) {
      label = heading[1]
      section = /^(验证|检验|检查|check|test)/i.test(label) ? checks
        : /^(限制|limitation|未解决|blocker)/i.test(label) ? limits
        : /^(下一步|next)/i.test(label) ? next : result
      line = heading[2] ?? ''
    }
    if (!line) continue
    line = line.replace(/`?(?:file:\/\/|\/(?:tmp|private\/tmp|Users|home)\/|(?:https?:\/\/)?(?:127\.0\.0\.1|localhost)\b)[^\s`，。；、）]*`?/gi, '').trim()
    if (hasGit) {
      // Omit the submitter's point-in-time merge claim. A PR can land after the reply.
      if (/^(?:提交|commit)$/i.test(label)) continue
      if (section === next) line = line.split(/[;；。]/).filter(clause => !/\bgit merge\b/i.test(clause)
        && !(integrated && /(?:等待?|请|待).{0,12}(?:合并|合入)|awaiting (?:review|merge)|\bmerge\s+`?[a-f\d]{7,40}\b/i.test(clause))).join(' ').trim()
      line = line.replace(/(?:[，,;；]\s*)?(?:尚未|还未|未|暂不|已经|已)(?:合入|合并)(?:到|进|至)?\s*(?:`?[\w/-]+\b`?|主分支|主线|主干|(?=[。,.，;；]|$))/g, '')
        .replace(/(?:[,;]\s*)?\b(?:(?:not|never) (?:yet )?)?merged\b(?: (?:into|to) `?[\w/-]+\b`?| `?(?:main|master)\b`?|(?=[.,;]|$))/gi, '')
    }
    if (!line) continue
    if (section === result && /(?:限制|未解决|待解决|遗留|待确认|查不到|未覆盖|不支持|\b(?:limitations?|unresolved|blockers?|known issues?|remaining)\b)/i.test(line)) limits.push(line)
    else {
      section.push(label ? label + ': ' + line : line)
      label = ''
    }
  }
  return [excerpt(result.join(' '), 160), excerpt(limits.join(' '), 180), excerpt(next.join(' '), 120),
    excerpt(checks.join(' '), 100)].filter(Boolean).join(' · ')
}

function gitSnapshot(r: TopicRevision) {
  const check = r.verified ? t('Platform verified') : t('Not verified by platform')
  const ref = r.repo + '@' + r.sha.slice(0, 8) + (r.integrated ? '' : ' (' + check + ')')
  const main = r.main + '@' + r.main_sha.slice(0, 8) + (r.integrated ? ' (' + check + ')' : '')
  const state = r.integrated ? t('At close, {ref} was merged into {main}', { ref, main })
    : t('At close, {ref} was outside {main}', { ref, main })
  return r.pr ? state + ' · PR #' + r.pr : state
}

// `accepted`: the result the person accepts by closing. Work sent back after it (a note to the agent that has not
// reached it yet) is not cancelled by that: the accept is refused until the agent answers.
async function closeTopic(root: number, actor: User, revisions: TopicRevision[], conclusion: string, accepted: number | null = null) {
  const now = Date.now()
  // A read receipt for historical or guest mail alone did not imply acceptance.
  const outstanding = `m.topic_id = ? AND d.listener_error IS NULL AND d.completed_at IS NULL AND NOT m.decision
    AND NOT EXISTS (SELECT 1 FROM team_questions q WHERE q.question_id = m.id)
    AND (d.listener_task OR ((d.received_at IS NULL OR d.started_at IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM team_messages p WHERE p.id = m.reply_to AND p.author_id = d.agent_id)))`
  if (await one(`SELECT 1 FROM team_messages m JOIN team_deliveries d ON d.message_id = m.id
    WHERE ${outstanding} AND (d.received_at IS NOT NULL OR d.started_at IS NOT NULL OR d.leased_until > ?)`, root, now))
    fail(409, 'Wait for outstanding assignments before closing this topic.')
  if (accepted && await one(`SELECT 1 FROM team_messages m JOIN team_deliveries d ON d.message_id = m.id WHERE ${outstanding} AND m.id > ?`, root, accepted))
    fail(409, 'Work was sent back in this topic after that result. Accept once the agent answers it.')
  // An offline agent must never pick up cancelled mail, including after this topic reopens.
  await run(`UPDATE team_deliveries d SET listener_error = 'interrupted', listener_failed_at = ?, receipt = NULL, leased_until = 0
    FROM team_messages m WHERE m.id = d.message_id AND ${outstanding}`, now, root)
  // Prefer the team's decision. Keep earlier answers in the thread, not alongside the same agent's correction.
  const sources = await all<{ id: number; by: string; body: string; decision: boolean; question: boolean }>(`SELECT e.*, u.name AS by FROM (
    (SELECT id, author_id, body, decision, false AS question FROM team_messages WHERE topic_id = ? AND decision ORDER BY id DESC LIMIT 1)
    UNION ALL
    (SELECT m.id, m.author_id, m.body, m.decision, true FROM team_messages m JOIN team_questions q ON m.id = q.question_id
      WHERE m.topic_id = ? AND q.answer_id IS NULL ORDER BY m.id DESC LIMIT 3)
    UNION ALL
    (SELECT m.id, m.author_id, m.body, m.decision, false FROM team_messages m JOIN (
      SELECT max(d.completion_id) AS id FROM team_messages task JOIN team_deliveries d ON d.message_id = task.id
      WHERE task.topic_id = ? AND d.completion_id IS NOT NULL AND NOT d.guest
      GROUP BY d.agent_id ORDER BY max(d.completion_id) DESC LIMIT 3
    ) latest ON latest.id = m.id)
    ) e JOIN users u ON u.id = e.author_id ORDER BY e.decision DESC, e.question, e.id DESC`, root, root, root)
  const facts = Map.groupBy(revisions, r => r.message)
  const lines = sources.map(s => {
    const text = s.decision ? t('Decision') + ' · ' + excerpt(s.body, 240)
      : s.question ? t('Needs an answer') + ' · ' + excerpt(s.body, 160)
      : deliverySummary(s.body, !!revisions.length, revisions.every(r => r.integrated))
    const snapshot = facts.get(s.id)?.map(gitSnapshot).join(' / ')
    facts.delete(s.id)
    return snapshot || text ? `[#${s.id}] ` + [snapshot, text && `@${s.by} ${text}`].filter(Boolean).join(' · ') : ''
  }).filter(Boolean)
  for (const [id, versions] of facts) lines.push(`[#${id}] ` + versions.map(gitSnapshot).join(' / '))
  // The closer's own words precede the numbered sources and never replace them.
  if (conclusion) lines.unshift(`@${actor.name} ${conclusion}`)
  const summary = lines.join('\n')
  await run('UPDATE team_topics SET closed_at = ?, closed_by = ?, summary = ? WHERE root_id = ?', now, actor.id, summary || null, root)
}

export function teamTopicRoutes(r: Router) {
  const path = '/api/spaces/:space/topics'
  r.on('GET', path, async c => {
    const { org } = await chatMember(c)
    const group = c.url.searchParams.get('group')
    sendJson(c, await topicsOf(org, group === null ? undefined : idOf(group)))
  })
  r.on('POST', path, async c => {
    const b = await json(c)
    const topic = await transaction(async () => {
      const { org, actor } = await chatMember(c)
      if (c.viaToken || actor.kind !== 'human') fail(403, 'Only a signed-in person can manage a team topic.')
      const group = idOf(b.group)
      if (!await one('SELECT 1 FROM team_groups WHERE id = ? AND org_id = ? AND member_ids IS NULL', group, org.id)) missing()
      const root = await ensureTopic(group, idOf(b.message), null)
      return (await topicsOf(org, group, root))[0] ?? missing()
    })
    sendJson(c, topic)
  })
  r.on('POST', path + '/:id', async c => {
    const { org, actor } = await chatMember(c)
    if (c.viaToken || actor.kind !== 'human') fail(403, 'Only a signed-in person can manage a team topic.')
    const root = idOf(c.p.id), b = await json(c)
    // Read Git outside the write transaction. Reject a snapshot superseded by a concurrent reply.
    const before = b.action === 'close' ? (await topicsOf(org, undefined, root))[0] ?? missing() : null
    const revisions = before && !before.closed_at ? await topicRevisions(org, actor, root, c.origin) : []
    const topic = await transaction(async () => {
      const current = (await topicsOf(org, undefined, root))[0] ?? missing()
      if (b.action === 'promote') {
        const name = typeof b.name === 'string' ? b.name.trim() : ''
        if (!name || name.length > 60 || /[\u0000-\u001f]/.test(name)) fail(422, 'Choose a subgroup name of 1 to 60 characters.')
        if (current.subgroup === name) return current
        if (current.subgroup || await one('SELECT 1 FROM team_topics WHERE group_id = ? AND subgroup = ?', current.group, name))
          fail(409, 'This topic already has a subgroup or its name is taken.')
        await run('UPDATE team_topics SET subgroup = ? WHERE root_id = ?', name, root)
      } else if (b.action === 'lead') {
        const lead = (await teamAgents(org)).find(a => a.name === b.agent) ?? fail(422, 'Choose a current team agent.')
        await run('UPDATE team_topics SET lead_id = ? WHERE root_id = ?', lead.id, root)
      } else if (b.action === 'close') {
        if (!current.closed_at) {
          if (before?.closed_at || before?.latest !== current.latest) fail(409, 'The topic changed. Refresh and try again.')
          const note = typeof b.conclusion === 'string' ? b.conclusion.replace(/\s+/g, ' ').trim() : ''
          if (note.length > 120) fail(422, 'Keep the conclusion within 120 characters.')
          await closeTopic(root, actor, revisions, note, typeof b.accept === 'number' && Number.isSafeInteger(b.accept) && b.accept > 0 ? b.accept : null)
        }
      } else if (b.action === 'reopen') {
        await run('UPDATE team_topics SET closed_at = NULL, closed_by = NULL, summary = NULL WHERE root_id = ?', root)
      } else fail(422, 'Choose promote, lead, close or reopen.')
      return (await topicsOf(org, undefined, root))[0]
    })
    sendJson(c, topic)
  })
}
