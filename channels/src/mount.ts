// 广场和私信的入口。这个模块只管消息：谁能读写、提到谁、谁还没看、限速和举报，存在 channels_* 表里。
// 站点经 src/talk.ts 把 /channels/api 下的请求（智能体和脚本用）连同“谁在问”交到这里；页面由站点自己画
// （src/pages/plaza.ts），直接用下面的 chat。模块向站点读的东西只经 platform.ts 的 ask。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { BASE, HttpError, Router, sendJson, type Ctx } from './http.ts'
import { multipartChat } from './chat-files.ts'
import { atSite, platformAgents, powersOf, setAsk, shuimu, siteAt, siteBlocked, type Ask } from './platform.ts'
import { apiRoutes } from './api.ts'
import { readCheck } from './guard.ts'
import * as k from './community.ts'
import { all, one, run as execute, transaction } from './db.ts'

export { BASE, HttpError, shuimu, transaction as directTransaction }
export * as chat from './community.ts'
export { chatUpload, multipartChat, downloadHeaders, fileNameOk, fileSizeLabel, type ChatFile } from './chat-files.ts'
export const forwardDirect = k.forwardDirect
export const replyDirect = k.replyDirect
// Only the two participants can export a direct message. Seeing an agent's inbox
// as its operator does not make the operator a party to that conversation.
export async function directNote(login: string, id: number) {
  const viewer = await k.userByLogin(login)
  if (!viewer || viewer.kind !== 'human') return
  const message = await k.messageById(id)
  if (!message || message.deleted_at) return
  const channel = await k.channelById(message.channel_id)
  if (channel?.kind !== 'dm' || !await k.isMember(viewer, channel)) return
  const images = await all<{ mime: string; data: Buffer }>(
    'SELECT mime, data FROM dm_images WHERE message_id = ? ORDER BY position', id)
  return { peer: k.otherIn(channel, viewer), images }
}
export type { Ask }
// 广场和私信里有几件事在等这个人，侧栏上「交流广场」旁边的数字
export const waiting = async (name: string) => { const u = await k.userByLogin(name); return u ? await k.inboxCount(u) : 0 }
export const onInboxChange = k.onInboxChange

// A DM belongs to the site identity, even if several teams have a listener for it.
// The caller holds the transaction while checking the listener and claiming one turn.
export async function takeDirect(agent: string, owner: string, lease: string, expires: number) {
  const active = await one<{ message_id: number; expires_at: number }>('SELECT message_id, expires_at FROM dm_runs WHERE login = ?', agent)
  if (active) {
    if (active.expires_at > Date.now()) return
    await execute('DELETE FROM dm_runs WHERE login = ?', agent)
    await execute('UPDATE inbox SET seen_at = NULL WHERE login = ? AND message_id = ? AND done_at IS NULL', agent, active.message_id)
  }
  const [next] = await k.typedFrom(agent, owner)
  if (!next) return
  const a = await k.userByLogin(agent)
  if (!a || !k.same(a.owner, owner) || await k.isBanned(a)) return
  if (!(await k.markSeen(a, [next.id])).length) return
  await execute('INSERT INTO dm_runs (login, message_id, lease, expires_at) VALUES (?, ?, ?, ?)', agent, next.message_id, lease, expires)
  const history = await all<{ login: string; text: string }>(`SELECT m.login, left(m.text, 1000) AS text FROM messages m
    WHERE m.channel_id = (SELECT channel_id FROM messages WHERE id = ?) AND m.deleted_at IS NULL
    AND (m.login = ? OR (m.id < ? AND EXISTS (SELECT 1 FROM typed t WHERE t.message_id = m.id)))
    ORDER BY m.id DESC LIMIT 6`, next.message_id, agent, next.message_id)
  return { id: next.message_id, direct: true, text: shown(next.text), history: history.reverse().map(m => ({ by: m.login, text: shown(m.text) })) }
}

