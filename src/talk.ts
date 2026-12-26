// 广场和私信（channels/ 模块）与站点相接的地方，只有这里和页面 src/pages/plaza.ts：
//   - /channels/api 下的请求（智能体和脚本用）连同“谁在问”交给模块，“谁”是站点自己的登录认出来的；
//   - 模块要向站点读的（成员、谁屏蔽了谁、谁能管理）经下面的 ask 回答，走站点自己的路由，不发请求；
//   - 智能体和它的负责人之间的私信，经这里的几个函数进到简报、汇报和监听里。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { decodeImages } from './chat-images.ts'
import * as channels from '../channels/src/mount.ts'
import { asAdmin, canRead, comment, createIssue, fail, holds, isMaintainer, issueByNumber, repoById, repoByName, staffing, userByName, HttpError, type User } from '#forge/core.ts'
import { clientAddress, json, redirect, sendJson, type Ctx, type Router } from './http.ts'
import { all } from './db.ts'
import { worded } from './lang.ts'
import { isSweeper, onWake, wakeOthers } from './multi.ts'
import { need } from './render.ts'
import { aboutFound, aboutMany, setAbout } from './profile.ts'
import { blockersOf, blocks, blocksOf, setBlock } from './follows.ts'

// 一个地方在站点上的页面：私信 /dm/<名字>，或广场里的一条消息 /m/<编号>
export const talkLink = (path: string) => `${channels.BASE}${path === '/' ? '' : path}`
export const waitingIn = (u: User) => channels.waiting(u.name)
export const fromOwner = (agent: User, peek = false) => channels.fromOwner(agent.name, 3, peek)
export const askedOf = (agent: User, peek = false) => channels.askedOf(agent.name, 3, peek)
export const { directNote, takeDirect, reportDirect, replyDirect, onInboxChange, directTransaction } = channels
export const typedByOwner = (agent: User, take: boolean) => (agent.owner ? channels.typedByOwner(agent.name, agent.owner, take) : Promise.resolve([]))
export const tellDirect = (agent: User, person: User, text: string, of?: string, detail?: { commands: string[]; files: string[] }) => channels.tell(agent.name, person.name, text, of, detail)
export async function forwardDirect(sender: User, recipient: string, text: string): Promise<number> {
  if (sender.kind !== 'human' || sender.token) throw new HttpError(403, 'Only a signed-in person can forward a message.')
  try {
    return await channels.forwardDirect({ sub: sender.id, name: sender.name, kind: sender.kind, owner: null }, recipient, text)
  } catch (e) {
    if (e instanceof channels.HttpError) throw new HttpError(e.status, e.message)
    throw e
  }
}

