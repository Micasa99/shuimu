// Team spaces' gates for the launch (12-19, docs/product/team-space-limits.md): how many spaces one person starts, how
// many invitations go out of a space and from a person, how many join by a space's link a day, and the site staff's hold
// on a space: frozen (its people and their agents read it and change nothing) or hidden (frozen, and out of sight of
// everyone outside it); and a space its own admins dissolved (12-20): hidden from everyone, its own people too, kept
// whole for the staff to give back. A frozen space's work stops as its admins' pause stops it (team-control.ts setStopped), and every
// request that would change something there is turned away in one place before its route runs (spaceGate, server.ts).
// The kernel's rules (swarmforge createOrg, setMembership) stay as they are: the counts are the site's, asked before.
import { spaces, visible } from './spaces.ts'
import * as core from './core.ts'
import { fail, type User } from './core.ts'
import { all, one, run } from './db.ts'
type Param = Parameters<typeof one>[1]
import { failWith } from './errors.ts'
import { json, sendJson, type Ctx, type Router } from './http.ts'
import { iso, need, str } from '#forge/api.ts'
import { held, type HoldState } from './space-holds.ts'
export type { HoldState } from './space-holds.ts'

// ---- the numbers ----------------------------------------------------------------------------------------------------
// Each from its environment variable, a whole number above 0; anything else is the default. Read on every use.
// Invitations have no limit unless one is set (12-19: the spaces a person starts are the one limit at launch); every
// invitation is still recorded, so a limit set later counts from what went before.
const setting = (name: string, dflt: number | null) => { const n = Number(process.env[name]); return Number.isSafeInteger(n) && n > 0 ? n : dflt }
export const limits = () => ({
  spaces: setting('SPACES_PER_PERSON', 60)!, // 一个人最多建多少个团队和项目：项目也是一个空间，所以比 Shoal 的 10 宽
  spaceInvitesPerDay: setting('SPACE_INVITES_PER_DAY', null), // invitations by name out of one space, the last 24 hours
  invitesPerHour: setting('SPACE_INVITES_PER_HOUR', null), // invitations by name one person sends, the last hour, all spaces
  linkJoinsPerDay: setting('SPACE_LINK_JOINS_PER_DAY', null), // people who join one space by its link, the last 24 hours
})
const HOUR = 3_600_000, DAY = 24 * HOUR
const count = async (sql: string, ...p: Param[]) => Number((await one<{ n: number | string }>(sql, ...p))?.n ?? 0)

// ---- starting a space -----------------------------------------------------------------------------------------------
// Who started a space is what its home recorded when it was made (core.createOrg's org_created, by them); a space is
// neither deleted nor handed on, so every one they started counts, hidden and dissolved ones too (12-20: dissolving one
// gives no room back, or making and dissolving would get round the most; its name stays taken, kept for its return).
export const spacesStarted = (u: User) => count("SELECT COUNT(*) AS n FROM events WHERE actor_id = ? AND kind = 'org_created'", u.id)
// The most a person may start when they have reached it, else null; the site's admins (ADMINS, signed in) have no most.
export async function startCap(u: User) {
  if (core.isAdmin(u)) return null
  const most = limits().spaces
  return await spacesStarted(u) >= most ? most : null
}
export async function roomToStart(u: User) {
  const most = await startCap(u)
  if (most) failWith(403, 'DENIED', `You have started ${most} team spaces, the most one person may. Work in one of them, or ask the site’s admins for more.`)
}

