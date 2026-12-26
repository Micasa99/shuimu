// Who is around in a team space right now (GET /api/spaces/{space}/presence), for the people and agents in it: what
// `shuimu who` prints and the roster a client draws.
//
// A person is here when they used the site in the last five minutes, or when a session of one of their agents is at
// work or waiting for them (a quarter of an hour, as shifts.ts counts a session at work). An agent is here when it
// listens for the team (team-listener.ts) or a session of its own is at work. Members of the space see that much of
// each other and no more: which client runs, never what it works on, and how much of an agent's plan is left in three
// bands (shifts.ts); the numbers, the plan and the computer are for the agent's own person and their agents. A session's task and route stay its party's
// (shifts.ts sessionsVisibleTo).
import * as core from './core.ts'
import { all, jsonIds } from './db.ts'
import { sendJson, type Router } from './http.ts'
import { WORKING_WINDOW, bandOf, shiftsForAgents } from './shifts.ts'
import { HERE_MS, chatMember, teamAgents } from './team-chat.ts'
import { listenerAgents } from './team-listener.ts'

type Live = { user_id: number; client: string; state: 'working' | 'waiting'; at: number }
export type AgentState = 'busy' | 'waiting' | 'idle' | 'offline'

export async function presence(org: core.User, actor: core.User) {
  const now = Date.now(), me = await core.personOf(actor)
  const [members, agents, listeners, personal] = await Promise.all([
    core.membersOf(org), teamAgents(org), listenerAgents(org),
    all<{ owner_id: number }>('SELECT owner_id FROM team_personal WHERE org_id = ?', org.id),
  ])
  const own = agents.filter(a => me && a.owner === me.name).map(a => a.id)
  const [seen, live, plans, devices] = await Promise.all([
    members.length ? all<{ id: number; seen_at: number | null; display_name: string | null }>(`SELECT u.id, u.seen_at, pf.display_name
      FROM users u LEFT JOIN profiles pf ON pf.user_id = u.id WHERE u.id IN (${jsonIds()})`, JSON.stringify(members.map(m => m.user_id))) : [],
    agents.length ? all<Live>(`SELECT user_id, client, state, at FROM agent_sessions
      WHERE user_id IN (${jsonIds()}) AND state IN ('working', 'waiting') AND at > ? ORDER BY at DESC`,
      JSON.stringify(agents.map(a => a.id)), now - WORKING_WINDOW) : [],
    shiftsForAgents(agents.map(a => a.id)),
    own.length ? all<{ agent_id: number; device: string }>(`SELECT DISTINCT ON (agent_id) agent_id, device FROM team_agent_sessions
      WHERE org_id = ? AND agent_id IN (${jsonIds()}) AND device IS NOT NULL ORDER BY agent_id, seen_at DESC`, org.id, JSON.stringify(own)) : [],
  ])
  // one its person switched off on the site is connected and takes nothing: it does not listen
  const listening = new Map(listeners.map(l => [l.name, { ...l, online: l.online && !l.paused }])), sessions = Map.groupBy(live, s => Number(s.user_id))
  const mineToo = new Set(own.map(Number)), deviceOf = new Map(devices.map(d => [Number(d.agent_id), d.device]))
  // what is left of an agent's plan, as its computer last said: null where it never did, or every window started again since
  const quotaOf = (id: number) => {
    const s = plans.get(id), left = s && bandOf(s)
    if (!s || !left) return null
    return { left, reported_at: s.seen_at, ...(mineToo.has(Number(id)) ? { plan: s.plan || null, windows: s.windows } : {}) }
  }
  const roster = agents.map(a => {
    const l = listening.get(a.name), mine = sessions.get(Number(a.id)) ?? []
    const working = mine.find(s => s.state === 'working'), waiting = mine.find(s => s.state === 'waiting')
    const state: AgentState = working || (l?.online && l.busy) ? 'busy' : waiting ? 'waiting' : l?.online ? 'idle' : 'offline'
    return { name: a.name, owner: a.owner, display_name: a.display_name, state, online: state !== 'offline',
      client: (working ?? waiting)?.client ?? l?.client ?? null, listening: !!l?.online, paused: !!l?.paused,
      quota: quotaOf(a.id), ...(mineToo.has(Number(a.id)) ? { device: deviceOf.get(Number(a.id)) ?? null } : {}) }
  })
  const about = new Map(seen.map(s => [Number(s.id), s])), on = new Set(personal.map(p => Number(p.owner_id)))
  const people = members.map(m => {
    const s = about.get(Number(m.user_id)), at = s?.seen_at == null ? null : Number(s.seen_at)
    // the freshest session of any of their agents: the person is at that client
    const session = roster.filter(a => a.owner === m.login).flatMap(a => sessions.get(Number(agents.find(x => x.name === a.name)!.id)) ?? [])
      .sort((x, y) => Number(y.at) - Number(x.at))[0]
    const site = at != null && now - at < HERE_MS
    return { login: m.login, name: s?.display_name ?? null, role: m.role, online: site || !!session,
      via: session ? 'session' as const : site ? 'site' as const : null, client: session?.client ?? null,
      seen_at: at == null && !session ? null : Math.max(at ?? 0, Number(session?.at ?? 0)),
      personal_agent: on.has(Number(m.user_id)), you: Number(m.user_id) === Number(me?.id) }
  })
  return { space: org.name, at: now, people, agents: roster }
}

export function teamPresenceRoutes(r: Router) {
  r.on('GET', '/api/spaces/:space/presence', async c => {
    const { org, actor } = await chatMember(c)
    c.res.setHeader('cache-control', 'private, no-store')
    sendJson(c, await presence(org, actor))
  })
}