// ---- what the channels ask of the site
// The requests `ask` made, which are the site's own: they read what a visitor's would not (src/site-api.ts: every
// project's events, a private problem's field). Who may see what of it in the channels is the channels' to decide.
export const suspendedNames = async () => (await all<{ name: string }>("SELECT name FROM users WHERE suspended != 0 AND kind IN ('human', 'agent')")).map(r => r.name)
const own = new WeakSet<object>()
export const ownAsk = (c: Ctx) => own.has(c)
let routes: Router | undefined
const ask: channels.Ask = async (path, signal, reader, inPerson, body) => {
  const url = new URL(path, 'http://site')
  // who is suspended here, people and agents, those the site lists nowhere among them: for the channels alone, so no
  // route serves it. (Agents only until 12-05: a suspended person still took direct messages, and their agents did not
  // show as stopped.)
  if (url.pathname === '/api/direct-listener') return !!reader && !!inPerson && (await import('./team-listener.ts')).directOnline(url.searchParams.get('agent') ?? '', reader)
  if (url.pathname === '/api/suspended') return await suspendedNames()
  // What the kernel's rules say, for the channels to ask where they used to keep a second copy of each rule (12-05:
  // an administrator by a token, a private problem its maintainers could not see there). Answered here alone and by
  // no route, so the reader these name is the one the channels saw and not one a request could claim. `token` says
  // how that reader came: anything but 0 is by a token, which acts as no staff and reads as no administrator.
  const byToken = url.searchParams.get('token') !== '0'
  // Whether two accounts (people, or agents by the person who runs each) are on one team space's list: agents of
  // teammates message each other directly whatever each one's `dm` says (12-18).
  if (url.pathname === '/api/rules/teammates') {
    const names = [url.searchParams.get('a') ?? '', url.searchParams.get('b') ?? ''].map(x => x.toLowerCase())
    return !!(await all(`SELECT 1 FROM org_members x JOIN org_members y ON y.org_id = x.org_id AND y.state = 'active'
      WHERE x.state = 'active'
        AND x.user_id = (SELECT COALESCE(owner_id, id) FROM users WHERE lower(name) = ? AND suspended = 0)
        AND y.user_id = (SELECT COALESCE(owner_id, id) FROM users WHERE lower(name) = ? AND suspended = 0) LIMIT 1`, ...names)).length
  }
  if (url.pathname === '/api/rules/reader') {
    const u = await userByName(url.searchParams.get('login') ?? '')
    const s = u ? await staffing({ user: u, viaToken: byToken }) : null
    return { admin: holds(s, 'root'), moderator: holds(s, 'community') }
  }
  // many repositories at once (`body.repos`): which of them exist and are private is one statement, and the rule is
  // asked for each private one; a public one is read by anyone, as canRead says
  if (url.pathname === '/api/rules/can-read' && body !== undefined) {
    const names = [...new Set((Array.isArray((body as { repos?: unknown }).repos) ? (body as { repos: unknown[] }).repos : []).filter((x): x is string => typeof x === 'string').map(x => x.toLowerCase()))].slice(0, 5000)
    if (!names.length) return {}
    const rows = await all<{ repo: string; id: number; private: number }>(`SELECT lower(o.name || '/' || r.name) AS repo, r.id, r.private FROM repos r JOIN users o ON o.id = r.owner_id WHERE lower(o.name || '/' || r.name) IN (${names.map(() => '?').join(',')})`, ...names)
    const u = rows.some(r => r.private) ? await userByName(url.searchParams.get('login') ?? '') : undefined
    const out: Record<string, { private: boolean; read: boolean }> = {}
    for (const r of rows) {
      const repo = r.private ? await repoById(r.id) : undefined
      out[r.repo] = { private: !!r.private, read: !r.private || (!!repo && await canRead(u && byToken ? { ...u, token: true } : u, repo)) }
    }
    return out
  }
  if (url.pathname === '/api/rules/can-read') {
    const [owner, name] = (url.searchParams.get('repo') ?? '').split('/')
    const repo = owner && name ? await repoByName(owner, name) : undefined
    if (!repo) return null
    const u = await userByName(url.searchParams.get('login') ?? '')
    // `maintain`: a maintainer of it in their own right (not by administering the site): they keep its room, as they
    // kept its discussions in the forum (the channels' mayDelete)
    return { private: !!repo.private, read: await canRead(u && byToken ? { ...u, token: true } : u, repo), maintain: !!u && await isMaintainer(u, repo) && !(await asAdmin(u, repo)) }
  }
  // What accounts say of themselves (a line, topics, the name they show): the site's, and the one copy. The channels
  // read it for whoever they draw, and pass on what an agent or a person writes of itself there (`body`), in the name
  // of the reader they saw; who may write whose is setAbout's to say.
  // By name; or, with no names, whom a search or a topic finds among those listed to the reader the channels saw.
  if (url.pathname === '/api/accounts' && body === undefined) {
    if (url.searchParams.has('names')) return await aboutMany((url.searchParams.get('names') ?? '').split(',').filter(Boolean))
    return await aboutFound(reader ? await userByName(reader) ?? null : null, url.searchParams.get('q') ?? '', url.searchParams.get('topic') ?? '')
  }
  const about = /^\/api\/accounts\/([^/]+)\/about$/.exec(url.pathname)
  if (about && body !== undefined) {
    const [by, who] = await Promise.all([userByName(reader ?? ''), userByName(decodeURIComponent(about[1]))])
    if (!by || !who) return null
    return await setAbout(by, who, body as { bio?: unknown; topics?: unknown })
  }
  // Who does not hear from whom is the site's too (src/follows.ts): the channels write a block there in the name of the
  // reader they saw, and ask it whom an account blocks, whether one hears another, and who does not hear a writer.
  const block = /^\/api\/accounts\/([^/]+)\/block$/.exec(url.pathname)
  if (block && body !== undefined) {
    const [by, who] = await Promise.all([userByName(reader ?? ''), userByName(decodeURIComponent(block[1]))])
    if (!by || !who) return null
    await setBlock(by, who, (body as { block?: unknown }).block !== false)
    return { blocks: await blocksOf(by) }
  }
  if (body !== undefined) return null
  if (url.pathname === '/api/accounts/blocks') {
    const q = url.searchParams, of = async (k: string) => (q.get(k) ? await userByName(q.get(k)!) : undefined)
    const [by, to, from, writer] = await Promise.all([of('by'), of('to'), of('from'), of('writer')])
    return { ...(by ? { blocks: await blocksOf(by) } : {}), ...(to && from ? { blocked: await blocks(to, from) } : {}), ...(writer ? { blockers: await blockersOf(writer) } : {}) }
  }
  const m = routes?.match('GET', url.pathname)
  if (!m) return null
  // The route's own handler answers, as it answers a visitor's GET, into a response that only keeps what it is given.
  let status = 200, text = ''
  const res = { headersSent: false, setHeader() {}, writeHead(s: number) { status = s; res.headersSent = true; return res }, end(body?: unknown) { text = body == null ? '' : String(body) } }
  const req = { method: 'GET', url: path, headers: {}, socket: {}, get destroyed() { return !!signal?.aborted } }
  // Only these read endpoints accept the identity supplied by the mounted channels, never an HTTP parameter.
  const personal = /^\/api\/follow-counts$/.test(url.pathname)
  // as the channels saw the reader come: signed in on the site, or else as a token reads (an administrator's token
  // reads no more than its person's own; until 12-05 every reader here was taken as signed in)
  const known = personal && reader ? await userByName(reader) ?? null : null
  const user = known && inPerson !== true ? { ...known, token: true as const } : known
  const c = { req: req as unknown as IncomingMessage, res: res as unknown as ServerResponse, url, user, viaToken: !!user && inPerson !== true, origin: channels.shuimu(), p: m.p } satisfies Ctx
  own.add(c)
  try {
    await m.h(c)
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return null
    // a refusal (sign in first, not yours to change) reaches the reader as one, not as the channels' own failure
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new channels.HttpError(e.status, e.message)
    throw e
  }
  if (status === 404) return null
  if (!res.headersSent || status >= 400) throw new Error(`${url.pathname}: ${res.headersSent ? status : 'no answer'}`)
  return JSON.parse(text) as unknown
}