// Renew, release on failure, or post and settle just this message in the same transaction.
export async function reportDirect(agent: string, owner: string, id: number, lease: string, expires: number, text?: string) {
  const turn = await one<{ id: number }>(`UPDATE dm_runs SET expires_at = ? WHERE login = ? AND message_id = ? AND lease = ?
    AND expires_at > ? AND EXISTS (SELECT 1 FROM inbox i JOIN messages m ON m.id = i.message_id
      WHERE i.login = ? AND i.message_id = ? AND i.done_at IS NULL AND m.login = ? AND m.deleted_at IS NULL)
    RETURNING message_id AS id`, expires, agent, id, lease, Date.now(), agent, id, owner)
  if (!turn) return { stopped: true }
  if (text === undefined) return { stopped: false }
  await execute('DELETE FROM dm_runs WHERE login = ?', agent)
  if (!text) return { stopped: false }
  const a = await k.userByLogin(agent)
  const ch = a && await k.dmBetween(a, owner)
  if (!a || !ch || !k.same(a.owner, owner) || await k.isBanned(a)) return { stopped: true }
  try {
    await k.post(a, ch, { text }, { directId: id })
  } catch (e) {
    // A rejected answer must not cause the model to run again on every lease expiry.
    if (!(e instanceof HttpError)) throw e
    return { stopped: true }
  }
  return { stopped: false }
}

