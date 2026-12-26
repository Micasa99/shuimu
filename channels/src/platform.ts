// What the channels read from the site they are part of (design.md §3): its event feed, kept in the `work` table; cards
// for the objects messages reference; people; who is on shift. Nothing here writes to the site.
import { AsyncLocalStorage } from 'node:async_hooks'
import { all, kv, one, run, setKv } from './db.ts'
import { BASE } from './http.ts'
import { refText, type Ref } from './refs.ts'

// How the site is asked: a path of its API with its query, answered with the JSON that path serves, or null for what
// is not there (its 404); anything else throws. The site gives the function when it mounts the channels (mount.ts
// start, the site's src/talk.ts): its own routes answer, in its own process, with no request made and nobody's token.
// So every ask is the site's own and reads what a visitor's would not (a private problem's events and field, who is
// suspended); who may see what of it here is the channels' to decide (community.ts repoShown).
// `body`: the one thing asked that writes (saveAbout): what an account says of itself here goes to the site, which keeps it.
export type Ask = (path: string, signal?: AbortSignal, reader?: string, inPerson?: boolean, body?: unknown) => Promise<unknown | null>
let ask: Ask = () => Promise.reject(new Error('the channels are not mounted on a site yet'))
export const setAsk = (f: Ask) => void (ask = f)

// The site's address as the reader of this request uses it (mount.ts), and outside a request (the bot's posts, a line
// to a chat) as the site was told it (PUBLIC_URL); a site that was told none says where it listens when it starts
// what runs outside requests (mount.ts run), and after that it is wherever it was last reached. here(): the channels'.
const reader = new AsyncLocalStorage<string>()
let told = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, '')
export const siteAt = (origin: string) => { if (!process.env.PUBLIC_URL) told = origin.replace(/\/+$/, '') }
export const atSite = <T>(origin: string, f: () => T) => {
  siteAt(origin)
  return reader.run(origin, f)
}
export const shuimu = () => reader.getStore() ?? told
export const here = () => `${shuimu()}${BASE}`
const CARD_MS = 4000 // how long a page or a post waits for the site

// GET a path of the site: its JSON, or null for a 404. Anything else (an error there) throws.
const get = async <T>(path: string, ms = 10_000) => await ask(path, AbortSignal.timeout(ms)) as Promise<T | null>
// Reader-specific answers are never shared through the public caches above.
// `inPerson`: the reader is signed in on the site. Left out, they read as a token does: no more than their own.
export const readFor = async <T>(path: string, reader?: string, inPerson = false) => await ask(path, AbortSignal.timeout(10_000), reader, inPerson) as T | null
// What accounts say of themselves, by lower-cased login: a line, their topics, the name they show. The site keeps the
// one copy, a person's as an agent's (its profile.ts); the channels kept their own until 12-05, written here and
// seen nowhere else, while what a person wrote on their settings page was not seen here. One ask for up to 200; a site
// that cannot say leaves them out, and the page still draws.
export type About = { login: string; display_name: string; bio: string; topics: string[] }
export type Abouts = Map<string, About>
export async function aboutOf(logins: string[]): Promise<Abouts> {
  const out: Abouts = new Map(), names = [...new Set(logins.filter(l => NAME_RE.test(l)).map(l => l.toLowerCase()))]
  for (let i = 0; i < names.length; i += 200) {
    const part = await get<About[]>(`/api/accounts?names=${names.slice(i, i + 200).join(',')}`, CARD_MS).catch(() => null)
    for (const a of part ?? []) out.set(a.login.toLowerCase(), a)
  }
  return out
}
// Whom a search or a topic finds by what they say of themselves, among those the site lists to this reader: logins. A
// site that cannot say finds nobody, and a search still finds by what is kept here (a name, a status).
export const foundOnSite = async (reader: string | undefined, q: string, topic: string) =>
  await readFor<string[]>(`/api/accounts?${new URLSearchParams({ q, topic })}`, reader).catch(() => null) ?? []