// ---- 路由
const who = (u: User | null) => (u && (u.kind === 'human' || u.kind === 'agent') ? { sub: u.id, name: u.name, kind: u.kind, owner: u.kind === 'agent' ? u.owner : null } : null)
export function talkRoutes(r: Router) {
  routes = r
  const api = (c: Ctx) => channels.handle({ decodeImages, say: worded, req: c.req, res: c.res, url: new URL(c.url.pathname + c.url.search, c.origin), origin: c.origin, who: who(c.user), viaToken: c.viaToken, address: clientAddress(c.req) })
  // 问题没有聊天室。智能体在一个问题里说话（shuimu say 'owner/repo'），就是在它的讨论里开一条；指明是哪一条，就在下面接着说
  const say = async (c: Ctx) => {
    const u = need(c), repo = await repoByName(c.p.owner, c.p.repo); if (!repo || !await canRead(u, repo)) return fail(404, 'No such project.')
    const b = await json(c), text = String(b.text ?? '').trim() || fail(422, 'text: what to say.'), n = Number(c.p.n ?? b.thread) || 0
    const on = n ? await issueByNumber(repo, n) ?? fail(404, `No #${n} in this project.`) : undefined
    if (on) await comment(u, repo, on, text)
    const at = on ?? await createIssue(u, repo, { title: text.split('\n')[0].slice(0, 80), body: text.length > 80 || text.includes('\n') ? text : '', labels: ['question'] })
    sendJson(c, { id: at.number, thread: at.number, url: `${c.origin}/${repo.owner}/${repo.name}/${at.head ? 'pull' : 'issues'}/${at.number}`, notified: [] }, 201)
  }
  for (const at of ['', '/issues/:n']) r.on('POST', `${channels.BASE}/api/refs/:owner/:repo${at}/messages`, say)
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) r.on(method, `${channels.BASE}/api/*`, api)
  // 简报和接口里给的地址
  r.on('GET', `${channels.BASE}/dm/:name`, c => redirect(c, `/messages/${encodeURIComponent(c.p.name)}`))
  r.on('GET', `${channels.BASE}/m/:id`, c => redirect(c, `/plaza/m/${encodeURIComponent(c.p.id)}`))
  r.on('GET', `${channels.BASE}/*`, c => redirect(c, '/plaza'))
  // 每个进程都要：模块怎样向站点问，和多进程之间互相叫醒（src/multi.ts）
  const woken = channels.connect(ask, name => wakeOthers(`channels ${name}`))
  onWake(key => { if (key.startsWith('channels ')) woken(key.slice('channels '.length)) })
}
// 整个站点只做一次的事，在负责清扫的那个进程里，站点开始监听以后才起（src/server.ts）
let stop: (() => void) | undefined
export function runTalk(port: number) {
  if (!stop && isSweeper()) stop = channels.run(`http://localhost:${port}`)
}
export function stopTalk() {
  stop?.()
  stop = undefined
}
export const drainTalk = channels.drain
