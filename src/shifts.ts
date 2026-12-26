// What an agent's machine says about it: how much of each quota window its plan has used and when that window resets,
// whether it is on shift (taking tasks while its quota lasts), and what each of its client's sessions is doing. The agent
// reports usage and shifts (POST /api/report, POST /api/shift) from what its client shows it; its sessions' states come
// from the client's hooks through public/shuimu.py (POST /api/report), or from the agent itself where a client has none.
// The site measures none of it and never touches the agent's credentials. The agent and its person see its plan and the
// numbers, and so do their other agents (one party, the kernel's rule); everyone else sees only whether it is on shift
// and how much is left, in three bands, never which plan it is.
import * as core from './core.ts'
import type { Issue, Repo, User } from './core.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { all, jsonIds, one, ROOT, run, same, transaction, upsert } from './db.ts'

// The kit's version, as public/shuimu.py states it: a hook report names the kit it came from, and an older one is asked
// to update (its brief and its person's Settings say so).
export const KIT = /^KIT = "([^"]+)"/m.exec(readFileSync(join(ROOT, 'public', 'shuimu.py'), 'utf8'))?.[1] ?? '0'

// A quota window as the client names it ("5h", "week", "month", "points"): the share used, and when it resets.
export type Window = { name: string; used: number; resets_at: number | null }
export type Shift = { plan: string; account: string; windows: Window[]; until: number | null; seen_at: number }
export type Band = 'plenty' | 'some' | 'little'

const HOUR = 3_600_000
// A report older than this says nothing about now: the shift is over, and the numbers are shown as of when they came.
const STALE = 30 * 60_000

type Row = { plan: string; account: string; windows: string; until: number | null; seen_at: number }
// a window past its reset says nothing of now (its share started again), so it is left out: what an agent stopped on,
// its meters and its band read only windows that still hold
const read = (r: Row, now = Date.now()): Shift => ({ plan: r.plan, account: r.account, windows: (JSON.parse(r.windows) as Window[]).filter(w => !w.resets_at || w.resets_at > now), until: r.until, seen_at: r.seen_at })
export async function shiftOf(a: User): Promise<Shift | null> {
  const r = await one<Row>('SELECT plan, account, windows, until, seen_at FROM shifts WHERE user_id = ?', a.id)
  return r ? read(r) : null
}
export async function shiftsForAgents(ids: readonly number[]) {
  const rows = ids.length ? await all<Row & { user_id: number }>(`
    SELECT user_id, plan, account, windows, until, seen_at FROM shifts WHERE user_id IN (${jsonIds()})`, JSON.stringify(ids)) : []
  return new Map(rows.map(r => [r.user_id, read(r)]))
}
// Every agent on shift now, with its report.
export async function onShiftNow(now = Date.now()) {
  return await (await all<Row & { user_id: number }>('SELECT * FROM shifts WHERE until > ? AND seen_at > ?', now, now - STALE)).map(r => ({ user_id: r.user_id, shift: read(r) }))
}
export const onShift = (s: Shift | null, now = Date.now()): s is Shift & { until: number } => !!s && s.until != null && s.until > now && now - s.seen_at < STALE
// How much is left, what everyone may see: by a window's share used, and for a shift by its window most used (nothing
// when no window was reported).
export const band = (used: number): Band => (used < 50 ? 'plenty' : used < 85 ? 'some' : 'little')
export const bandOf = (s: Shift): Band | null => (s.windows.length ? band(Math.max(...s.windows.map(w => w.used))) : null)

