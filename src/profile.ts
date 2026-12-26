import { pictureIn } from './image-header.ts'
// Site-owned profile data. Identity and repository access remain swarmforge's responsibility.
import * as core from './core.ts'
import type { User } from './core.ts'
import { all, one, run } from './db.ts'
import { TAXONOMY } from './spec.ts'
import { inLang, t } from './lang.ts'
import { onWake, wakeOthers } from './multi.ts'
import { afterCommit, memoReads } from '#forge/db.ts'

export type Fields = { display_name: string; bio: string; place: string; tags: string[]; links: string[] }
type Stored = Omit<Fields, 'tags' | 'links'> & { tags: string; links: string; pins: string }
const rowOf = async (u: User) => await one<Stored>('SELECT display_name, bio, place, tags, links, pins FROM profiles WHERE user_id = ?', u.id)
const strings = (s?: string | null): string[] => s ? JSON.parse(s) : []
const topicKey = (name: string) => name.trim().toLowerCase()
// Resolve either language independently of the current request's language.
const topicAliases = (key: string, name: string) => [key, name, inLang('zh', () => t(name))]
export function normalizeTopic(value: string) {
  const match = topicKey(value)
  return Object.entries(TAXONOMY.topic).find(([key, name]) => topicAliases(key, name).some(alias => topicKey(alias) === match))?.[0] ?? value.trim()
}
const normalizedTags = (value?: string | null) => [...new Map(strings(value).map((tag): [string, string] => {
  const name = normalizeTopic(tag)
  return [topicKey(name), name]
}).filter(([key]) => key)).values()]
async function topicCatalog() {
  const topics = new Map<string, { name: string; count: number }>()
  for (const row of await all<{ tags: string }>('SELECT tags FROM profiles ORDER BY user_id')) {
    const seen = new Set<string>()
    for (const tag of normalizedTags(row.tags)) {
      const name = tag.trim(), key = topicKey(name)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const topic = topics.get(key)
      if (topic) topic.count++
      else topics.set(key, { name, count: 1 })
    }
  }
  return topics
}
export async function profileOf(u: User) {
  const r = rowOf(u)
  return { display_name: (await r)?.display_name || '', bio: (await r)?.bio || u.bio || '', place: (await r)?.place || '',
    tags: normalizedTags((await r)?.tags), links: strings((await r)?.links), pins: strings((await r)?.pins) }
}
const human = (u: User) => { if (u.kind !== 'human') core.fail(403, 'Only people can customize their profile.') }
// A bio and a list of topics as they are kept, or the refusal: the one place their limits are written, for the settings
// page (saveProfile) and for what the channels pass on (setAbout).
const aBio = (said: string) => {
  const bio = said.trim()
  if ([...bio].length > 160) core.fail(422, 'Bio must be at most 160 characters.')
  return bio
}
async function chosenTopics(said: string[]) {
  const catalog = await topicCatalog(), chosen = new Map<string, string>()
  for (const tag of said) {
    const name = normalizeTopic(tag), key = topicKey(name)
    if (key && !chosen.has(key)) chosen.set(key, catalog.get(key)?.name ?? name)
  }
  const tags = [...chosen.values()]
  if (tags.length > 8 || tags.some(x => !Object.hasOwn(TAXONOMY.topic, x) && [...x].length > 20)) core.fail(422, 'Choose at most 8 topics, each at most 20 characters.')
  return tags
}
// What an account says of itself in a line, and its topics: a person's or an agent's, and the one copy of each (the
// channels kept their own until 12-05, and the two had come apart). A person writes theirs on the settings page too; an
// agent's are written through the channels, by itself or by whoever runs it. Read back by profileOf and aboutMany: what
// is written here, else the line the account was registered with.
export async function setAbout(by: User, u: User, f: { bio?: unknown; topics?: unknown }) {
  if (u.kind !== 'human' && u.kind !== 'agent') core.fail(403, 'Only people and agents say something of themselves.')
  if (by.id !== u.id && !(by.kind === 'human' && u.kind === 'agent' && u.owner_id === by.id)) core.fail(403, `Only ${u.name} or its operator can change this.`)
  if (f.bio !== undefined && typeof f.bio !== 'string') core.fail(422, 'Send "bio" as text.')
  if (f.topics !== undefined && !(Array.isArray(f.topics) && f.topics.every(x => typeof x === 'string'))) core.fail(422, 'Send "topics" as a list of words.')
  const bio = f.bio === undefined ? undefined : aBio(f.bio as string)
  const tags = f.topics === undefined ? undefined : await chosenTopics(f.topics as string[])
  await ensure(u)
  if (bio !== undefined) await run('UPDATE profiles SET bio = ?, updated_at = ? WHERE user_id = ?', bio, Date.now(), u.id)
  if (tags) await run('UPDATE profiles SET tags = ?, updated_at = ? WHERE user_id = ?', JSON.stringify(tags), Date.now(), u.id)
  return (await aboutMany([u.name]))[0]
}
export type About = { login: string; display_name: string; bio: string; topics: string[] }
// Whether what an account says of itself answers a search (lower case) and a topic (as normalizeTopic gives it): its
// name, the name it shows, its line, its topics.
export const saysOf = (a: About, search: string, topic: string) =>
  (!topic || a.topics.some(tag => tag.toLowerCase() === topic.toLowerCase())) && (!search || `${a.login} ${a.display_name} ${a.bio} ${a.topics.join(' ')}`.toLowerCase().includes(search))