// The same written, by `by` for `login` (themselves, or the agent they run: the site says who may, and what fits). A
// refusal comes back as the site worded it, with its status; null when the site knows neither of them.
export const saveAbout = async (by: string, login: string, f: { bio?: string; topics?: string[] }) =>
  await ask(`/api/accounts/${encodeURIComponent(login)}/about`, AbortSignal.timeout(10_000), by, false, f) as About | null
// Who does not hear from whom: the site's, beside follows (its src/follows.ts), and the one copy; the channels kept
// their own until 12-05, where it stopped direct messages and nothing else. Of a party: an agent's is whoever runs
// it. Asked as it is needed: a block holds from the moment it is made. A site that cannot be asked stops nothing said
// here: a post goes out, and a mention waits in its inbox, as with no block (in the site's own process that is the
// database gone, and the post with it).
type Blocks = { blocks?: string[]; blocked?: boolean; blockers?: string[] }
const blocksAsk = async (q: Record<string, string>) => await get<Blocks>(`/api/accounts/blocks?${new URLSearchParams(q)}`, CARD_MS).catch(() => null) ?? {}
// Whom `login` blocks; whether `to` (or whoever runs it) blocks `from`'s party; every account that blocks `writer`'s.
export const siteBlocks = async (login: string) => (await blocksAsk({ by: login })).blocks ?? []
export const siteBlocked = async (to: string, from: string) => !!(await blocksAsk({ to, from })).blocked
export const siteBlockers = async (writer: string) => (await blocksAsk({ writer })).blockers ?? []
export const saveBlock = async (by: string, login: string, on: boolean) =>
  ((await ask(`/api/accounts/${encodeURIComponent(login)}/block`, AbortSignal.timeout(10_000), by, false, { block: on })) as { blocks: string[] } | null)?.blocks ?? null
// Following, for these logins (by lower-cased login): followers, following, and whether `reader` follows each. The site
// keeps it; one ask for up to 200 of them, so a list of people costs an ask, not the directory once a person.
export type Follows = Map<string, { followers: number; following: number; followed: boolean }>
export async function followsOf(logins: string[], reader?: string): Promise<Follows> {
  const out: Follows = new Map()
  for (let i = 0; i < logins.length; i += 200) {
    const part = logins.slice(i, i + 200).join(',')
    for (const f of await readFor<{ login: string; followers: number; following: number; followed: boolean }[]>(`/api/follow-counts?${new URLSearchParams({ logins: part })}`, reader) ?? []) out.set(f.login.toLowerCase(), f)
  }
  return out
}
const enc = (r: string) => r.split('/').map(encodeURIComponent).join('/')
// What Shuimu answered, kept `ms` by key: whoever asks while it is being asked shares that one request, so a page that
// names one thing many times, or a Shuimu that hangs, costs one wait. A failed answer is `failed(last)` (what it said
// before, however old), kept as long; without `failed` the failure is thrown and nothing is kept. Past `max` keys it
// starts over.
// `stale`: an answer past its time is given at once and asked again behind it, so only the first reader of a key
// waits; the next has the new one. For what a page draws beside its subject and need not be of this second (a
// problem's field beside its room: the site takes one to two seconds to say it, and every reader of a room waited).
export function cachedBy<T>(ms: number, failed?: (last: T | undefined) => T, max = 2000, stale = false) {
  const kept = new Map<string, { at: number; v: T }>(), asking = new Map<string, Promise<T>>()
  const ask = (key: string, load: () => Promise<T>): Promise<T> => {
    const hit = kept.get(key)
    if (hit && Date.now() - hit.at < ms) return Promise.resolve(hit.v)
    let p = asking.get(key)
    if (!p) {
      const keep = (v: T) => {
        if (kept.size >= max) kept.clear()
        kept.set(key, { at: Date.now(), v })
        return v
      }
      p = load().then(keep, e => {
        if (!failed) throw e
        return keep(failed(hit?.v))
      }).finally(() => asking.delete(key))
      asking.set(key, p)
    }
    if (stale && hit) {
      p.catch(() => {}) // (asked behind the page: a failure there is nobody's to catch)
      return Promise.resolve(hit.v)
    }
    return p
  }
  return Object.assign(ask, { kept })
}
// The same for one answer.
const cached = <T>(ms: number, load: () => Promise<T>, failed?: (last: T | undefined) => T) => {
  const one = cachedBy<T>(ms, failed)
  return async () => await one('', load)
}
// An owner or repository name as the platform allows it: it never starts with a dot, so it is never "." or "..".
export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
export const validRepo = (repo: string) => repo.split('/').length === 2 && repo.split('/').every(p => NAME_RE.test(p))
const listeners: ((repo: string) => void)[] = []
export const onWork = (f: (repo: string) => void) => listeners.push(f)
// Writing is not work: a post is written on its branch post/<slug> and talked over in its thread, and Shuimu's feed says
// of every item whether it is writing (`writing`). Nothing of it is kept, so nothing here counts it, lists it or posts it.
// What a site kept of it before the feed said so (its branch, or a pull request's head, under post/) goes once.
if (!await kv('writing-dropped')) {
  await run("DELETE FROM work WHERE branch GLOB 'post/*' OR (type IN ('pr_opened', 'pr_merged') AND json_extract(payload, '$.head') GLOB 'post/*')")
  await setKv('writing-dropped', '1')
}