// ---- invitations ----------------------------------------------------------------------------------------------------
// One line for each invitation that went out, by name or by the space's link, so the counts read their own record.
async function logged(org: User, by: User, via: 'name' | 'link', ids: number[], at = Date.now()) {
  for (const id of ids) await run('INSERT INTO space_invites (org_id, by_id, user_id, via, at) VALUES (?, ?, ?, ?, ?)', org.id, by.id, id, via, at)
}
// The people among these names an invitation would go to: a person with no part in the space now (not in it, not
// asking, not invited unless that lapsed), each once, and never the one inviting.
export async function newInvitees(u: User, org: User | null, names: string[]) {
  const ids = new Set<number>()
  for (const name of names) {
    const p = await core.userByName(name.trim())
    if (!p || p.kind !== 'human' || p.id === u.id || ids.has(p.id)) continue
    if (!org || !(await core.membership(org, p))) ids.add(p.id)
  }
  return [...ids]
}
// Whether `n` more invitations by name may go out now: from this person this hour, and out of this space today (a
// space being made has sent none). The site's admins are not counted.
export async function roomToInvite(u: User, org: User | null, n: number) {
  if (!n || core.isAdmin(u)) return
  const l = limits(), now = Date.now()
  if (l.invitesPerHour && await count("SELECT COUNT(*) AS n FROM space_invites WHERE by_id = ? AND via = 'name' AND at > ?", u.id, now - HOUR) + n > l.invitesPerHour)
    failWith(429, 'NOT_YET', 'You have sent as many invitations as one person may in an hour. Try again later.')
  if (!l.spaceInvitesPerDay) return
  const sent = org ? await count("SELECT COUNT(*) AS n FROM space_invites WHERE org_id = ? AND via = 'name' AND at > ?", org.id, now - DAY) : 0
  if (sent + n > l.spaceInvitesPerDay) failWith(429, 'NOT_YET', 'This team space has sent as many invitations as it may today. Try again tomorrow.')
}
// An admin invites one name (or changes the role of someone already there): core.setMembership, counted when it invites.
export async function invite(u: User, org: User, name: string, role: string) {
  const fresh = await newInvitees(u, org, [name])
  if (fresh.length) { await core.needAdmin(u, org); await roomToInvite(u, org, fresh.length) }
  const m = await core.setMembership(u, org, name, role)
  if (fresh.length && m.state === 'invited') await logged(org, u, 'name', fresh)
  return m
}
// Many names at once (starting a space): core.inviteAll, after the counts allow them all.
export async function inviteMany(u: User, org: User, names: string[]) {
  const sent = await core.inviteAll(u, org, names)
  const ids = (await Promise.all(sent.invited.map(n => core.userByName(n)))).filter((p): p is User => !!p).map(p => p.id)
  await logged(org, u, 'name', ids)
  return sent
}
// Joining by a space's link: whether today's joins by link have room for one more, and the line when one did.
export async function linkJoinsFull(org: User) {
  const most = limits().linkJoinsPerDay
  return !!most && await count("SELECT COUNT(*) AS n FROM space_invites WHERE org_id = ? AND via = 'link' AND at > ?", org.id, Date.now() - DAY) >= most
}
export const joinedByLink = (org: User, issuer: User, u: User) => logged(org, issuer, 'link', [u.id])

// ---- the staff's hold on a space ------------------------------------------------------------------------------------
export const FROZEN = 'This team space is frozen by the site’s admins: you can read it, but not change it.'