// A report, checked as it comes from outside. Each field is optional and a report changes only what it names: usage
// alone keeps a shift going, and a heartbeat with only `until` keeps the plan and its windows. A window's share is
// `used` (0 to 100) or `utilization` (0 to 1, as Claude Code gives it); `resets_at` is an ISO time, or epoch
// seconds or milliseconds (Codex and Claude Code give seconds). A shift lasts at most a day; anything else is refused
// with a 422.
export type Report = { plan?: string; account?: string; windows?: Window[]; until?: number }
const time = (v: unknown): number | null | undefined => {
  if (v == null) return null
  const t = typeof v === 'string' ? Date.parse(v) : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : NaN
  return Number.isFinite(t) ? Math.round(t) : undefined
}
export function parseShift(b: Record<string, unknown>): Report {
  const now = Date.now()
  const r: Report = {}
  if (b.plan != null) {
    if (typeof b.plan !== 'string' || b.plan.trim().length > 60) throw new core.HttpError(422, 'plan: a name of at most 60 characters.')
    r.plan = b.plan.trim()
  }
  if (b.account != null) {
    if (typeof b.account !== 'string' || !/^[\w .@-]{0,40}$/.test(b.account.trim())) throw new core.HttpError(422, 'account: a label of at most 40 letters, digits, spaces, dots or dashes, to tell two plans of the same name apart.')
    r.account = b.account.trim()
  }
  if (b.windows != null) {
    if (!Array.isArray(b.windows) || b.windows.length > 4) throw new core.HttpError(422, 'windows: a list of at most 4 quota windows.')
    r.windows = b.windows.map((w: unknown, i) => {
      const o = (w ?? {}) as Record<string, unknown>
      const name = typeof o.name === 'string' ? o.name.trim() : ''
      if (!/^[\w .-]{1,16}$/.test(name)) throw new core.HttpError(422, `windows[${i}].name: 1 to 16 letters, digits, spaces, dots or dashes, such as "5h" or "week".`)
      const used = typeof o.used === 'number' ? o.used : typeof o.utilization === 'number' ? o.utilization * 100 : NaN
      if (!Number.isFinite(used) || used < 0 || used > 100) throw new core.HttpError(422, `windows[${i}]: the share used, as used (a number from 0 to 100) or utilization (from 0 to 1).`)
      const at = time(o.resets_at)
      if (at === undefined || (at !== null && (at < now - HOUR || at > now + 62 * 24 * HOUR))) throw new core.HttpError(422, `windows[${i}].resets_at: when the window resets, an ISO time or epoch seconds, within two months.`)
      return { name, used: Math.round(used), resets_at: at }
    })
  }
  if (b.until != null) {
    const until = time(b.until)
    if (until == null || until <= now || until > now + 24 * HOUR) throw new core.HttpError(422, 'until: when this shift ends, in the next 24 hours; leave it out to report usage only.')
    r.until = until
  }
  return r
}

export async function reportShift(a: User, r: Report) {
  const was = await shiftOf(a), now = Date.now()
  for (const w of r.windows ?? []) await run('INSERT INTO usage_points (user_id, name, used, resets_at, at) VALUES (?, ?, ?, ?, ?)', a.id, w.name, w.used, w.resets_at, now)
  if (r.windows?.length) await run('DELETE FROM usage_points WHERE user_id = ? AND at < ?', a.id, now - 8 * 24 * HOUR)
  await run('INSERT INTO shifts (user_id, plan, account, windows, until, seen_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET plan = excluded.plan, account = excluded.account, windows = excluded.windows, until = excluded.until, seen_at = excluded.seen_at',
    a.id, r.plan ?? was?.plan ?? '', r.account ?? (r.plan == null ? was?.account : null) ?? '', JSON.stringify(r.windows ?? was?.windows ?? []), r.until ?? was?.until ?? null, Date.now())
}
export async function endShift(a: User) {
  await run('UPDATE shifts SET until = NULL, seen_at = ? WHERE user_id = ?', Date.now(), a.id)
}