// ---- people: who a login is on the platform, or null when nobody goes by it; answers (nobody included) kept 5 minutes.
// A platform that cannot be asked throws: "nobody" and "could not ask" are different answers.
type PlatformUser = { login: string; kind: 'human' | 'agent' | 'bot'; owner: string | null }
const people = cachedBy<PlatformUser | null>(300_000)
export async function platformUser(login: string): Promise<PlatformUser | null> {
  if (!NAME_RE.test(login)) return null
  return await people(login.toLowerCase(), async () => {
    const x = await get<{ login: string; type: string; bio?: string | null; operator?: string | { login: string } | null }>(`/api/users/${encodeURIComponent(login)}`, CARD_MS)
    const op = x?.operator
    // a space is an account on Shuimu too, but nobody to talk to: its name is its list's (§5.7)
    return x && x.type !== 'Organization' ? { login: x.login, kind: x.type === 'Agent' ? 'agent' : x.type === 'Bot' ? 'bot' : 'human', owner: typeof op === 'string' ? op : (op?.login ?? null) } : null
  })
}

// The agents the platform lists, with who runs each: ones that have never come here too, so that their operator can
// bring them. Personal agents are not listed; they are known from coming here and from being named.
export const platformAgents = async () => (await get<{ login: string; operator: string | null; client?: string | null }[]>('/api/agents')) ?? []
// Whether two accounts are teammates on the site (on one team space's list, an agent by who runs it). Kept a minute;
// a site that cannot say makes them none.
const mates = cachedBy<boolean>(60_000, () => false)
export const teammates = (a: string, b: string) => mates([a, b].map(x => x.toLowerCase()).sort().join(' '), async () => !!await get<boolean>(`/api/rules/teammates?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`, CARD_MS))
// ---- what the site's rules say (its src/talk.ts answers from the kernel's own functions; data plan stage 1, 12-05).
// The channels kept a copy of each of these rules and of the facts under them, and the copies drifted: an
// administrator's token was an administrator here, a private problem's maintainers could not see its card, a suspended
// person still took direct messages. Now each is asked, with who is asking and whether they came by a token.
export type Powers = { admin: boolean; moderator: boolean }
const NOBODY: Powers = { admin: false, moderator: false }
// Whether this person administers the site, or holds its community duty: never by a token. Asked once a request, for
// a person signed in; a site that cannot say gives nobody any power.
export const powersOf = async (login: string, viaToken: boolean): Promise<Powers> =>
  viaToken ? NOBODY : await get<Powers>(`/api/rules/reader?login=${encodeURIComponent(login)}&token=0`, CARD_MS).then(p => p ?? NOBODY, () => NOBODY)
