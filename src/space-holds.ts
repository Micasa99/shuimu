// Which team spaces are held (space-limits.ts): frozen or hidden by the site's staff, or dissolved by their own admins
// (12-20). Held spaces are few: every process keeps the list a few seconds, so a request elsewhere costs no query. The
// process that changes a hold forgets the list at once; the others within TTL.
// Only db.ts here, so the site's core (core.ts) can leave dissolved spaces out of a person's spaces without a cycle.
import { all } from './db.ts'

export type HoldState = 'frozen' | 'hidden' | 'dissolved'
export type Hold = { org_id: number; name: string; state: HoldState }
const TTL = 5_000
let cached: { at: number; byName: Map<string, Hold> } | null = null
export async function held() {
  if (!cached || Date.now() - cached.at > TTL) {
    const rows = await all<Hold>('SELECT h.org_id, u.name, h.state FROM space_holds h JOIN users u ON u.id = h.org_id')
    cached = { at: Date.now(), byName: new Map(rows.map(r => [String(r.name).toLowerCase(), { ...r, org_id: Number(r.org_id) }])) }
  }
  return cached.byName
}
// The spaces their admins dissolved, by id: gone from every list of a person's spaces.
export async function dissolvedIds() {
  const ids = new Set<number>()
  for (const h of (await held()).values()) if (h.state === 'dissolved') ids.add(h.org_id)
  return ids
}