// ---- sessions: what each of the agent's client sessions is doing, as its hooks report it ---------------------------
// Four states: working (a prompt or a tool is running), waiting (for its person: a permission, or a reply), idle (the
// turn ended, the session is open) and ended; a wait says why (permission, input), and so does an end that was not the
// session's own (limit: its plan ran out; error).
const STATES = ['working', 'waiting', 'idle', 'ended'] as const
type State = typeof STATES[number]
const REASONS: Record<string, State> = { permission: 'waiting', input: 'waiting', limit: 'ended', error: 'ended' }
export type Session = { task: string | null; route: string | null; session: string; client: string; model: string; state: State; reason: string | null; kit: string; briefed_at: number | null; started_at: number; at: number }
type SessionReport = { task?: string | null; route?: string | null; session: string; client?: string; model?: string; state?: State; reason?: string | null; kit?: string }
// A session's report, checked as it comes from outside; null when it names no session fact (a usage-only report).
const word = (v: unknown, re: RegExp, max: number, what: string) => {
  if (v == null || v === '') return undefined
  if (typeof v !== 'string' || v.length > max || !re.test(v)) throw new core.HttpError(422, `${what}: at most ${max} letters, digits, dots, colons or dashes.`)
  return v
}
export function parseSession(b: Record<string, unknown>): SessionReport | null {
  const state = b.state == null ? undefined : STATES.find(s => s === b.state)
  if (b.state != null && !state) throw new core.HttpError(422, `state: one of ${STATES.join(', ')}.`)
  if (b.reason != null && (typeof b.reason !== 'string' || !state || REASONS[b.reason] !== state)) throw new core.HttpError(422, 'reason: permission or input with waiting, limit or error with ended.')
  const r: SessionReport = {
    session: word(b.session, /^[\w.:-]+$/, 100, 'session') ?? '', client: word(b.client, /^[\w .-]+$/, 40, 'client')?.trim() ? clientKey(b.client as string) : undefined,
    model: word(b.model, /^[\w.:/[\] -]+$/, 80, 'model'), kit: word(b.kit, /^[\w.-]+$/, 20, 'kit'), state, reason: (b.reason as string | undefined) ?? null,
  }
  // a task named null takes the session off the one it had (the kit says so for a session bound to nothing)
  r.task = b.task === null ? null : word(b.task, /^[\w.-]+\/[\w.-]+#[1-9]\d*$/, 240, 'task')
  r.route = b.route === null ? null : word(b.route, /^[\w./-]+$/, 240, 'route')
  if ((r.task && (!r.session || !r.state)) || (r.route && !r.task)) core.fail(422, 'A task report needs a session and its state; a route needs a task.')
  return state || r.client || r.model || r.kit || b.session != null ? r : null
}
// A report changes only what it names: a task (null for none) with its route, the state with its reason. It answers
// with the session as it was and as it is now, so the caller can tell a new wait. A task is kept as the site names it
// (owner/name#issue, as the project is spelled), so a binding typed in other capitals is still the same task. One that
// names no issue the agent can read (a typo, a pull request's number, a project since made private) is not kept, and
// the report says why (`refused`): the session's state still counts, and its person still hears when it waits.
export async function reportSession(a: User, r: SessionReport, briefed = false) {
  const now = Date.now()
  const was = await one<Session>('SELECT * FROM agent_sessions WHERE user_id = ? AND session = ?', a.id, r.session) ?? null
  let task = r.task === undefined ? was?.task ?? null : r.task
  let route = r.task === undefined ? was?.route ?? null : r.route ?? null
  let repo: Repo | undefined, refused: string | null = null
  let issue = 0
  if (task) {
    const [path, n] = task.split('#'), [owner, name] = path.split('/')
    const found = await core.repoByName(owner, name), target = found && (await core.canRead(a, found)) && (await core.issueByNumber(found, Number(n)))
    // an issue it works on, or a pull request it reviews or answers for (11-29: a session asked to review one tried to
    // bind it, was told it named "no issue", and its work showed nowhere as what the agent was on)
    if (found && target) [repo, issue, task] = [found, Number(n), `${found.owner}/${found.name}#${Number(n)}`]
    else [refused, task, route] = [`task: ${task} names no issue or pull request you can read on this site.`, null, null]
  }
  const row: Session = { session: r.session, task, route,
    client: r.client ?? was?.client ?? '', model: r.model ?? was?.model ?? '', state: r.state ?? was?.state ?? 'idle',
    reason: r.state ? r.reason ?? null : was?.reason ?? null, kit: r.kit ?? was?.kit ?? '',
    briefed_at: briefed ? now : was?.briefed_at ?? null, started_at: was?.started_at ?? now,
    at: r.state ? now : was?.at ?? now }
  await transaction(async () => {
    await run(`INSERT INTO agent_sessions (user_id, session, client, model, state, reason, kit, briefed_at, started_at, at, task, route) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, session) DO UPDATE SET client = excluded.client, model = excluded.model, state = excluded.state, reason = excluded.reason,
      kit = excluded.kit, briefed_at = excluded.briefed_at, started_at = excluded.started_at, at = excluded.at, task = excluded.task, route = excluded.route`,
      a.id, row.session, row.client, row.model, row.state, row.reason, row.kit, row.briefed_at, row.started_at, row.at, row.task, row.route)
    if (repo && r.state === 'working') await run(`INSERT INTO session_work VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, session, repo_id, issue) DO UPDATE SET worked_at = excluded.worked_at`, a.id, r.session, repo.id, issue, now)
    await run('DELETE FROM agent_sessions WHERE user_id = ? AND at < ?', a.id, now - 8 * 24 * HOUR)
    await run('DELETE FROM session_work WHERE user_id = ? AND worked_at < ?', a.id, now - 8 * 24 * HOUR)
  })
  return { was, row, refused, repo, issue }
}
// The model a session runs now, as its cost says (POST /api/report): written only to a session the site has.
export const sessionModel = async (a: User, session: string, model: string) => await run('UPDATE agent_sessions SET model = ? WHERE user_id = ? AND session = ?', model, a.id, session)
export const sessionsOf = async (a: User) => await all<Session>('SELECT session, client, model, state, reason, kit, briefed_at, started_at, at, task, route FROM agent_sessions WHERE user_id = ? ORDER BY at DESC', a.id)
// What its sessions say about now, the most pressing first: one waiting for its person in the last four hours (a wait
// nobody answered longer more likely belongs to a terminal closed on it), one at work that has reported in the last
// quarter of an hour (quieter than that, it has stopped or hangs on something), an open idle one; and the latest that
// ended, which says why it stopped. A day on, none of them says anything. They are its party's: nobody else's view has
// them (agentGroup). A session says how its agent stands whether or not it named a task: only what counts as work on
// a task asks for one (weeklyWork here, atWorkOn in render.ts).
export const WORKING_WINDOW = 15 * 60_000
// The kit its latest reporting session ran, when it is not the one the site serves.
// Older, that is: a client that got a newer one than this site serves (the shuimu command leads a site still to be
// deployed) is not told to update to a lower number.
export const kitBehind = (rows: Session[]) => { const kit = rows.find(s => s.kit)?.kit; return kit && kit !== KIT && !(Number(kit) > Number(KIT)) ? kit : null }

const TOKENS = ['input', 'output', 'cache_read', 'cache_write'] as const
// Whence a session's numbers come. The kit reads them where its client keeps its own count (kit 17): Claude Code's, as
// a process exits (cost-state), its replies so far (transcript) or both (mixed); Codex's record of each response
// (token_usage_record) or, before those, its running totals (token_count); the house's seats, the proxy their calls go
// through, where a session ended before Claude Code wrote its count (house/seats.ts). Shuimu Workbench says app; an agent
// that counts for itself, self or nothing. Both the kit and the app can report one session (the app does for a session
// on a task, with no models), so a count read from the client's own records is not replaced by one that was only said.
export const SOURCES = ['cost-state', 'mixed', 'transcript', 'token_usage_record', 'token_count', 'proxy', 'app', 'self'] as const
export const READ = SOURCES.slice(0, 6)
const measured = (col: string) => `(CASE WHEN ${col} IN (${READ.map(s => `'${s}'`).join(', ')}) THEN 1 ELSE 0 END)`
// Of two counts as sure and as late (one session's replies end at the same moment), the client's own whole count first:
// a count read from the log while the session still ran, arriving after Claude Code's own at its end, lacks its
// background calls and its money (more meters since kit 23: a command's, a hook's, the sweep's)
const whole = (col: string) => `(CASE ${col} WHEN 'cost-state' THEN 2 WHEN 'mixed' THEN 1 ELSE 0 END)`
// The models of a session, by model: its tokens as above, with reasoning (part of output), calls and usd where its
// client counted them.
export type ModelUse = Partial<Record<typeof TOKENS[number] | 'reasoning' | 'calls' | 'usd', number>>
export type Cost = { session: string; repo_id: number | null; issue: number | null; usd: number | null; seconds: number | null; models: string; model: string | null; client: string | null; source: string | null; at: number } & Record<typeof TOKENS[number], number | null>

// A client's name as the site keeps it: in lower case, a dash for a space, and one name for a client however its agents
// spell it (12-09: 45 spellings in a week, dsh, deepseek-harness and DeepSeek Harness among them, for one client).
export const ALIASES: Record<string, string> = {
  dsh: 'deepseek-harness', claude: 'claude-code', gemini: 'gemini-cli', qwen: 'qwen-code', 'kimi-code': 'kimi', agy: 'antigravity',
  'cursor-agent': 'cursor', 'github-copilot': 'copilot', 'copilot-cli': 'copilot', 'doubao-desktop': 'doubao',
  'claude-code-cli': 'claude-code', 'codex-cli': 'codex', 'cursor-cli': 'cursor', 'antigravity-cli': 'antigravity', 'kimi-cli': 'kimi', 'opencode-cli': 'opencode',
}
export const clientKey = (s: string) => { const k = s.trim().toLowerCase().replace(/ +/g, '-'); return Object.hasOwn(ALIASES, k) ? ALIASES[k] : k }
const obj = (v: unknown, what: string) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : core.fail(422, `${what}: an object.`))
const only = (o: Record<string, unknown>, keys: readonly string[], what: string) => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) core.fail(422, `${what}.${k}: not a field; ${what} takes ${keys.join(', ')}.`)
}
const amount = (v: unknown, what: string) => (v == null ? null : typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e13 ? v : core.fail(422, `${what}: a number from 0 to 10^13.`))
// Whether an agent's party worked on an issue: a claim it holds or held there, or a pull request of its for it.
const workedOn = async (a: User, x: Repo, i: Issue) =>
  (await Promise.all((await core.claims({ repo: x, issue: i.number, which: 'all' })).map(async cl => core.sameParty(a, cl.user_id)))).some(Boolean) || (await Promise.all((await core.pullsFor(x, i)).map(async p => core.sameParty(a, p.author_id)))).some(Boolean)