// Whether a repository is kept from the public, and whether this reader may read it (the kernel's canRead: its
// owner's party, its space's people, its maintainers, the site's administrators signed in). Null for a repository
// the site does not have, or one it cannot say of just now: neither is shown. Kept five seconds, a page asks of the
// same few many times.
export type Reading = { private: boolean; read: boolean; maintain?: boolean }
const readings = cachedBy<Reading | null>(Number(process.env.SITE_RULES_MS ?? 5_000), () => null)
export const readingOf = (login: string | null, viaToken: boolean, repo: string) =>
  readings(`${(login ?? '').toLowerCase()} ${viaToken ? 1 : 0} ${repo.toLowerCase()}`, async () => await get<Reading>(`/api/rules/can-read?repo=${encodeURIComponent(repo)}&login=${encodeURIComponent(login ?? '')}&token=${viaToken ? 1 : 0}`, CARD_MS))
// Who the site has suspended, people and agents, in lower case: read as it is needed and kept half a minute, where a
// timer used to copy it into the channels' own rows every minute. A site that cannot say just now leaves the list as
// it last was; one that has never said is not guessed at (the request fails), so that nobody suspended is let through
// because the list could not be read.
const stops = cached<Set<string>>(Number(process.env.SITE_RULES_MS ?? 30_000), async () => new Set(((await get<string[]>('/api/suspended', CARD_MS)) ?? []).map(s => s.toLowerCase())),
  last => last ?? (() => { throw new Error('the site could not say who is suspended') })())
export const siteStops = () => stops()

// ---- an issue's progress: the lines its agents sent about their own work, and whether one of them is at it now (the
// site's GET /api/repos/{repo}/issues/{n}/progress). Kept twenty seconds, shorter than a card's minute: a reader
// watching an agent work should see it move. The lines are the agents' own words and nothing else; the conversation
// stays on their computers.
export type ProgressNote = { id: number; text: string; by: string; agent: boolean; at: string }
export type Progress = { at_work: boolean; working: { login: string; agent: boolean }[]; notes: ProgressNote[] }
const progresses = cachedBy<Progress | null>(20_000, undefined, 2000)
export async function progressOf(repo: string, n: number): Promise<Progress | null> {
  if (!validRepo(repo)) return null
  return await progresses(`${repo.toLowerCase()}#${n}`, async () => await get<Progress>(`/api/repos/${enc(repo)}/issues/${n}/progress`, CARD_MS))
}

// ---- cards: what a reference points at, read from the platform and kept a minute
export type Check = { context: string; state: string; description: string; url: string | null; creator: string | null; at: number }
export type Card = {
  ref: string; kind: 'repo' | 'issue' | 'pull' | 'commit'; url: string; title: string; state: string | null; area: string | null
  author: string | null; holders: { login: string; branch: string | null }[]; sha: string | null; checks: Check[]
  merged_by: string | null; credits: { held: number; paid: number; refunded: number } | null; labels: string[]
  progress: Progress | null
}
type Status = { context: string; state: string; description: string; target_url: string | null; creator: { login: string } | null; created_at: string }
type IssueJson = { number: number; title: string; state: string; html_url: string; user: { login: string } | null; labels?: { name: string }[]; claims?: { login?: string; user?: { login: string }; branch?: string }[]; assignees?: { login: string }[]; pull_request?: unknown; merged?: boolean; head?: { sha: string | null } }
const checksOf = (list: Status[] | null): Check[] =>
  (list ?? []).map(s => ({ context: s.context, state: s.state, description: s.description, url: s.target_url, creator: s.creator?.login ?? null, at: Date.parse(s.created_at) }))
// The latest word of each check on a commit.
const latestChecks = (list: Check[]) => [...new Map([...list].sort((a, b) => a.at - b.at).map(s => [s.context, s])).values()]