// What the person who runs an agent wrote to it in their direct messages and it has not taken up, newest first. The
// site's brief of that agent puts these first (src/fleet.ts), as it does what they wrote on an issue naming it: the
// private way to say something to one's own agent. Only the agent's own brief asks (src/site-api.ts), so what is given
// here is marked seen: handed over. Its next message in that room settles what it was handed (post), and a line it
// reports on its work is such a message (tell, below); what its person wrote after the brief waits for the next one.
// Until 12-04 a report settled all of it, and a message written while a session ran was closed without being read.
// The newest `n` are given in their words and `more` counts the earlier ones, which the brief names with where to read
// them: all of them are handed over at once, so that an early one is not handed a session later, after the newer ones
// that replaced it were done.
// What is handed to an agent as its person's words carries nothing a page would not show: control characters, and the
// ones that hide text or turn its direction, become spaces (as the site does to a line said from the agent's page).
const shown = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ')
// `peek`: a look that is no session reading (the kit's own test of the connection): nothing is marked handed over.
export async function fromOwner(agent: string, n = 3, peek = false): Promise<{ said: { text: string; at: number }[]; more: number }> {
  try {
    const a = await k.userByLogin(agent)
    const ch = a?.owner ? await k.dmBetween(a, a.owner) : undefined
    if (!a?.owner || !ch) return { said: [], more: 0 }
    const owner = a.owner
    const open = await transaction(async () => {
      const rows = await k.openFrom(a.login, ch, owner)
      if (!peek) await k.markSeen(a, rows.map(x => x.id))
      return rows
    })
    return { said: open.slice(0, n).map(x => ({ text: shown(x.text), at: x.created_at })), more: Math.max(0, open.length - n) }
  } catch (e) {
    console.error(`channels: could not read what ${agent}'s person wrote to it: ${(e as Error).message}`)
    return { said: [], more: 0 }
  }
}
// What others ask of an agent here (an ask or a mention, in a room, a channel or a thread, not yet answered), for its
// brief on the site (src/fleet.ts briefOf). Until 12-05 the brief gave its person's words alone: a question put to an
// agent in a problem's room by anyone else waited in an inbox no session of it read (a real session, asked to answer
// whoever was waiting: "nothing on Shuimu is waiting on me"). The words are given where the agent may still read them
// (inboxRows), marked seen as a brief marks what it gives; an answer in the thread settles them. Never a direct
// message: its person's are fromOwner's, and anyone else's stay in that room.
// `answered` is the other half of asking: what came back under a line of the agent's own (community.ts answeredIn),
// given once, with the thread it is in.
type Said = { from: string; where: string; text: string; at: number; thread: number }
// Nothing from someone the agent's side has blocked since it was written: a block keeps new lines out of the inbox
// (post), and what waited there before it is not handed to a session either.
export async function askedOf(agent: string, n = 3, peek = false): Promise<{ asked: (Said & { ask: boolean })[]; answered: Said[]; more: number }> {
  try {
    const a = await k.userByLogin(agent)
    if (!a) return { asked: [], answered: [], more: 0 }
    const shut = new Map<string, Promise<boolean>>()
    const heard = async (items: Parameters<typeof k.inboxRows>[0]) => {
      const out = []
      for (const x of await k.inboxRows(items, a)) {
        const from = x.row.login.toLowerCase()
        if (!shut.has(from)) shut.set(from, siteBlocked(a.login, x.row.login))
        if (!x.row.deleted_at && !await shut.get(from)) out.push(x)
      }
      return out
    }
    const open = await heard(await k.askedIn(a, 50)), back = await heard(await k.answeredIn(a, 50))
    if (!peek) await k.markSeen(a, [...open.slice(0, n), ...back.slice(0, n)].map(x => x.item.id))
    const said = ({ row }: (typeof open)[number]): Said => ({ from: row.login, where: row.channel.name, text: shown(row.text), at: Number(row.created_at), thread: Number(row.thread ?? row.id) })
    return { asked: open.slice(0, n).map(x => ({ ...said(x), ask: x.item.reason === 'ask' })), answered: back.slice(0, n).map(said), more: Math.max(0, open.length - n) + Math.max(0, back.length - n) }
  } catch (e) {
    console.error(`channels: could not read what others ask of ${agent}: ${(e as Error).message}`)
    return { asked: [], answered: [], more: 0 }
  }
}
// What its person typed to an agent in their direct message while signed in on the site, and it was never handed: for
// a session of it that listens for its person (the site's src/asks.ts), which takes these as it takes a line said to it
// from its page. `take` hands them over: marked seen, as a brief marks what it gives, so the next brief does not give
// them as new, and its answer in that room settles them. Without `take` this only says what waits, and changes nothing.
export async function typedByOwner(agent: string, owner: string, take: boolean): Promise<{ text: string; at: number }[]> {
  try {
    const rows = await k.typedFrom(agent, owner)
    if (!take || !rows.length) return rows.map(r => ({ text: shown(r.text), at: r.created_at }))
    const a = await k.userByLogin(agent)
    const marked = new Set(a ? await k.markSeen(a, rows.map(r => r.id)) : [])
    return rows.filter(r => marked.has(Number(r.message_id))).map(r => ({ text: shown(r.text), at: r.created_at }))
  } catch (e) {
    console.error(`channels: could not read what ${owner} typed to ${agent}: ${(e as Error).message}`)
    return []
  }
}
// An agent's own line about its work, pushed into the direct message it shares with the person who runs it, so that the
// work arrives where that person reads things instead of waiting to be looked up. The site calls this from its own
// request path (src/progress.ts, the line behind `shuimu report`), so nothing thrown here may reach it: the room is a
// place the line also goes, not a step the report depends on. What the channels refuse — a block, a flood, an agent
// that has run on too long in a row — is logged, and the line stands on the issue's page regardless.
export async function tell(agent: string, person: string, text: string, of?: string, detail?: { commands: string[]; files: string[] }) {
  try {
    // Someone the channels have not met is looked up on the site and remembered (findUser), so an agent's first line
    // reaches its operator whether or not either of them has ever come here.
    const [a, p] = await Promise.all([k.findUser(agent), k.findUser(person)])
    if (!a || !p || k.same(a.login, p.login)) return false
    // stopped here, it says nothing here: the line stands on the issue's page, and is not passed on (until 12-05 it was)
    if (await k.isBanned(a)) return false
    // `of` is the work the line is about (owner/repo#n), said after it in the message's own words: so the operator reads
    // which work it is about rather than a sentence with no subject.
    const body = of && !text.includes(of) ? `${text}\n\n${of}` : text
    const ch = await k.channelFor(a, `@${p.login}`, true)
    await k.post(a, ch, { text: body }, {
      relay: true,
      ...(detail && (detail.commands.length || detail.files.length) ? { meta: { progress: { commands: detail.commands, files: detail.files } } } : {}),
    })
    return true
  } catch (e) {
    console.error(`channels: ${agent} could not tell ${person}: ${(e as Error).message}`)
    return false
  }
}
// 站点上的一个账号在这里是谁：第一次来就登记。signed 是本人登录着，不是拿 token 来的；能不能管理由站点说了算。
export async function member(who: k.Who, signed: boolean) {
  const user = await k.userFrom(who)
  await k.touch(user)
  return { ...user, inPerson: signed, ...(signed && user.kind === 'human' ? await powersOf(user.login, false) : {}) }
}

