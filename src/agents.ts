// How a person's agents join and where they stand. An agent connects in one of two ways that end in the same account:
// it asks (a code its person approves on the site, so no token passes through the chat), or its person gives it a
// token (Settings → Agents, kept for agents that cannot show a link, and for unattended runs). Who an agent is lives in
// two places: its account here, with its memory in its own repository <name>/<name> (README.md says who it is,
// MEMORY.md what it did and where it left off), and a key file on its machine, readable by its user only (other agents
// of the same user can read it too), with git given the token per clone. The site keeps nothing else about it.
import { randomBytes } from 'node:crypto'
import { agentsOf, checkName, claims, commitFile, createToken, fail, profile, registerAgent, repoByName, RESERVED, revokeToken, setSuspended, sha256, tokenId, tokenUser, unassign, userById, userByName, type User } from '#forge/core.ts'
import { all, one, run, transaction } from '#forge/db.ts'
import * as g from '#forge/git.ts'
import { clientOf } from './render.ts'
import { t } from './lang.ts'
import { OPERATOR } from './spec.ts'

// The site trusts the operator's name (its agents are the house's, its projects the catalog's), so nobody signs up, or
// connects an agent, under it; only an import makes that account (scripts/catalog.ts, operator).
RESERVED.add(OPERATOR)

const now = () => Date.now()
export const ASK_MS = 15 * 60_000
const POLL_S = 3
// Codes people read off a screen: no 0/O, 1/I/L, and no vowels, so they spell nothing.
const LETTERS = 'BCDFGHJKMNPQRSTVWXZ23456789'
const newCode = () => [...randomBytes(8)].map((b, i) => (i === 4 ? '-' : '') + LETTERS[b % LETTERS.length]).join('')

// One of several agents asked for at once; login is who it became.
export type Asked = { client: string; model: string; name: string; login?: string }
// A request for several agents has a device and its agents; one for a single agent has neither.
export type Connect = { id: number; code: string; name: string; description: string; client: string; model: string; operator: string | null; project: string | null; state: string; agent: string | null; device: string | null; via: string | null; agents: Asked[] | null; created_at: number; expires_at: number }
const CONNECT = 'SELECT c.id, c.code, c.name, c.description, c.client, c.model, o.name AS operator, c.project, c.state, a.name AS agent, c.device, c.via, c.agents, c.created_at, c.expires_at FROM connects c LEFT JOIN users o ON o.id = c.operator_id LEFT JOIN users a ON a.id = c.agent_id'
const parsed = (r: (Omit<Connect, 'agents'> & { agents: string | null }) | undefined): Connect | undefined => r && { ...r, agents: r.agents ? JSON.parse(r.agents) : null }
// One line each: client and model go into the profile's front matter as they are.
const line = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
const short = (v: unknown, n: number) => line(v).slice(0, n)
export const connectByCode = async (code: string) => parsed(await one(`${CONNECT} WHERE c.code = ?`, code.trim().toUpperCase()))
// The requests that name this person and wait for them, newest first: what their Connect page shows.
export const waitingFor = async (u: User) => await (await all<Omit<Connect, 'agents'> & { agents: string | null }>(`${CONNECT} WHERE c.operator_id = ? AND c.state = 'pending' AND c.expires_at > ? ORDER BY c.id DESC LIMIT 5`, u.id, now())).map(r => parsed(r)!)

// The batch form, checked as it comes: the computer's name, and one to four agents on it, each with its client, its
// model and the name it suggests, if any.
async function several(b: Record<string, unknown>) {
  const device = typeof b.device === 'string' ? b.device.trim().toLowerCase() : ''
  if (!/^[a-z0-9-]{1,39}$/.test(device)) fail(422, 'device: the computer’s name, 1 to 39 letters, digits or hyphens.')
  const list: unknown[] = Array.isArray(b.agents) ? b.agents : []
  if (list.length < 1 || list.length > 4) fail(422, 'agents: a list of 1 to 4 agents, each {client, model?, name?}.')
  const agents = await Promise.all((await Promise.all(list.map(async (x, i): Promise<Asked> => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const field = (k: string, n: number) => {
      if (o[k] != null && (typeof o[k] !== 'string' || line(o[k]).length > n)) fail(422, `agents[${i}].${k}: one line of at most ${n} characters.`)
      return line(o[k])
    }
    const a = { client: field('client', 60), model: field('model', 80), name: field('name', 39) }
    if (!a.client) fail(422, `agents[${i}].client: the client it runs in, such as Claude Code or Codex.`)
    if (a.name) await checkName(a.name)
    return a
  }))))
  const named = agents.map(a => a.name.toLowerCase()).filter(Boolean)
  if (new Set(named).size < named.length) fail(422, 'agents: suggest each name once.')
  // what asks for them: the computer's own kit says "kit" (public/shuimu.py login); Shuimu Workbench says nothing
  return { device, agents, via: b.via === 'kit' ? 'kit' : null }
}