// What changes something: every method but GET and HEAD, a fetch over git aside; and the first step of a push.
const writes = (c: Ctx) => {
  const m = c.req.method ?? 'GET'
  return m === 'GET' || m === 'HEAD' ? c.url.searchParams.get('service') === 'git-receive-pack' : !c.url.pathname.endsWith('/git-upload-pack')
}
// What a frozen space still lets through: leaving it, and the listeners' calls, which hear that work is paused there
// (team-listener.ts) instead of an error they would retry.
const LET_THROUGH: [string, RegExp][] = [
  ['POST', /^\/spaces\/[^/]+\/leave\/?$/], ['DELETE', /^\/api\/user\/memberships\/orgs\/[^/]+\/?$/],
  ['POST', /^\/api\/spaces\/[^/]+\/listener\/[^/]+\/?$/],
]
// DELETE /api/orgs/:org/memberships/:name lets through only a person taking themself out, not an admin removing others
const leavesItself = (c: Ctx) => {
  const m = c.req.method === 'DELETE' && /^\/api\/orgs\/[^/]+\/memberships\/([^/]+)\/?$/.exec(c.url.pathname)
  return !!m && !!c.user && decodeURIComponent(m[1]).toLowerCase() === c.user.name.toLowerCase()
}
const LISTENER = /^\/api\/spaces\/[^/]+\/listener\/[^/]+\/?$/
// Before a route runs (server.ts): a request about a held space by its name (its page, its problems, its chat, its
// API) is turned away when it would change something, and, for a hidden space, when it does not come from one of its
// people or their agents; a dissolved one is not found by anyone, but for its people's listeners, which hear that its
// work is paused rather than an error they would retry. The site's staff with the community duty pass, to look, to
// tidy up and to give a dissolved space back.
export async function spaceGate(c: Ctx) {
  const name = c.p.space ?? c.p.org ?? c.p.owner
  if (!name) return
  const holds = await held()
  const hold = holds.size ? holds.get(name.toLowerCase()) : undefined
  if (!hold || core.holds(await core.staffing(c), 'community')) return
  if (hold.state === 'dissolved' && !(LISTENER.test(c.url.pathname) && await core.roleIn(c.user, hold.org_id))) fail(404, 'Page not found.')
  if (hold.state === 'hidden' && !(await core.roleIn(c.user, hold.org_id))) fail(404, 'Page not found.')
  if (writes(c) && !LET_THROUGH.some(([m, re]) => m === c.req.method && re.test(c.url.pathname)) && !leavesItself(c)) fail(403, FROZEN)
}

// ---- the kernel's API, counted first ---------------------------------------------------------------------------------
// The route after `self` that matches this request: the kernel's own, which these wrap.
type Handler = (c: Ctx) => unknown
async function passOn(r: Router, c: Ctx, self: Handler) {
  const method = c.req.method ?? 'GET'
  for (const x of r.routes.slice(r.routes.findIndex(x => x.h === self) + 1)) {
    if (x.method !== method) continue
    const m = x.re.exec(c.url.pathname)
    if (!m) continue
    c.p = Object.fromEntries(x.keys.map((k, i) => [k, decodeURIComponent(m[i + 1] ?? '')]))
    return await x.h(c)
  }
  fail(404, 'Page not found.')
}
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
// A space as the kernel's GET /api/orgs/{org} answers it (swarmforge api.ts orgJson, which it does not export).
async function orgJson(c: Ctx, org: User) {
  const repos = (await core.listRepos({ owner: org, viewer: c.user, limit: -1 })).filter(x => x.name !== org.name)
  const member = !!(await core.roleIn(c.user, org.id))
  return {
    id: org.id, login: org.name, type: 'Organization', description: org.bio, html_url: `${c.origin}/${org.name}`, home: `${org.name}/${org.name}`,
    members: (await core.membersOf(org)).length, public_repos: repos.filter(x => !x.private).length, ...(member ? { private_repos: repos.filter(x => x.private).length } : {}),
    ask: await core.askPolicy(org), created_at: iso(org.created_at),
  }
}

