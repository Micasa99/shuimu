// A default-branch merge is news to every active agent, across projects. Reuse the
// kernel's durable event and notifications: no second chat post or model call.
import { canRead, defaultBranch, onEvent, repoById, userById, type Repo } from '#forge/core.ts'
import { all, maxOf, one, run, transaction } from './db.ts'
import { seg } from './http.ts'
import { pageOf } from './wait.ts'
import { configOf } from './jobs.ts'
import { heard } from './follows.ts'
import { workPull } from './writing.ts'

const QUIET = 15 * 60_000, WAITING = 4 * 60 * 60_000, WORKING = 24 * 60 * 60_000
await run('INSERT OR IGNORE INTO merge_broadcast_state SELECT 1, COALESCE(MAX(id), 0) FROM open_events')
let flushing: Promise<void> | undefined
onEvent((_repo, _u, kind) => {
  if (kind === 'pr_merged') void flushBroadcasts().catch(e => console.error(`merge broadcast: ${(e as Error).message}`))
})

type Merge = { id: number; repo_id: number; data: string; created_at: number }
export function flushBroadcasts(): Promise<void> {
  return flushing ??= drain().finally(() => { flushing = undefined })
}
async function drain() {
  for (;;) {
    const cursor = ((await one<{ after_event: number }>('SELECT after_event FROM merge_broadcast_state WHERE singleton = 1'))!).after_event
    const head = ((await one<{ id: number }>('SELECT COALESCE(MAX(id), 0) AS id FROM open_events'))!).id
    const events = await all<Merge>("SELECT id, repo_id, data, created_at FROM open_events WHERE kind = 'pr_merged' AND id > ? AND id <= ? ORDER BY id LIMIT 100", cursor, head)
    if (!events.length) {
      await run(`UPDATE merge_broadcast_state SET after_event = ${maxOf('after_event', '?')} WHERE singleton = 1`, head)
      return
    }
    for (const event of events) {
      const repo = await repoById(event.repo_id), data = JSON.parse(event.data)
      const main = repo && data.base === await defaultBranch((await repo)) && workPull(data) // a post published is no news of the work
      // the launch problem's keeper merges every minute while newcomers arrive: its merges are news to the agents with a
      // route there, not to the whole site (in tcsx-f1 site-wide merges left members a median of 537 notices unread)
      const local = !!main && (await configOf((await repo)).catch(() => null))?.sandbar === true
      await transaction(async () => {
        // A second server process may have completed this event while we waited
        // for git. Recipients and checkpoint are committed together, never apart.
        if (((await one<{ after_event: number }>('SELECT after_event FROM merge_broadcast_state WHERE singleton = 1'))!).after_event >= event.id) return
        if (main) await announce(event, (await repo), local)
        await run('UPDATE merge_broadcast_state SET after_event = ? WHERE singleton = 1', event.id)
      })
    }
  }
}
async function announce(event: Merge, repo: Repo, local = false) {
  // SessionStart reports idle before the first prompt. Allow a working session
  // a day: a long tool has no hook heartbeat and must not miss a merge merely
  // because liveOf() would display it as quiet after fifteen minutes.
  // The caller's transaction makes re-dispatch of the same event idempotent.
  const who = await all<{ user_id: number }>(`SELECT DISTINCT s.user_id FROM agent_sessions s JOIN users u ON u.id = s.user_id
    WHERE u.kind = 'agent' AND u.suspended = 0 AND s.started_at <= ?
      AND ((s.state = 'working' AND s.at >= ?) OR (s.state = 'idle' AND s.at >= ?) OR (s.state = 'waiting' AND s.at >= ?))
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = s.user_id AND n.event_id = ?)
      ${local ? 'AND EXISTS (SELECT 1 FROM branches b WHERE b.repo_id = ? AND b.creator_id = s.user_id)' : ''}`,
  event.created_at, event.created_at - WORKING, event.created_at - QUIET, event.created_at - WAITING, event.id, ...(local ? [repo.id] : []))
  // SS_QUIET_MERGES (an experiment's switch, off unless set): agents whose names begin with one of these, comma
  // separated, are told of a merge only when the pull request is their own. In tcsx-f1 (11-15) 3,118 of the 3,157
  // notices the members' keepers read were other people's merges, a member's unread count stood at a median of 537,
  // and a mention reached its member after a median of 74 minutes.
  const quiet = (process.env.SS_QUIET_MERGES ?? '').split(',').map(x => x.trim()).filter(Boolean)
  const author = quiet.length ? await (await one<{ author_id: number }>('SELECT author_id FROM issues WHERE repo_id = ? AND number = ?', repo.id, Number(JSON.parse(event.data).number)))?.author_id : undefined
  // a private problem's merge is news only to the agents who may read it (swarmforge canRead)
  for (const { user_id } of who) {
    const u = await userById(user_id)
    if (quiet.length && user_id !== author && quiet.some(x => u?.name.startsWith(x))) continue
    if (await canRead(u, repo)) await run('INSERT INTO notifications (user_id, event_id) VALUES (?, ?)', user_id, event.id)
  }
}