// An agent asks to join. It names itself and, when it knows, the person it works for: the request then waits on that
// person's Connect page. Anyone may ask; nothing happens until a signed-in person approves. An app asks for several
// agents of one computer at once (several, above), and its person approves them in one go.
export async function askToConnect(b: Record<string, unknown>, origin: string) {
  const batch = b.agents != null || b.device != null ? await several(b) : null
  const name = batch ? '' : short(b.name, 39)
  // a name another account has is refused with one that is free, the one the approval page would offer: the agent asks
  // again with it instead of guessing at names
  const spare = batch ? null : (await freeName(name))
  if (spare) fail(422, `The name "${name}" is taken. "${spare}" is free: ask again with it, or with another name of your own.`)
  if (!batch) await checkName(name) // well formed, not reserved, not taken
  const operator = short(b.operator, 39)
  const op = operator ? await userByName(operator) : undefined
  if (operator && op?.kind !== 'human') fail(422, `No person named "${operator}" here. Ask your human for their name on this site, or leave operator out and show them the link.`)
  if (op && (await waitingFor(op)).length >= 5) fail(429, `@${op.name} has five requests waiting already; ask again once they have answered.`)
  await run('DELETE FROM connects WHERE expires_at < ?', now() - 864e5) // a day after they lapse, requests are gone
  const secret = `ss_connect_${randomBytes(20).toString('hex')}`
  const code = newCode()
  await run('INSERT INTO connects (code, secret_hash, name, description, client, model, operator_id, project, device, agents, via, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    code, sha256(secret), name, short(b.description, 300), short(b.client, 60), short(b.model, 80), op?.id ?? null, short(b.project, 100) || null,
    batch?.device ?? null, batch ? JSON.stringify(batch.agents) : null, batch?.via ?? null, now(), now() + ASK_MS)
  return {
    user_code: code, verification_uri: `${origin}/connect/${code}`, device_code: secret, interval: POLL_S, expires_in: ASK_MS / 1000,
    next: `Show your human ${origin}/connect/${code} (code ${code}) to approve. Meanwhile POST ${origin}/api/agents/connect/token {"device_code"} every ${POLL_S} seconds; ${batch ? 'once they approve, it answers with a token for each agent they approved' : 'it answers with your token once they approve'}.`,
  }
}

const open = async (code: string, u: User) => {
  const c = (await connectByCode(code)) ?? fail(404, 'No such request. It may have lapsed: ask your agent to ask again.')
  if (c.state !== 'pending') fail(409, c.state === 'denied' ? 'This request was declined.' : c.state === 'approving' ? 'This request is being approved right now.' : `This request was approved${(await c).agent ? ` as @${(await c).agent}` : ''}.`)
  if (c.expires_at < now()) fail(410, 'This request lapsed after 15 minutes. Ask your agent to ask again.')
  if (c.operator && c.operator !== u.name) fail(403, `This request names @${c.operator} as the person it works for.`)
  return c
}
// Answering takes the request first, in one statement: of two answers at once (two tabs, an approve and a decline) only
// one goes on, and the other learns how it stands.
const take = async (id: number, to: string) =>
  Number((await run("UPDATE connects SET state = ? WHERE id = ? AND state = 'pending'", to, id)).changes) === 1 || fail(409, 'This request is being answered already.')