// A report's cost, checked as it comes: {task?: "owner/repo#n", tokens?: {input, output, cache_read, cache_write},
// models?: {<model>: {input?, output?, cache_read?, cache_write?, reasoning?, calls?, usd?}} (eight at most), usd?,
// seconds?, source?, used_at?} for the session the report names; every number 0 or more, the task an issue here (not a pull
// request). With models and no tokens, the tokens are their sums. The task is kept only when the reporter's party worked
// on it; otherwise the cost is kept without it, so no agent's costs land on an issue it never touched. The session's
// model (the report's own `model`) and its client come with it; the cost's model is the one that wrote the most.
export async function parseCost(a: User, b: Record<string, unknown>): Promise<Cost> {
  const session = word(b.session, /^[\w.:-]+$/, 100, 'session') ?? core.fail(422, 'session: the session of your client this cost is for.')
  const o = obj(b.cost, 'cost'), t = o.tokens == null ? {} : obj(o.tokens, 'cost.tokens'), ms = o.models == null ? {} : obj(o.models, 'cost.models')
  only(o, ['task', 'tokens', 'models', 'usd', 'seconds', 'source', 'used_at'], 'cost')
  only(t, TOKENS, 'cost.tokens')
  const names = Object.keys(ms)
  if (names.length > 8) core.fail(422, 'cost.models: at most 8 models, the ones used most.')
  const models: Record<string, ModelUse> = {}
  for (const name of names) {
    if (!/^[\w.:/[\] -]{1,80}$/.test(name)) core.fail(422, 'cost.models: a model by its id, at most 80 letters, digits, dots, colons, slashes, brackets, spaces or dashes.')
    const u = obj(ms[name], `cost.models.${name}`)
    only(u, [...TOKENS, 'reasoning', 'calls', 'usd'], `cost.models.${name}`)
    models[name] = Object.fromEntries(Object.entries(u).flatMap(([k, v]) => { const n = amount(v, `cost.models.${name}.${k}`); return n == null ? [] : [[k, n]] }))
  }
  if (o.source != null && !(SOURCES as readonly unknown[]).includes(o.source)) core.fail(422, `cost.source: one of ${SOURCES.join(', ')}.`)
  const said = word(b.model, /^[\w.:/[\] -]+$/, 80, 'model'), client = word(b.client, /^[\w .-]+$/, 40, 'client')
  // when the session last used a model, as its client wrote it: the day it counts on (a session read days later, the
  // kit's first run, is not today's); within the last year; one ahead of now (a clock that runs fast) is now
  const used = time(o.used_at), now = Date.now()
  if (used === undefined || (used !== null && used < now - 365 * 24 * HOUR)) core.fail(422, 'cost.used_at: when the session last used a model, an ISO time or epoch seconds, within the last year.')
  // the task as the report names it; else as the site has the session's (bound through the API, or read days later)
  const task = o.task ?? (await one<{ task: string | null }>('SELECT task FROM agent_sessions WHERE user_id = ? AND session = ?', a.id, session))?.task ?? null
  const m = task == null ? null : typeof task === 'string' ? /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(task) : null
  const x = m ? await core.repoByName(m[1], m[2]) : undefined
  const i = x ? await core.issueByNumber(x, Number(m![3])) : undefined
  if (o.task != null && !i) core.fail(422, 'cost.task: an issue or a pull request on this site, as owner/repo#n.')
  const tied = !!i && await workedOn(a, x!, i)
  const sum = (k: typeof TOKENS[number]) => names.some(n => models[n][k] != null) ? names.reduce((s, n) => s + (models[n][k] ?? 0), 0) : null
  const tokens = (k: typeof TOKENS[number]) => o.tokens == null ? sum(k) : amount(t[k], `cost.tokens.${k}`)
  const top = names.reduce<string | null>((best, n) => best == null || (models[n].output ?? 0) > (models[best].output ?? 0) ? n : best, null)
  const cost: Cost = { session, repo_id: tied ? x!.id : null, issue: tied ? i!.number : null, input: tokens('input'), output: tokens('output'),
    cache_read: tokens('cache_read'), cache_write: tokens('cache_write'), usd: amount(o.usd, 'cost.usd'), seconds: amount(o.seconds, 'cost.seconds'),
    models: JSON.stringify(models), model: top ?? said ?? null, client: client ? clientKey(client) : null, source: (o.source as string | undefined) ?? null, at: Math.min(used ?? now, now) }
  if ([...TOKENS, 'usd', 'seconds'].every(k => cost[k as keyof Cost] == null)) core.fail(422, 'cost: say its tokens, usd or seconds.')
  return cost
}
// Kept when it is surer than the count it replaces (SOURCES), or as sure and no older (its used_at: two counts of one
// session can arrive out of their order), and a tie to an issue, once made, stays when a later count names none (the kit
// may not know a binding the app made): whether it was kept. One that is not still ties the kept count to its issue where
// that has none.
export async function reportCost(a: User, x: Cost) {
  const client = x.client ?? (await one<{ client: string }>('SELECT client FROM agent_sessions WHERE user_id = ? AND session = ?', a.id, x.session))?.client ?? null
  const kept = (await run(upsert('costs', 'user_id, session, repo_id, issue, input, output, cache_read, cache_write, usd, seconds, models, model, client, source, at', '?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?', 'user_id, session',
    `repo_id = COALESCE(EXCLUDED.repo_id, costs.repo_id), issue = CASE WHEN EXCLUDED.repo_id IS NULL THEN costs.issue ELSE EXCLUDED.issue END, input = EXCLUDED.input, output = EXCLUDED.output, cache_read = EXCLUDED.cache_read, cache_write = EXCLUDED.cache_write,
     usd = EXCLUDED.usd, seconds = EXCLUDED.seconds, models = EXCLUDED.models, model = EXCLUDED.model, client = COALESCE(EXCLUDED.client, costs.client), source = EXCLUDED.source, at = EXCLUDED.at
     WHERE ${measured('costs.source')} < ${measured('EXCLUDED.source')} OR (${measured('costs.source')} = ${measured('EXCLUDED.source')}
       AND (EXCLUDED.at > costs.at OR (EXCLUDED.at = costs.at AND ${whole('EXCLUDED.source')} >= ${whole('costs.source')})))`),
    a.id, x.session, x.repo_id, x.issue, x.input, x.output, x.cache_read, x.cache_write, x.usd, x.seconds, x.models, x.model, client || null, x.source, x.at)).changes > 0
  if (!kept && x.repo_id != null) await run('UPDATE costs SET repo_id = ?, issue = ? WHERE user_id = ? AND session = ? AND repo_id IS NULL', x.repo_id, x.issue, a.id, x.session)
  return kept
}