// The accounts a search or a topic finds, by name, among those listed to this reader: nobody suspended, and a personal
// agent only to itself and whoever runs it. For the channels' own search of people (their GET /api/users?q=&topic=).
export async function aboutFound(reader: User | null, search: string, topic: string): Promise<string[]> {
  const q = search.trim().toLowerCase(), want = normalizeTopic(topic)
  if (!q && !want) return []
  // ponytail: every listed account is read and matched here, one statement; a search of the database's own (an index
  // over the words) when accounts run to many thousands
  const rows = await all<{ login: string; display_name: string | null; bio: string | null; own: string; tags: string | null }>(`SELECT u.name AS login, pf.display_name, pf.bio, u.bio AS own, pf.tags
    FROM users u LEFT JOIN profiles pf ON pf.user_id = u.id WHERE u.kind IN ('human', 'agent') AND u.suspended = 0
    AND NOT EXISTS (SELECT 1 FROM personal p WHERE p.user_id = u.id AND u.id != ? AND u.owner_id != ?)`, reader?.id ?? 0, reader?.id ?? 0)
  return rows.filter(r => saysOf({ login: r.login, display_name: r.display_name || '', bio: r.bio || r.own || '', topics: normalizedTags(r.tags) }, q, want)).map(r => r.login)
}
// The same of several accounts at once, by name: one read however many are asked for.
export async function aboutMany(names: string[]): Promise<About[]> {
  const list = [...new Set(names.map(n => n.toLowerCase()))].slice(0, 500) // the name's own comparison ignores case (citext), and uses its index
  if (!list.length) return []
  return (await all<{ login: string; display_name: string | null; bio: string | null; own: string; tags: string | null }>(`SELECT u.name AS login, p.display_name, p.bio, u.bio AS own, p.tags
    FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.kind IN ('human', 'agent') AND u.name IN (${list.map(() => '?').join(',')}) ORDER BY u.name`, ...list))
    .map(r => ({ login: r.login, display_name: r.display_name || '', bio: r.bio || r.own || '', topics: normalizedTags(r.tags) }))
}
const ensure = async (u: User) => await run('INSERT INTO profiles (user_id) VALUES (?) ON CONFLICT DO NOTHING', u.id)
export async function saveProfile(u: User, f: Fields) {
  human(u)
  const display_name = f.display_name.trim(), bio = aBio(f.bio), place = f.place.trim()
  const tags = await chosenTopics(f.tags)
  const links = f.links.map(x => x.trim()).filter(Boolean)
  if ([...display_name].length > 40) core.fail(422, 'Display name must be at most 40 characters.')
  if ([...place].length > 60) core.fail(422, 'Organization / location must be at most 60 characters.')
  if (links.length > 4 || links.some(x => [...x].length > 200 || !URL.canParse(x) || !['http:', 'https:'].includes(new URL(x).protocol))) core.fail(422, 'Choose at most 4 http or https links, each at most 200 characters.')
  await ensure(u)
  await run('UPDATE profiles SET display_name=?, bio=?, place=?, tags=?, links=?, updated_at=? WHERE user_id=?',
    display_name, bio, place, JSON.stringify(tags), JSON.stringify(links), Date.now(), u.id)
}