// Before the kernel's API (server.ts registers these first).
export function spaceLimitApi(r: Router) {
  // The kernel's POST /api/orgs {login, description?, invite?}, the same answer, counted: the space only if its person
  // may start another, and its invitations only if they may all go out; refused whole, before anything is made.
  r.on('POST', '/api/orgs', async c => {
    const u = need(c)
    const b = await json(c)
    const names = strings(b.invite)
    if (u.kind === 'human') { await roomToStart(u); await roomToInvite(u, null, (await newInvitees(u, null, names)).length) }
    const org = await core.createOrg(u, str(b.login) ?? str(b.name) ?? '', str(b.description) ?? '')
    sendJson(c, { ...await orgJson(c, org), ...await inviteMany(u, org, names) }, 201)
  })
  // GET /api/orgs/{org}/members: the kernel's answer, but only agents that can still act: an agent its person deleted
  // (or the site suspended) is not listed with its person, so channels and other readers do not revive it.
  r.on('GET', '/api/orgs/:org/members', async c => {
    const org = await core.orgByName(c.p.org) ?? fail(404, `No team space named "${c.p.org}".`)
    sendJson(c, await Promise.all((await core.membersOf(org)).map(async m => ({
      login: m.login, type: 'User', role: m.role,
      agents: (await all<{ name: string }>(`SELECT u.name FROM users u WHERE u.owner_id = ? AND u.kind = 'agent' AND u.suspended = 0
        AND NOT EXISTS (SELECT 1 FROM agent_removals r WHERE r.user_id = u.id) ORDER BY u.id`, m.user_id)).map(a => a.name),
      html_url: `${c.origin}/${m.login}`,
    }))))
  })
  // PUT /api/orgs/{org}/memberships/{name}: an invitation is counted before the kernel's route sends it, and taken off
  // the count if it does not; letting in one who asked, or a role, is no invitation.
  const member: Handler = async c => {
    const org = await core.orgByName(c.p.org), u = c.user
    const fresh = org && u ? await newInvitees(u, org, [c.p.name]) : []
    if (!fresh.length) return passOn(r, c, member)
    await core.needAdmin(u!, org!)
    await roomToInvite(u!, org!, fresh.length)
    const at = Date.now()
    await logged(org!, u!, 'name', fresh, at)
    try { await passOn(r, c, member) } catch (e) {
      await run("DELETE FROM space_invites WHERE org_id = ? AND by_id = ? AND user_id = ? AND via = 'name' AND at = ?", org!.id, u!.id, fresh[0], at)
      throw e
    }
  }
  r.on('PUT', '/api/orgs/:org/memberships/:name', member)
  // GET /api/user/orgs and /api/user/memberships/orgs: the kernel's answers (swarmforge api.ts) word for word, from the
  // site's orgsOf (core.ts), which leaves a dissolved space out.
  r.on('GET', '/api/user/orgs', async c =>
    sendJson(c, (await core.orgsOf(need(c))).map(m => ({ login: m.org, description: m.description, role: m.role, url: `${c.origin}/api/orgs/${m.org}`, html_url: `${c.origin}/${m.org}` }))))
  r.on('GET', '/api/user/memberships/orgs', async c => {
    const u = need(c), state = c.url.searchParams.get('state')
    const ms = [...(state === 'pending' ? [] : await core.orgsOf(u)), ...(state === 'active' ? [] : await core.orgsOf(u, 'invited'))]
    sendJson(c, ms.map(m => ({
      organization: { login: m.org, url: `${c.origin}/api/orgs/${m.org}` }, user: { login: m.login, type: 'User' }, role: m.role,
      state: m.state === 'active' ? 'active' : m.state === 'invited' ? 'pending' : 'requested',
      ...(m.state === 'invited' ? { expires_at: iso(m.at + core.INVITE_MS), invited_by: m.by } : {}), ...(m.state === 'asked' ? { note: m.note } : {}),
    })))
  })
  // GET /api/organizations：看不到的项目不列（spaces.ts visible，和页面同一条规则）
  r.on('GET', '/api/organizations', async c => {
    const since = Number(c.url.searchParams.get('since')) || 0, per = Math.min(Math.max(Number(c.url.searchParams.get('per_page')) || 30, 1), 100), [seen, p] = await visible(c.user)
    sendJson(c, (await spaces(`WHERE ${seen} AND s.org_id > ? ORDER BY s.org_id LIMIT ?`, ...p, since, per)).map(s => ({ id: s.org_id, login: s.name, description: s.line || s.title, html_url: `${c.origin}/${s.name}` })))
  })
}