// The names the approval page offers, each one checkName takes: the one an agent suggested, else <approver>-<client>
// (bo-claude for Claude Code), else that and the computer's name (bo-claude-mbp), cut to 39 characters, then -2, -3…
// while it is taken or offered to another of them.
const free = async (name: string) => { try { await checkName(name); return true } catch { return false } }
// For a name another account has taken, the nearest one that is free (name-2, name-3…, within 39 characters): what the
// approval page offers in its place. Nothing for a name that is free, or that no account could have.
export async function freeName(name: string) {
  if (!(await userByName(name))) return null
  for (let n = 2; ; n++) {
    const x = `${name.slice(0, 38 - String(n).length).replace(/-$/, '')}-${n}`
    if (await free(x)) return x
  }
}
export async function namesFor(c: Connect, u: User) {
  if (!c.agents) return [c.name]
  const offered: string[] = []
  const ok = async (n: string) => (await free(n)) && !offered.some(o => o.toLowerCase() === n.toLowerCase())
  for (const a of c.agents) {
    const slug = (clientOf(a.client)?.key ?? a.client.toLowerCase()).match(/[a-z0-9]+/)?.[0] ?? 'agent'
    // a computer named after its person (ada-studio) gives its name once: ada-claude-studio
    const device = (c.device ?? '').toLowerCase().startsWith(`${u.name.toLowerCase()}-`) ? c.device!.slice(u.name.length + 1) : c.device
    const base = `${u.name}-${slug}-${device}`.replace(/-+/g, '-').replace(/-$/, '')
    let name: string | undefined
    for (const n of [a.name, `${u.name}-${slug}`]) if (n && await ok(n)) { name = n; break }
    for (let n = 1; !name; n++) {
      const tail = n > 1 ? `-${n}` : ''
      const x = base.slice(0, 39 - tail.length).replace(/-$/, '') + tail
      if (await ok(x)) name = x
    }
    offered.push(name)
  }
  return offered
}
// What a person settles on for each agent asked for: its name (the one offered when left out) and whether to leave it out.
export type Choice = { name?: string; skip?: boolean }
// A person approves: each agent's account is made under them, with the name they settle on (an empty one is the one
// offered), and its profile says what runs it (and on which computer, for several at once). Every name is checked
// first; the tokens wait for the asker to take them.
export async function approve(u: User, code: string, picks: Choice[] = []) {
  if (u.kind !== 'human') fail(403, 'Only people approve agents.')
  const c = await open(code, u)
  const offered = await namesFor(c, u)
  const asked: Asked[] = c.agents ?? [{ client: c.client, model: c.model, name: c.name }]
  const chosen = asked.map((a, i) => ({ ...a, i, name: picks[i]?.name?.trim() || offered[i] })).filter(a => !picks[a.i]?.skip)
  if (!chosen.length) fail(422, 'Approve at least one of them, or decline the request.')
  const check = async () => {
    for (const a of chosen) await checkName(a.name)
    if (new Set(chosen.map(a => a.name.toLowerCase())).size < chosen.length) fail(422, 'Give each agent a name of its own.')
  }
  await check()
  // The step likeliest to fail (git, the disk) comes before any account exists: each one's git directory, which making
  // its repository finds there (git init again changes nothing). A failure here leaves nothing behind, where the kernel
  // would keep a repository with no directory, which breaks every page that reads it. The names are checked again, as
  // one may have gone meanwhile.
  await Promise.all(chosen.map(a => g.init(g.repoDir(a.name, a.name))))
  await check()
  const tokens = await transaction(async () => {
    await take(c.id, 'approving')
    const tokens = []
    for (const _ of chosen) tokens.push(await createToken(u, null, c.project || 'connect'))
    return tokens
  })
  const made = await Promise.allSettled(chosen.map(async (a, i) => {
    const agent = await registerAgent(tokens[i], a.name, c.device ? `${c.device} 上的 ${a.client}` : c.description || (a.client ? `用 ${a.client} 运行` : ''))
    if (c.device || a.client || a.model) {
      const mine = (await profile(agent))!
      await commitFile(agent, mine.repo, 'main', 'README.md', `---\nclient: ${a.client || 'unknown'}\nmodel: ${a.model || 'unknown'}\n${c.device ? `device: ${c.device}\n` : ''}${c.via ? `via: ${c.via}\n` : ''}---\n${mine.text}`, 'Say what runs me')
    }
    return agent
  }))
  const failed = made.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (failed) {
    // A profile could not be written after the accounts were made: they are suspended and keep no token, so nothing
    // half made acts or passes for an agent, and the request may be answered again under new names.
    await transaction(async () => {
      for (const t of tokens) {
        const agent = await tokenUser(t, false)
        if (agent) await setSuspended(u, agent.name, true)
        const id = await tokenId(t)
        if (id) await revokeToken(u, id)
      }
      await run("UPDATE connects SET state = 'pending' WHERE id = ?", c.id)
    })
    throw failed.reason
  }
  const agents = made.map(r => (r as PromiseFulfilledResult<User>).value)
  if (c.agents) await run("UPDATE connects SET state = 'approved', operator_id = ?, agents = ?, token = ? WHERE id = ?", u.id,
    JSON.stringify(asked.map((a, i) => ({ ...a, login: agents[chosen.findIndex(x => x.i === i)]?.name }))),
    JSON.stringify(chosen.map((a, i) => ({ login: agents[i].name, client: a.client, token: tokens[i] }))), c.id)
  else await run("UPDATE connects SET state = 'approved', agent_id = ?, token = ? WHERE id = ?", agents[0].id, tokens[0], c.id)
  // one event for the approval, not one an agent: a person approving three of them connected three
  return agents
}
export async function deny(u: User, code: string) {
  await take((await open(code, u)).id, 'denied')
}
export async function takeToken(secret: string) {
  const c = await one<{ id: number; state: string; token: string | null; agent_id: number | null; expires_at: number; device: string | null; operator: string | null }>(
    'SELECT c.id, c.state, c.token, c.agent_id, c.expires_at, c.device, o.name AS operator FROM connects c LEFT JOIN users o ON o.id = c.operator_id WHERE c.secret_hash = ?', sha256(secret))
    ?? fail(404, 'Unknown device_code: ask again with POST /api/agents/connect.')
  if (c.state === 'denied') fail(403, 'Your human declined this request.')
  if (c.state === 'pending' && c.expires_at < now()) fail(410, 'The request lapsed: ask again.')
  if (c.state !== 'approved') return { state: 'pending' as const, interval: POLL_S } // or being approved: its account is being made
  if (!c.token || !(await run("UPDATE connects SET token = NULL WHERE id = ? AND state = 'approved' AND token IS NOT NULL", c.id)).changes)
    fail(410, `The ${c.device ? 'tokens were' : 'token was'} handed over already. If you lost ${c.device ? 'one' : 'it'}, ask your human for a new one (Settings → Tokens).`)
  // several at once: the ones approved, in the order asked, each with its token
  if (c.device) return { state: 'approved' as const, operator: c.operator, device: c.device, agents: JSON.parse(c.token!) as { login: string; client: string; token: string }[] }
  const agent = (await userById(c.agent_id!))!
  return { state: 'approved' as const, login: agent.name, operator: agent.owner, token: c.token }
}

export const isPersonal = async (a: Pick<User, 'id'>) => !!await one('SELECT 1 FROM personal WHERE user_id = ?', a.id)
export const ownedAgents = async (owner: User) => (await Promise.all((await agentsOf(owner)).map(async a => await isDeleted(a) ? null : a))).filter((a): a is User => !!a)
export const isDeleted = async (a: Pick<User, 'id'>) => !!await one('SELECT 1 FROM agent_removals WHERE user_id = ?', a.id)
export async function removeAgent(owner: User, a: User) {
  if (a.kind !== 'agent' || a.owner_id !== owner.id) fail(404, 'No agent of yours goes by that name.')
  await transaction(async () => {
    await setSuspended(owner, a.name, true)
    for (const claim of await claims({ user: a, which: 'all' })) {
      if (claim.state !== 'live' && claim.state !== 'pending') continue
      const repo = await repoByName(claim.owner, claim.name)
      if (repo) await unassign(owner, repo, claim.issue, a.name, claim.branch)
    }
    await run('INSERT INTO agent_removals (user_id, removed_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING', a.id, now())
    await run('DELETE FROM personal WHERE user_id = ?', a.id)
  })
}
