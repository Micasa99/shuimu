import { all, one } from './db.ts'
import { references } from './team-chat.ts'
import type { TopicRevision } from './team-revisions.ts'

// Called only for deliveries to team members. Rebuild from the immutable log at this turn, even after a restart.
export async function topicContext(message: number) {
  const topic = await one<{ id: number; group_id: number; parent: number | null; summary: string | null }>(
    `SELECT m.topic_id AS id, m.group_id, m.reply_to AS parent,
       CASE WHEN t.closed_at <= m.created_at THEN t.summary END AS summary
     FROM team_messages m JOIN team_topics t ON t.root_id = m.topic_id AND t.group_id = m.group_id
     WHERE m.id = ? AND (m.topic_id <> m.id OR m.body ~ '[a-fA-F0-9]{40}')`, message)
  if (!topic) return null

  // A reply to the root often refers to the latest delivery, even after a long discussion.
  const rows = await all<{ id: number; by: string; text: string; decision: boolean; human: boolean; latest: boolean }>(
    `WITH earlier AS NOT MATERIALIZED (
       SELECT id, body, author_id, reply_to, decision, forwarded_from FROM team_messages
       WHERE group_id = ? AND topic_id = ? AND id < ?
     ), delivered AS (
       SELECT m.id FROM earlier m JOIN team_deliveries d ON d.message_id = m.reply_to
       AND d.agent_id = m.author_id AND d.completion_id = m.id WHERE NOT d.guest ORDER BY m.id DESC LIMIT 3
     ), chosen AS (
       SELECT id FROM earlier WHERE id IN (?, ?)
       UNION (SELECT id FROM earlier ORDER BY id DESC LIMIT 10)
       UNION (SELECT id FROM earlier WHERE decision ORDER BY id DESC LIMIT 2)
       UNION SELECT id FROM delivered
       UNION (SELECT id FROM earlier WHERE body LIKE '%/blob/%' ORDER BY id DESC LIMIT 4)
     )
     SELECT m.id, u.name AS by, m.body AS text, m.decision, u.kind = 'human' AND m.forwarded_from IS NULL AS human,
       m.id IS NOT DISTINCT FROM (SELECT max(id) FROM delivered) AS latest
     FROM earlier m JOIN chosen USING (id) JOIN users u ON u.id = m.author_id ORDER BY m.id`,
    topic.group_id, topic.id, message, topic.id, topic.parent)
  const history = rows.map(({ id, by, text, decision, latest }) => {
    const points = [...text]
    if (id !== topic.id && id !== topic.parent && !latest && points.length > 800) {
      text = points.slice(0, 550).join('') + ' […] ' + points.slice(-240).join('')
    }
    return { id, by, text, decision }
  })
  // Quoting a path in a generated answer cannot make a later client fetch a private file.
  const shared = rows.filter(r => r.human)
  const citations = await references(shared)
  const sources = [...new Map([...citations.values()].flat().filter(r => !history.some(m => m.id === r.id)).map(r => [r.id, r])).values()].slice(0, 4)
  const files = new Set<string>()
  for (const row of shared.reverse()) {
    for (const [url] of row.text.matchAll(/\/[\w-]+\/[\w.-]+\/blob\/[a-f0-9]{40}\/[\w./%+~!()'*-]+/g)) {
      if (url.length <= 2048) files.add(url)
      if (files.size >= 4) break
    }
    if (files.size >= 4) break
  }
  return { id: topic.id, history, sources, files: [...files], summary: topic.summary, revisions: [] as TopicRevision[] }
}

// Resolve Git only after the delivery transaction. Preserve the original citations in history, and load
// the same human-selected paths at the working revision instead of automatically opening stale files.
export function enrichTopic(topic: NonNullable<Awaited<ReturnType<typeof topicContext>>>, space: string, revisions: TopicRevision[]) {
  const files = topic.files.map(link => {
    const [, owner, repo, , sha] = link.split('/')
    const current = owner === space && revisions.find(r => r.repo === repo)
    return current ? link.replace('/blob/' + sha + '/', '/blob/' + current.resume_sha + '/') : link
  })
  return { ...topic, revisions, files: [...new Set(files)] }
}