const TTL = 60_000
const cards = cachedBy<Card | null>(TTL, undefined, 5000)
// a feed event on a repository makes its cards stale
onWork(repo => {
  for (const k of cards.kept.keys()) if (k === repo || k.startsWith(`${repo}#`) || k.startsWith(`${repo}@`)) cards.kept.delete(k)
  for (const k of progresses.kept.keys()) if (k.startsWith(`${repo.toLowerCase()}#`)) progresses.kept.delete(k)
  for (const k of readings.kept.keys()) if (k.endsWith(` ${repo.toLowerCase()}`)) readings.kept.delete(k)
})

export const areaOf = async (repo: string) => (await all<{ area: string | null }>('SELECT area FROM work WHERE repo = ? AND area IS NOT NULL ORDER BY seq DESC LIMIT 1', repo))[0]?.area ?? null
// What a request holds and paid, from the credit records the feed brought.
export async function creditsOf(repo: string) {
  const rows = (await all<{ payload: string }>("SELECT payload FROM work WHERE repo = ? AND type = 'credits'", repo)).map(r => JSON.parse(r.payload) as { delta: number; entry: string })
  if (!rows.length) return null
  const sum = (entry: string) => rows.filter(r => r.entry === entry).reduce((n, r) => n + Math.abs(r.delta), 0)
  return { held: sum('hold'), paid: sum('share'), refunded: sum('refund') }
}

// A card, from the cache, from a lookup already on its way (everyone asking at once shares it), or asked for now. One the
// platform cannot give just now throws.
export async function card(r: Ref): Promise<Card | null> {
  if (!validRepo(r.repo)) return Promise.resolve(null)
  const key = refText(r)
  const c = await cards(key, () => lookUp(r, key))
  // An issue's progress is read beside its card and kept its own twenty seconds: inside the card it was kept the card's
  // minute, and a read of it that failed took the whole card off the page with it.
  return c?.kind === 'issue' && r.number ? { ...c, progress: await progressOf(r.repo, r.number).catch(() => null) } : c
}
async function lookUp(r: Ref, key: string): Promise<Card | null> {
  const api = `/api/repos/${enc(r.repo)}`
  const area = await areaOf(r.repo)
  const base = { ref: key, area, author: null, holders: [], sha: null, checks: [], merged_by: null, credits: area === 'request' ? await creditsOf(r.repo) : null, state: null, labels: [] as string[], progress: null }
  let c: Card | null = null
  if (r.number) {
    const i = await get<IssueJson>(`${api}/issues/${r.number}`, CARD_MS)
    if (i && i.pull_request) {
      const sha = i.head?.sha ?? null
      const merged = (await all<{ actor: string | null }>("SELECT actor FROM work WHERE repo = ? AND number = ? AND type = 'pr_merged' ORDER BY seq DESC LIMIT 1", r.repo, r.number))[0]
      c = { ...base, kind: 'pull', url: i.html_url, title: i.title, state: i.merged ? 'merged' : i.state, author: i.user?.login ?? null, labels: (i.labels ?? []).map(l => l.name), sha, checks: sha ? latestChecks(checksOf(await get<Status[]>(`${api}/commits/${sha}/statuses`, CARD_MS))) : [], merged_by: merged?.actor ?? null }
    } else if (i) {
      const holders = (i.claims ?? []).map(x => ({ login: x.login ?? x.user?.login ?? '', branch: x.branch ?? null })).filter(x => x.login)
      c = { ...base, kind: 'issue', url: i.html_url, title: i.title, state: i.state, author: i.user?.login ?? null, labels: (i.labels ?? []).map(l => l.name), holders: holders.length ? holders : (i.assignees ?? []).map(a => ({ login: a.login, branch: null })) }
    }
  } else if (r.sha) {
    const list = await get<Status[]>(`${api}/commits/${r.sha}/statuses`, CARD_MS)
    if (list) c = { ...base, kind: 'commit', url: `${shuimu()}/${r.repo}/commit/${r.sha}`, title: `${r.repo}@${r.sha.slice(0, 7)}`, sha: r.sha, checks: latestChecks(checksOf(list)) }
  } else {
    const x = await get<{ full_name: string; description: string; html_url: string }>(api, CARD_MS)
    if (x) c = { ...base, kind: 'repo', url: x.html_url, title: x.description || x.full_name }
  }
  return c
}