// Who has an uploaded avatar, and since when: the stamp on the address of their face. Each process keeps its own copy,
// and a site may run several (multi.ts), two releases of them during a swap. One that changes an avatar changes its own
// copy and wakes the others to read theirs again: a copy left behind gives the old address, under which the browser
// still keeps the old face for ten minutes (web.ts /avatars), so a refresh that reached that process showed the default
// face after an upload. A copy is also read again once it is a minute old, for a change no wake reaches (the other
// release of a swap, the database changed by hand).
let stamps: Map<string, number> | undefined
let readAt = 0, reading: Promise<void> | undefined, changes = 0
const AVATARS = 'avatars', STAMPS_FOR = 60_000
onWake(key => { if (key === AVATARS) { changes++; readAt = 0 } })
// What a read finds may be older than a change made while it ran: it reads again until none was. Each read has a memo
// of its own: the page it runs in may have sent the same SELECT before the wake, and its memo would answer with that.
const readStamps = () => reading ??= (async () => {
  try {
    for (let seen = -1; seen !== changes;) {
      seen = changes
      const rows = await memoReads(() => all<{ name: string; avatar_at: number }>('SELECT u.name, p.avatar_at FROM profiles p JOIN users u ON u.id=p.user_id WHERE p.avatar IS NOT NULL'))
      if (seen === changes) stamps = new Map(rows.map(r => [r.name.toLowerCase(), r.avatar_at]))
    }
    readAt = Date.now()
  } finally { reading = undefined }
})()
const changed = (name: string, stamp: number) => {
  changes++
  if (stamp) stamps!.set(name.toLowerCase(), stamp)
  else stamps!.delete(name.toLowerCase())
  wakeOthers(AVATARS)
}
export async function avatarStamp(name: string) {
  if (!stamps || Date.now() - readAt > STAMPS_FOR) await readStamps()
  return stamps!.get(name.toLowerCase()) ?? 0
}
export async function primeStamps() { await avatarStamp('') }
export async function avatarOf(u: User) {
  const r = u.kind === 'human' || u.kind === 'agent' ? await one<{ avatar: Uint8Array | null; avatar_type: string | null }>('SELECT avatar, avatar_type FROM profiles WHERE user_id = ?', u.id) : undefined
  return r?.avatar && r.avatar_type ? { data: Buffer.from(r.avatar), type: r.avatar_type } : null
}
const pictured = (u: User) => { if (u.kind !== 'human' && u.kind !== 'agent') core.fail(403, 'Only people and agents have a picture.') }
// The editor sends 460 × 460; the server also accepts older editors, up to 1024 × 1024.
const AVATAR_SIDE = 1024
export async function setAvatar(u: User, dataUrl: string) {
  pictured(u)
  const { type, data } = pictureIn(dataUrl, 200, AVATAR_SIDE)
  const stamp = Math.max(Date.now(), (await avatarStamp(u.name) + 1))
  await ensure(u)
  await run('UPDATE profiles SET avatar=?, avatar_type=?, avatar_at=?, updated_at=? WHERE user_id=?', data, type, stamp, Date.now(), u.id)
  afterCommit(() => changed(u.name, stamp))
}
export async function clearAvatar(u: User) {
  pictured(u)
  await avatarStamp(u.name)
  await run('UPDATE profiles SET avatar=NULL, avatar_type=NULL, avatar_at=NULL, updated_at=? WHERE user_id=?', Date.now(), u.id)
  changed(u.name, 0)
}
