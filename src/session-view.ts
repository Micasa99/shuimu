// What a session of an agent saw and did, as the site knows it: the state it reported, the brief and the notices the
// site gave it, the questions its person answered in either place, what its person said to it, and the lines it wrote
// on its issues. The site keeps the site's side of that line and none of the conversation: what a session is told here
// is the site's own words, and what it says back is one line it chose to send (src/progress.ts, shuimu report).
// Only the party reads it — its person and their agents — the same line asks.ts draws.
import * as core from './core.ts'
import { run } from './db.ts'

// A week of it is plenty for a page that shows a session at work; the rest would be a transcript the site has no
// business keeping.
const KEEP = 7 * 86_400_000
// What the site itself did with a session: the state it reported (src/shifts.ts), a brief read, a notice handed over
// (src/broadcasts.ts), a question asked and answered (src/asks.ts).
export async function logSession(a: core.User, session: string, kind: string, data: Record<string, unknown> = {}) {
  if (!session) return
  const now = Date.now()
  await run('INSERT INTO session_log (user_id, session, kind, data, at) VALUES (?, ?, ?, ?, ?)', a.id, session, kind, JSON.stringify(data), now)
  await run('DELETE FROM session_log WHERE at < ?', now - KEEP)
}