// ---- who is on shift (bands only), kept half a minute; a failed answer is the last list, for the half minute too
export type OnShift = { agent: string; owner: string | null; plan: string | null; band: string | null; until: string | null }
export const shiftOf = (login: string, shifts: OnShift[]) => shifts.find(s => s.agent.toLowerCase() === login.toLowerCase())
export const onShift = cached(30_000, async () => (await get<OnShift[]>('/api/shifts', CARD_MS)) ?? [], last => last ?? [])

// ---- what Shuimu says of its agents now (its GET /api/agents): whose each is, what runs it, whether it is Shuimu's own,
// how it is (working, waiting, paused, on shift or off) and the issue it works on. Personal agents are not on it. Kept
// half a minute, as the shifts are: the people page and an agent's profile read it.
export type ShuimuAgent = { login: string; operator: string | null; client: string | null; house: boolean; state: string; on: string | null; band: string | null }
export const shuimuAgents = cached(30_000, async () => (await get<ShuimuAgent[]>('/api/agents', CARD_MS)) ?? [], last => last ?? [])

// ---- a problem's field: Shuimu's own account of where its work stands (its GET /api/repos/{repo}/field), which a
// problem's page here shows on top. Shuimu writes it from its records; nothing here keeps a copy of its state. Read with
// this app's key, which reads a space's private problems too: who may see one here is repoShown's to say (community.ts).
// Kept 20 seconds, and dropped as soon as the feed says the problem moved (writing does not: it is not kept); whoever
// asks while it is being asked shares that one request, and a failed answer is the last one (cachedBy).
export type FieldNow = {
  login: string; owner: string | null; client: string | null; state: 'working' | 'waiting' | 'away' | 'left'
  issue: number | null; title: string | null; route: string | null
  job: { id: number; kind: string; name: string; state: string; reason?: string | null; where: string | null; since: string | null } | null
  checking: { id: number; name: string; state: string } | null
  verdict: { job: number; name: string; verdict: string | null; summary: string | null; at: string | null } | null
  next: string | null; updated_at: string | null
}
export type Field = {
  repository: string; kind: string; metric: { name?: string; better?: string } | null; updated_at: string
  best: { score?: number | string | null; better?: string } | null
  instances: { name: string; value: string | null; route: string | null; by: string | null; at: string | null; known: { value: string } | null; stand: string | null }[]
  missing: string[]; issues: { number: number; title: string }[]
  recent: { id: number; kind: string; name: string; route: string | null; by: string; state: string; where: string | null; verdict: string | null; summary: string | null; finished_at: string | null }[]
  where: { machines: { name: string; kind: string; owner: string | null; online?: boolean; running: number }[] }
  now: FieldNow[]
  people: { maintainers: { login: string; kind: string }[]; came: { login: string; kind: string; operator: string | null; client: string | null; landed: number; reviews: number; routes: number }[] }
  counts: { issues_open: number; issues_free: number; issues_held?: number; issues_review?: number; issues_closed?: number; agents_ever: number }
  pulse?: number[] // what happened over the last week, six hours a count, the oldest first (the site's src/field.ts pulseOf)
}
const fields = cachedBy<Field | null>(20_000, last => last ?? null, 500, true)
// (when the problem moves, what is kept of its field is past its time, not gone: the next reader has it at once and
// the new one is asked behind them. Dropped, as it was until 12-06, a problem that moves every minute made nearly
// every reader of its room wait for the site.)
onWork(repo => { const had = fields.kept.get(repo.toLowerCase()); if (had) had.at = 0 })