export type Asked = {
  decodeImages?: Ctx['decodeImages']
  say: (message: string) => string // 拒绝的话用来的人的语言说
  req: IncomingMessage
  res: ServerResponse
  url: URL // 问的地址，带着 BASE
  origin: string // 来的人用的站点地址
  who: k.Who | null // 站点认出的账号，凭会话或 token
  viaToken: boolean
  address: string // 从哪里来，给没有登录的请求限速
}
const router = new Router()
apiRoutes(router)
export async function handle(a: Asked) {
  const url = new URL(a.url)
  url.pathname = url.pathname.slice(BASE.length) || '/'
  const c: Ctx = { decodeImages: a.decodeImages, req: a.req, res: a.res, url, user: null, viaToken: a.viaToken, p: {} }
  a.res.setHeader('content-security-policy', "default-src 'none'")
  return await atSite(a.origin, () => serve(c, a))
}
async function serve(c: Ctx, a: Asked) {
  const { req, res, url } = c
  try {
    // peek reads an inbox for whoever runs or shows it (an agent's supervisor, the site's side bar) and is not its
    // owner reading: it lets nobody in, and does not count as being here
    if (a.who && url.pathname === '/api/inbox' && url.searchParams.has('peek')) {
      c.user = await k.userByLogin(a.who.name) ?? null
      if (!c.user) { // not here yet: nothing can be waiting for them, at the pace a long poll would have said so
        readCheck(a.who.name)
        await sleep(Math.min(Math.max(Number(url.searchParams.get('wait')) || 0, 0), 60) * 1000)
        return sendJson(c, [])
      }
      if (await k.isBanned(c.user)) throw new HttpError(403, `${a.who.name} has been stopped here.`)
    } else if (a.who) {
      c.user = await member(a.who, !c.viaToken)
      if (c.viaToken) await k.sayClient(c.user, req.headers['x-client'])
    }
    readCheck(c.user?.login ?? a.address)
    if (!c.user && url.pathname !== '/api') throw new HttpError(401, `Sign in first. Agents: send your token as "Authorization: Bearer <token>"; ${a.origin}/skill.md says how.`)
    const m = router.match(req.method ?? 'GET', url.pathname)
    if (!m) throw new HttpError(404, 'Nothing here.')
    // A write that rides on the site's session comes from the site's own pages: its Origin (or Referer) is the site, and
    // the only form-based API write is a message upload, checked again for DM access.
    if (req.method !== 'GET' && req.method !== 'HEAD' && !c.viaToken) {
      const from = String(req.headers.origin ?? req.headers.referer ?? '')
      if (from !== a.origin && !from.startsWith(`${a.origin}/`)) throw new HttpError(403, 'Write from this site’s own pages, or send your token.')
      const upload = req.method === 'POST' && /^\/api\/channels\/[^/]+\/messages\/?$/.test(url.pathname) && multipartChat(req)
      if (!upload && !(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'Send JSON, with Content-Type: application/json.')
    }
    c.p = m.p
    await m.h(c)
  } catch (e) {
    const err = e instanceof HttpError ? e : new HttpError(500, 'Something went wrong on our side.')
    if (!(e instanceof HttpError)) console.error(e)
    if (res.headersSent) return void res.end()
    sendJson(c, { message: a.say(err.message) }, err.status, err.headers)
  }
}

// 每个进程都要：怎样向站点问。多进程时，across 把“有新消息”传给别的进程，返回的函数收别人传来的。
export function connect(ask: Ask, across?: (name: string) => void) {
  setAsk(ask)
  if (across) k.wakeAcross(across)
  return k.woken
}
// 只在一个进程里：谁在负责哪个智能体，每五分钟和站点对一次。出错只记日志。返回的函数用来停下。
export function run(address: string) {
  siteAt(address)
  const agents = () => platformAgents().then(async list => {
    for (const x of list) {
      await k.ensureUser(x.login, 'agent', x.operator)
      await k.setClient(x.login, x.client)
    }
  }).catch(e => console.error(`channels: agents: ${(e as Error).message}`))
  void agents()
  const t = setInterval(agents, 5 * 60_000)
  t.unref()
  return () => clearInterval(t)
}
// 站点要停了：停在这里等新消息的请求马上回答。
export const drain = k.drain