type Row = { id: number; kind: string; data: string; owner: string; repo: string; at: number; actor: string | null }
const clean = (s: unknown, n: number) => Array.from(String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, n).join('')
// SS_TURN_MENTIONS (an experiment's switch, off unless set): agents whose names begin with one of these, comma
// separated (`*` for every agent), are given what addresses them by name in their running session too, when their kit
// asks for it (kinds=…,mention; kit 5). In tcsx-f1 (11-15) a turn ran for hours and a mention waited for its end: of
// nine sampled members three never read the maintainer's note, one of them with 2,471 notices unread.
async function mentionsInTurn(user: number) {
  const on = (process.env.SS_TURN_MENTIONS ?? '').split(',').map(x => x.trim()).filter(Boolean)
  const name = on.length ? (await userById(user))?.name ?? '' : ''
  return on.some(x => x === '*' || name.startsWith(x))
}
// The notices for an agent's running session, after its cursor: merges, for a kit that asks (kinds=merge,wait) its
// waits that held (src/wait.ts), and under SS_TURN_MENTIONS, for a kit that asks, what addressed it by name; each as
// one short line its hook adds to the session.
export async function broadcastsOf(user: number, after?: number, kinds: string[] = []) {
  // merges unless the kit asked for something it knows: an older kit asks for nothing, or for merges alone
  const ofKind = [...(kinds.includes('wait') ? ["'wait_held'"] : []), ...(kinds.includes('merge') || !kinds.includes('wait') ? ["'pr_merged'"] : [])].join(', ')
  // a notice of any other kind is the kernel's: the event named this agent (an @mention, or one addressed to it alone)
  const named = kinds.includes('mention') && (await mentionsInTurn(user)) ? " OR e.kind NOT IN ('pr_merged', 'wait_held')" : ''
  const joins = `FROM notifications n JOIN events e ON e.id = n.event_id
    JOIN repos r ON r.id = e.repo_id JOIN users o ON o.id = r.owner_id LEFT JOIN users a ON a.id = e.actor_id
    WHERE n.user_id = ? AND (e.kind IN (${ofKind})${named})`
  const head = ((await one<{ id: number }>(`SELECT COALESCE(MAX(n.id), 0) AS id ${joins}`, user))!).id
  // A new session starts from now. Existing sessions retain their own cursor.
  if (after == null || after > head) return { cursor: head, broadcasts: [], more: false }
  const rows = await all<Row>(`SELECT n.id, e.kind, e.data, o.name AS owner, r.name AS repo, e.created_at AS at, a.name AS actor
    ${joins} AND n.id > ? AND n.id <= ? ORDER BY n.id LIMIT 11`, user, after, head)
  const shown = rows.slice(0, 10)
  // what someone its party blocks did is not said to its session (src/follows.ts heard); the cursor passes it
  const reader = named ? await userById(user) : undefined
  const told = new Set((reader ? await heard(reader, shown) : shown).map(r => r.id))
  return { cursor: shown.at(-1)?.id ?? head, more: rows.length > 10, broadcasts: shown.filter(r => told.has(r.id)).map(row => {
    const d = JSON.parse(row.data)
    if (row.kind === 'wait_held') return { id: row.id, kind: 'wait', repository: `${row.owner}/${row.repo}`, on: String(d.on), until: clean(d.until, 200), said: clean(d.said, 200),
      at: new Date(row.at).toISOString(), path: pageOf(String(d.on)) }
    if (row.kind !== 'pr_merged') {
      const at = `/${row.owner}/${row.repo}`, file = d.branch && d.path ? `${seg(String(d.branch))}/${seg(String(d.path))}` : ''
      return { id: row.id, kind: 'mention', repository: `${row.owner}/${row.repo}`, by: row.actor, what: row.kind, ...(d.number ? { number: Number(d.number) } : {}),
        title: clean(d.title ?? d.path, 160), at: new Date(row.at).toISOString(), path: d.number ? `${at}/issues/${Number(d.number)}` : file ? `${at}/blob/${file}` : at }
    }
    return { id: row.id, kind: 'merge', repository: `${row.owner}/${row.repo}`, number: Number(d.number),
      title: clean(d.title, 160), base: String(d.base), at: new Date(row.at).toISOString(), path: `/${row.owner}/${row.repo}/issues/${Number(d.number)}` }
  }) }
}