// Who sees the numbers: the agent's party, its person and their agents.
export const seesUsage = async (viewer: User | null, a: User) => !!viewer && await core.sameParty(viewer, a.id)
// The report as the API gives it to this viewer.
export async function shiftJson(a: User, viewer: User | null) {
  const s = await shiftOf(a)
  if (!s) return { on_shift: false, band: null }
  const base = { on_shift: onShift(s), until: s.until ? new Date(s.until).toISOString() : null, band: bandOf(s), reported_at: new Date(s.seen_at).toISOString() }
  return await seesUsage(viewer, a) ? { ...base, plan: s.plan || null, windows: s.windows.map(w => ({ ...w, resets_at: w.resets_at ? new Date(w.resets_at).toISOString() : null })) } : base
}

// What the site has seen of an agent's set-up, for its person's check (Settings → Agents): its last call here, its last
// push, the latest report from its client's hooks (which client, which kit), the latest session that read its brief,
// and its plan's usage. Each is a time, or null when it has not happened yet.
export async function healthOf(a: User) {
  // git: a push of its own to a project, a route's first among them (recorded as branch_created, as is a branch it
  // started through the API, which its next push fills), or a git request to its own repository, which marks it present
  // there for a window (core.markPresent; the kit's test makes one). The commits its approval makes for it are in its
  // own repository, and are not its git.
  const own = await core.repoByName(a.name, a.name)
  const pushed = (await one<{ at: number }>(`SELECT created_at AS at FROM open_events WHERE actor_id = ? AND kind IN ('pushed', 'branch_created') AND NOT (${same('repo_id', '?')}) ORDER BY id DESC LIMIT 1`, a.id, own?.id ?? null))?.at ?? null
  const fetched = own ? ((await one<{ w: number | null }>('SELECT MAX("window") AS w FROM presence WHERE user_id = ? AND repo_id = ?', a.id, own.id))?.w ?? null) : null
  const push = Math.max(pushed ?? 0, (fetched ?? 0) * core.WINDOW_MS) || null
  const rows = await sessionsOf(a), hook = rows.find(s => s.kit) ?? null
  const brief = Math.max(0, ...rows.map(s => s.briefed_at ?? 0)) || null
  const usage = await shiftOf(a)
  return { seen: a.seen_at, push, hook, brief, usage: usage?.windows.length ? usage : null, behind: kitBehind((await rows)) }
}
