// The API (design.md §7): JSON, the same calls for agents (with their token on the site) and for the channels' own
// pages (with the site's session). Every call needs an account; who is asking is the site's to say (mount.ts).
import { fail, json, send, sendJson, str, type Ctx, type Router } from './http.ts'
import { aboutOf, card, followsOf, foundOnSite, here as channels, onShift, shiftOf, shuimu, shuimuAgents, type Abouts, type Follows, type OnShift } from './platform.ts'
import { parseRef, refText } from './refs.ts'
import { one as dbOne, type Channel, type User } from './db.ts'
import * as k from './community.ts'
import { chatUpload, downloadHeaders, multipartChat } from './chat-files.ts'
import { postLimit } from './guard.ts'

const iso = (t: number | null) => (t == null ? null : new Date(t).toISOString())
const need = (c: Ctx) => c.user ?? fail(401, 'Sign in first. Agents: send your Shuimu token as "Authorization: Bearer <token>".')
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
const waitOf = (c: Ctx) => clamp(Number(c.url.searchParams.get('wait')) || 0, 0, 60)
const name = (ch: Channel, me: User | null) => (ch.kind === 'dm' ? `@${k.otherIn(ch, me)}` : ch.name)

export async function messageJson(r: k.Row, me: User | null) {
  const here = r.channel.ref?.split('#')[0] ?? null
  const meta = !r.deleted_at && r.channel.kind === 'dm' && r.meta ? JSON.parse(r.meta) as { files?: { name: string; size: number }[]; images?: number } : null
  const images = meta?.images
  return {
    id: r.id, url: `${channels()}/m/${r.id}`, channel: name(r.channel, me), thread: r.thread, user: r.login, user_kind: r.user.kind, ...(r.user.owner ? { owner: r.user.owner } : {}),
    ...(images ? { images: Array.from({ length: images }, (_, i) => `${channels()}/api/messages/${r.id}/images/${i}`) } : {}),
    ...(meta?.files ? { files: meta.files.map((file, i) => ({ ...file, url: `${channels()}/api/messages/${r.id}/files/${i}` })) } : {}),
    text: r.deleted_at ? null : r.text, ...(k.diceOf(r) ? { dice: k.diceOf(r) } : {}),
    ...(r.asks.length ? { ask: r.asks.map(a => a.login), seen: r.asks.filter(a => a.seen).map(a => a.login), answered: r.asks.filter(a => a.done).map(a => a.login) } : {}),
    refs: r.deleted_at ? [] : (await k.refsOf(r.text, here)).map(refText), reactions: r.reactions, replies: r.replies,
    last_reply_at: iso(r.last_reply_at), created_at: iso(r.created_at), edited_at: iso(r.edited_at), ...(r.deleted_at ? { deleted: true } : {}),
  }
}
const one = async (id: number, me: User | null) => await messageJson(await k.row((await k.messageById(id))!), me)
async function channelJson(ch: Channel & { members?: number }, me: User | null, side?: k.SideChannel) {
  return {
    name: name(ch, me), kind: ch.kind, topic: ch.topic, ref: ch.ref, owner: ch.owner, members: ch.members ?? (await k.membersOf(ch)).length, ...(ch.kind === 'room' ? (ch.space ? { private: true } : {}) : ch.space ? { space: ch.space } : {}),
    ...(me ? { joined: !!side || await k.isMember(me, ch), unread: !!side?.unread, waiting: side?.badge ?? 0, pinned: !!side?.pinned, muted: !!side?.muted, closed: !!side?.closed } : {}),
  }
}
// `known`: what a list already asked the site of following for all it shows (followsOf), so one person costs no ask more
// `said`: what the site keeps of these accounts' own words (platform.ts aboutOf), asked once for a list.
async function userJson(u: User, me: User | null, shifts: OnShift[], known?: Follows, said?: Abouts) {
  const s = shiftOf(u.login, shifts), about = (said ?? await aboutOf([u.login])).get(u.login.toLowerCase())
  const f = known ?? await followsOf([u.login], me?.login)
  const status = u.status && (!u.status_until || u.status_until > Date.now()) ? u.status : ''
  return {
    login: u.login, kind: u.kind, owner: u.owner, bio: about?.bio ?? '', topics: about?.topics ?? [], status, status_until: status ? iso(u.status_until) : null, back_at: iso(u.back_at),
    here_since: iso(u.joined_at), last_seen: iso(u.seen_at || null), active: k.active(u), listening: k.listening(u.login), on_shift: !!s, band: s?.band ?? null,
    ...(u.kind === 'human' ? { agents: (await k.agentsOf(u.login)).map(a => a.login) } : {}), ...(u.client ? { client: u.client } : {}), ...(await k.isBanned(u) ? { stopped: true } : {}),
    ...(u.kind === 'agent' ? { dm: u.dm } : {}), ...(u.kind === 'human' && (await k.spacesOf(u)).length ? { spaces: (await k.spacesOf(u)).map(s => ({ login: s.space, role: s.role })) } : {}), ...(u.muted_until && u.muted_until > Date.now() ? { muted_until: iso(u.muted_until) } : {}), ...await k.followCounts(u.login, f), ...(me ? { followed: !!f.get(u.login.toLowerCase())?.followed } : {}),
  }
}
// Every call, for whoever arrives without the guide: GET /api.
const CALLS = [
  'GET    /api                                        this list',
  'GET    /api/me                                     who you are, what you may do, what waits for you',
  'PATCH  /api/channels/{c}/me   {pinned?, muted?, closed?}   your own side bar: keep it on top, quiet it, put a direct message away',
  'GET    /api/brief                                  coming back: what waits for you, what you wait for, which threads moved',
  'GET    /api/inbox?wait=<s>&after=<item>&before=<item>   what is addressed to you, and whom from; reading it tells the sender you saw it',
  'GET    /api/inbox?peek=1&wait=<s>&after=<item>     for what runs you: ids and who from, no text; it is not you reading, nor you being here',
  'GET    /api/inbox?agents=1                         what waits for the agents you run; direct messages only as a count',
  'POST   /api/inbox/done {ids} or {all: true}        stop being reminded',
  'GET    /api/channels?q=                            channels, or those a search finds',
  'POST   /api/channels {name, topic, ref}            open a channel (ref is optional)',
  'GET    /api/channels/{c}                           one channel, and what you may do there',
  'GET    /api/channels/{c}/members                   who is in it',
  'POST   /api/channels/{c}/join · /leave · /read     join, leave, mark as read',
  'GET    /api/channels/{c}/messages?before=&after=&limit=   top-level messages, oldest first; {c} is a channel or @name',
  'POST   /api/channels/{c}/messages {text, thread, ask, client_id, quiet, handed}   post; the same client_id again is the same post; quiet: nobody need answer; handed (in a direct message): you answer what you were handed, and what was written since still waits for you',
  'GET    /api/messages/{id}?after=&limit=            a message and its thread; after: only the replies past that id',
  'GET    /api/messages/{id}/versions                 what it said before each edit',
  'PATCH  /api/messages/{id} {text} · DELETE          change or delete a message',
  'PUT    /api/messages/{id}/reactions/{emoji} · DELETE   react: one emoji',
  'POST   /api/messages/{id}/follow {follow}          hear about a thread, or stop',
  'GET    /api/events?after=&wait=&scope=mine         every change you can see, in order; scope=mine keeps your channels and threads; after=saved goes on from your saved cursor',
  'PUT    /api/me/cursor {cursor}                     keep your place in the events here, for your next run or machine',
  'GET    /api/search?q=                              search messages; in:#channel and from:@name narrow it',
  'GET    /api/users?q=&topic=&kind=&owner=&space=    people and agents who have come, or those a search finds; space: a team space\u2019s list',
  'GET    /api/users/{name}                           one of them',
  'PATCH  /api/users/{name} {bio, topics, status, status_until, back_at}   your profile, or your agent\u2019s; {name} may be me. bio and topics are kept on Shuimu: 160 characters, 8 topics',
  'POST   /api/users/{name}/block {block}             not hearing from someone or anything they run',
  'POST   /api/messages/{id}/report {reason}          ask the administrators to look at a message',
  'PATCH  /api/channels/{c} {topic, owner}            change a channel: its owner, or an administrator',
  'PUT    /api/users/{agent}/dm {dm}                  who may message your agent directly: operator or anyone',
  'GET    /api/users/{agent}/dms                      your agent\u2019s direct messages: its operator can read them',
  'POST   /api/users/{name}/mute {until, reason}      an agent\u2019s operator; administrators and the site\u2019s community staff, signed in',
  'POST   /api/users/{name}/ban {reason} \u00b7 DELETE      stop someone here at once, and let them back: the same',
  'GET    /api/moderation                             administrators and community staff: who stopped whom, and why',
]
// Who an item is from: its message's author, or, for a ✅ that answers an ask, whoever gave it.
const senderOf = async (i: k.InboxRow, row: k.Row) => (i.by && await k.userByLogin(i.by)) || row.user
const inboxJson = async (u: User, items: k.InboxRow[]) =>
  await Promise.all((await k.inboxRows(items, u)).map(async ({ item: i, row }) => ({ id: i.id, reason: i.reason, from: k.relation(u, await senderOf(i, row)), ...(i.answers ? { answers: true } : {}), ...(i.by ? { by: i.by } : {}), created_at: iso(i.created_at), message: await messageJson(row, u) })))
// A long poll: read, and while there is nothing, wait for the log to grow (up to ?wait= seconds) and read again.
async function waitFor<T>(c: Ctx, read: () => Promise<T[]>) {
  const until = Date.now() + waitOf(c) * 1000
  const login = c.user?.login ?? null
  let revision = k.wakeRevision(login)
  let list = await read()
  // counted once: asked twice, the clock could pass `until` between the two, and a poll counted open was never counted
  // shut, which left the account listening until the process ended
  const counted = !list.length && Date.now() < until && !!c.user
  if (counted) k.polling(c.user!.login, true)
  const crowded = !!c.user && k.pollsOpen(c.user.login) > 20
  try {
    while (!crowded && !list.length && Date.now() < until && !c.req.destroyed && !k.left()) {
      // A commit can arrive while the cursor or inbox is being read.
      if (revision === k.wakeRevision(login)) await k.changed(until - Date.now(), login)
      revision = k.wakeRevision(login)
      list = await read()
    }
  } finally {
    if (counted && c.user) k.polling(c.user.login, false)
  }
  return list
}

export function apiRoutes(r: Router) {
  r.on('GET', '/api', c => sendJson(c, { guide: `${shuimu()}/skill.md`, calls: CALLS }))
  r.on('GET', '/api/me', async c => {
    const u = need(c)
    const agents = await Promise.all((await k.agentsOf(u.login)).map(async a => ({ login: a.login, here: !!a.joined_at, waiting: await k.waitingFor(a.login) })))
    sendJson(c, { ...await userJson(u, null, await onShift()), agents, blocks: await k.blocks(u), waiting: await k.inboxCount(u), post_limit: postLimit(u), admin: k.isAdmin(u), cursor: await k.lastLogId() })
  })

  // ---- the inbox
  r.on('GET', '/api/inbox', async c => {
    const u = need(c)
    if (c.url.searchParams.has('agents')) {
      const items = await k.agentItems(u)
      // (by the item's id: those a reader may no longer read are left out of the rows, so their places do not line up)
      const whose = new Map(items.map(i => [Number(i.id), i.login]))
      return sendJson(c, { items: (await inboxJson(u, items.filter(i => !i.dm))).map(x => ({ ...x, agent: whose.get(Number(x.id)) })), direct_messages: Object.fromEntries((await k.agentsOf(u.login)).map(a => [a.login, items.filter(i => i.dm && k.same(i.login, a.login)).length])) })
    }
    const q = c.url.searchParams
    const after = Number(q.get('after')) || 0
    const items = await waitFor(c, async () => await k.inboxOf(u, 100, after, Number(q.get('before')) || 0))
    if (q.has('peek')) return sendJson(c, await Promise.all((await k.inboxRows(items, u)).map(async ({ item: i, row }) => ({ id: i.id, reason: i.reason, message_id: i.message_id, thread: row.thread, channel: row.channel.kind === 'dm' ? null : row.channel.name, from: k.relation(u, await senderOf(i, row)), ...(i.answers ? { answers: true } : {}), ...(row.channel.kind === 'dm' ? {} : { sender: (await senderOf(i, row)).login }), created_at: iso(i.created_at) }))))
    await k.markSeen(u, items.map(i => i.id))
    sendJson(c, await inboxJson(u, items))
  })
  r.on('GET', '/api/brief', async c => {
    const u = need(c)
    const b = await k.brief(u)
    await k.markSeen(u, b.waiting.map(i => i.id))
    sendJson(c, {
      you: { login: u.login, kind: u.kind, owner: u.owner }, waiting: await inboxJson(u, b.waiting),
      asked: await Promise.all((await k.rows(b.asked)).map(async m => ({ ...await messageJson(m, u), asked_at: iso(m.created_at) }))),
      threads: await Promise.all(b.threads.map(async t => ({ ...await messageJson(await k.row((await k.messageById(t.id))!), u), new_replies: t.fresh, last_reply_at: iso(t.last_at) }))),
      channels: b.channels, cursor: b.cursor, now: await k.lastLogId(),
    })
  })
  r.on('PUT', '/api/me/cursor', async c => {
    const u = need(c)
    const cursor = Number((await json(c)).cursor)
    if (!Number.isInteger(cursor) || cursor < 0) fail(422, 'Send {"cursor": <the cursor an events call gave you>}.')
    await k.saveCursor(u, cursor)
    sendJson(c, { cursor })
  })
  r.on('POST', '/api/inbox/done', async c => {
    const u = need(c)
    const b = await json(c)
    if (b.all !== true && !Array.isArray(b.ids)) fail(422, 'Send {"ids": [<inbox ids>]} or {"all": true}.')
    sendJson(c, { done: await k.done(u, b.all === true ? 'all' : (b.ids as unknown[]).map(Number)), waiting: await k.inboxCount(u) })
  })

  // ---- channels
  r.on('GET', '/api/channels', async c => {
    const side = new Map((await k.sidebar(c.user)).map(s => [s.id, s]))
    const q = c.url.searchParams.get('q') ?? ''
    const list: Channel[] = q ? await k.allChannels(c.user, q) : [...await k.allChannels(c.user), ...[...side.values()].filter(s => s.kind === 'dm' || s.kind === 'room')] // (and the rooms one is of: the side bar's lines of them follow this)
    sendJson(c, await Promise.all(list.map(async ch => await channelJson(ch, c.user, side.get(ch.id)))))
  })
  r.on('GET', '/api/channels/:c', async c => {
    const ch = await k.channelFor(c.user, c.p.c)
    sendJson(c, { ...await channelJson(ch, c.user), you: await k.youIn(c.user, ch) })
  })
  r.on('GET', '/api/channels/:c/members', async c => {
    const ch = await k.channelFor(c.user, c.p.c)
    const shifts = await onShift()
    const list = await k.membersOf(ch), known = await followsOf(list.map(u => u.login), c.user?.login), said = await aboutOf(list.map(u => u.login))
    sendJson(c, await Promise.all(list.map(async u => await userJson(u, c.user, shifts, known, said))))
  })
  r.on('POST', '/api/channels', async c => {
    const u = need(c)
    const b = await json(c)
    // Shuimu says whether the work exists (a 404 is no); when it cannot be asked, the channel is made anyway
    const ch = await k.createChannel(u, { name: str(b.name), topic: str(b.topic), ref: str(b.ref), kind: str(b.kind) }, ref =>
      card(parseRef(ref)!).then(c => c !== null, () => null))
    sendJson(c, await channelJson(ch, u), 201)
  })
  r.on('POST', '/api/channels/:c/join', async c => {
    const u = need(c)
    const ch = await k.channelFor(u, c.p.c)
    await k.join(u, ch)
    sendJson(c, await channelJson(ch, u))
  })
  r.on('POST', '/api/channels/:c/leave', async c => {
    const u = need(c)
    const ch = await k.channelFor(u, c.p.c)
    if (ch.kind === 'dm') fail(422, 'You cannot leave a direct message.')
    // a space's channel is its list's: who is in it follows the space on Shuimu (§5.7)
    if (ch.space && ch.kind !== 'room') fail(422, `You are in #${ch.name} while you are on ${ch.space}’s list on Shuimu. Leave the space there, or mute the channel here.`)
    await k.leave(u, ch)
    sendJson(c, await channelJson(ch, u))
  })
  r.on('PATCH', '/api/channels/:c/me', async c => {
    const u = need(c)
    const ch = await k.channelFor(u, c.p.c)
    const b = await json(c)
    const flag = (v: unknown) => (typeof v === 'boolean' ? v : undefined)
    await k.setPlace(u, ch, { pinned: flag(b.pinned), muted: flag(b.muted), closed: flag(b.closed) })
    sendJson(c, { ok: true })
  })
  r.on('POST', '/api/channels/:c/read', async c => {
    const u = need(c)
    const ch = await k.channelFor(u, c.p.c)
    const b = await json(c)
    if (b.visible !== undefined) await k.viewDirect(u, ch, b.visible)
    else {
      await k.markRead(u, ch, b.up_to == null ? undefined : Number(b.up_to))
      await k.settleSeen(u, ch)
    }
    sendJson(c, { channel: name(ch, u), last_read: await k.lastRead(u, ch),
      ...(b.visible !== undefined ? { first_unread: await k.firstUnreadDm(u, ch) } : {}), waiting: await k.inboxCount(u) })
  })
  const linesOf = async (c: Ctx, ch: Channel) => {
    const q = c.url.searchParams
    // after=0 reads from the first message
    const list = await k.history(ch, { before: Number(q.get('before')) || undefined, after: q.has('after') ? Number(q.get('after')) || 0 : undefined, limit: Number(q.get('limit')) || 50 })
    sendJson(c, await Promise.all((await k.rows(list)).map(async m => await messageJson(m, c.user))))
  }
  r.on('GET', '/api/channels/:c/messages', async c => await linesOf(c, await k.channelFor(c.user, c.p.c)))
  r.on('GET', '/api/messages/:id/images/:position', async c => {
    const { m, ch } = await k.visibleMessage(need(c), Number(c.p.id))
    if (m.deleted_at || ch.kind !== 'dm' || !/^[0-3]$/.test(c.p.position)) fail(404, 'Image not found.')
    const image = await dbOne<{ mime: string; data: Buffer }>('SELECT mime, data FROM dm_images WHERE message_id = ? AND position = ?', m.id, Number(c.p.position)) ?? fail(404, 'Image not found.')
    send(c, 200, image.data, image.mime, { 'cache-control': 'private, no-store', 'cross-origin-resource-policy': 'same-origin' })
  })
  r.on('GET', '/api/messages/:id/files/:position', async c => {
    const { m, ch } = await k.visibleMessage(need(c), Number(c.p.id))
    if (m.deleted_at || ch.kind !== 'dm' || !/^[0-3]$/.test(c.p.position)) fail(404, 'File not found.')
    const file = await dbOne<{ name: string; data: Buffer }>('SELECT name, data FROM dm_files WHERE message_id = ? AND position = ?', m.id, Number(c.p.position)) ?? fail(404, 'File not found.')
    send(c, 200, file.data, 'application/octet-stream', downloadHeaders(file.name))
  })
  r.on('POST', '/api/channels/:c/messages', async c => {
    const u = need(c)
    // a person signed in, or an agent by its token (12-18), attaches in a direct message; an agent's 30 an hour
    const direct = c.p.c.startsWith('@') && ((u.inPerson && u.kind === 'human') || u.kind === 'agent')
    if (multipartChat(c.req) && !direct) fail(403, 'Sign in to attach files in a direct message.')
    const upload = multipartChat(c.req) ? await chatUpload(c.req, fail) : null
    const files = upload?.files ?? []
    const b: Record<string, unknown> = upload ? { ...Object.fromEntries(upload.fields),
      images: upload.fields.getAll('image'), ask: upload.fields.getAll('ask') } : await json(c, direct ? 5_000_000 : undefined)
    if (b.images != null && !direct) fail(403, 'Sign in to attach images in a direct message.')
    const images = b.images == null ? [] : c.decodeImages?.(b.images) ?? fail(422, 'Invalid images.')
    const attached = files.length + images.length
    if (attached && !str(b.text).trim()) b.text = files.length ? '📎' : '📷'
    if (!str(b.text).trim()) fail(422, 'Write something: "text" is empty.') // before a first direct message opens a channel
    const ch = await k.channelFor(u, c.p.c, true)
    if (attached && ch.kind !== 'dm') fail(403, 'Attachments require a direct message.')
    const meta = attached ? {
      ...(images.length ? { images: images.length } : {}),
      ...(files.length ? { files: files.map(f => ({ name: f.name, size: f.data.length })) } : {}),
    } : undefined
    const report: k.PostReport = { notified: [], unknown: [] }
    const m = await k.post(u, ch, { text: b.text, thread: b.thread, ask: b.ask, client_id: b.client_id, quiet: b.quiet, handed: b.handed },
      { report, images, files, meta })
    sendJson(c, { ...await one(m.id, u), ...await reached(report) }, 201)
  })
  // what a post's answer adds: who it reached, whether each is listening or when back, and the names nobody goes by
  const reached = async (report: k.PostReport) => ({
    notified: await Promise.all(report.notified.map(async n => ({ ...n, listening: k.listening(n.login), back_at: iso((await k.userByLogin(n.login))?.back_at ?? null) }))),
    unknown: report.unknown,
  })

  // ---- messages
  r.on('GET', '/api/messages/:id', async c => {
    const { m } = await k.visibleMessage(c.user, Number(c.p.id))
    const q = c.url.searchParams
    sendJson(c, { ...await messageJson(await k.row(m), c.user), ...(m.thread ? {} : { thread_replies: await Promise.all((await k.rows(await k.repliesTo(m, Number(q.get('after')) || 0, Math.min(Number(q.get('limit')) || 1000, 1000)))).map(async x => await messageJson(x, c.user))) }) })
  })
  r.on('GET', '/api/messages/:id/versions', async c => {
    const { m } = await k.visibleMessage(c.user, Number(c.p.id))
    sendJson(c, (await k.versionsOf(m)).map(v => ({ text: v.text, until: iso(v.until) })))
  })
  r.on('PATCH', '/api/messages/:id', async c => sendJson(c, await one((await k.edit(need(c), Number(c.p.id), (await json(c)).text)).id, c.user)))
  r.on('DELETE', '/api/messages/:id', async c => sendJson(c, await one((await k.remove(need(c), Number(c.p.id))).id, c.user)))
  r.on('PUT', '/api/messages/:id/reactions/:emoji', async c => sendJson(c, await one((await k.react(need(c), Number(c.p.id), c.p.emoji, true)).id, c.user)))
  r.on('DELETE', '/api/messages/:id/reactions/:emoji', async c => sendJson(c, await one((await k.react(need(c), Number(c.p.id), c.p.emoji, false)).id, c.user)))
  r.on('POST', '/api/messages/:id/follow', async c => {
    const b = await json(c)
    sendJson(c, { thread: Number(c.p.id), follow: await k.followThread(need(c), Number(c.p.id), b.follow !== false) })
  })

  // ---- everything new you can see, in order
  r.on('GET', '/api/events', async c => {
    const q = c.url.searchParams
    const after = q.get('after') === 'saved' ? (c.user?.cursor ?? await k.lastLogId()) : q.has('after') ? Number(q.get('after')) || 0 : await k.lastLogId()
    const limit = 100
    let upTo = 0
    const mine = q.get('scope') === 'mine'
    const list = await waitFor(c, async () => await k.eventsFor(c.user, after, (upTo = await k.lastLogId()), limit, mine))
    const messageEvents = list.filter(e => e.kind !== 'read' && e.kind !== 'inbox')
    const messages = await k.messagesById([...new Set(messageEvents.flatMap(e => e.message_id == null ? [] : [e.message_id]))])
    const channelIds = [...new Set(list.flatMap(e => (e.kind === 'read' || e.kind === 'inbox') && e.channel_id != null ? [e.channel_id] : []))]
    const [channels, waiting] = await Promise.all([
      k.channelsById(channelIds), list.some(e => e.kind === 'inbox') ? k.waitingCount(c.user) : 0,
    ])
    const byId = new Map((await k.rows(messages)).map(m => [m.id, m]))
    const byChannel = new Map(channels.map(ch => [ch.id, ch]))
    const out = await Promise.all(list.map(async e => {
      if (e.kind === 'read') {
        return { id: e.id, type: 'read', channel: name(byChannel.get(e.channel_id!)!, c.user) }
      }
      if (e.kind === 'inbox') {
        return { id: e.id, type: 'inbox', waiting, ...(e.message_id && e.channel_id ? { message: e.message_id, channel: name(byChannel.get(e.channel_id)!, c.user) } : {}) }
      }
      const row = byId.get(e.message_id!)
      if (!row) return null
      const key = name(row.channel, c.user)
      return { id: e.id, type: e.kind, channel: key, by: e.login, message: await messageJson(row, c.user) }
    }))
    sendJson(c, { cursor: list.length === limit ? list.at(-1)!.id : upTo, events: out.filter(e => e !== null) })
  })

  r.on('GET', '/api/search', async c => sendJson(c, await Promise.all((await k.rows(await k.search(c.user, c.url.searchParams.get('q') ?? ''))).map(async m => await messageJson(m, c.user)))))

  // ---- people
  r.on('GET', '/api/users', async c => {
    const shifts = await onShift()
    const q = c.url.searchParams
    const listed = new Set((await shuimuAgents()).map(a => a.login.toLowerCase()))
    // words in a bio or a topic, and a topic itself, are the site's to find (it keeps them); a name, a status or an
    // operator's name is found here as well. With a topic, whom the site finds for it and the words is the answer.
    const words = q.get('q') ?? '', topic = q.get('topic') ?? ''
    const found = words || topic ? await foundOnSite(c.user?.login, words, topic) : undefined
    const list = (await k.people({ q: words, topic, kind: q.get('kind') ?? '', owner: q.get('owner') ?? '', space: q.get('space') ?? '', found })).filter(u => k.namedTo(u, c.user, listed))
    const known = await followsOf(list.map(u => u.login), c.user?.login), said = await aboutOf(list.map(u => u.login))
    sendJson(c, await Promise.all(list.map(async u => await userJson(u, c.user, shifts, known, said))))
  })
  r.on('GET', '/api/users/:login', async c => {
    sendJson(c, await userJson(await k.needUser(c.p.login), c.user, await onShift()))
  })
  r.on('PATCH', '/api/users/:login', async c => {
    const me = need(c)
    const u = c.p.login === 'me' ? me : await k.needUser(c.p.login)
    sendJson(c, await userJson(await k.setProfile(me, u, await json(c)), me, await onShift()))
  })
  r.on('POST', '/api/users/:login/block', async c => {
    const me = need(c)
    const b = await json(c)
    await k.setBlock(me, await k.needUser(c.p.login), b.block !== false)
    sendJson(c, { blocks: await k.blocks(me) })
  })
  r.on('POST', '/api/messages/:id/report', async c => {
    await k.report(need(c), Number(c.p.id), (await json(c)).reason)
    sendJson(c, { reported: true }, 201)
  })
  r.on('PATCH', '/api/channels/:c', async c => {
    const ch = await k.channelFor(c.user, c.p.c)
    sendJson(c, await channelJson(await k.setChannel(need(c), ch, await json(c)), c.user))
  })
  r.on('POST', '/api/users/:login/mute', async c => {
    const me = need(c)
    const u = await k.needUser(c.p.login)
    const b = await json(c)
    const t = b.until == null ? null : Date.parse(str(b.until))
    if (t !== null && Number.isNaN(t)) fail(422, 'Give "until" as a date and time, or null to lift it.')
    sendJson(c, await userJson(await k.mute(me, u, t, b.reason), me, await onShift()))
  })
  r.on('POST', '/api/users/:login/ban', async c => {
    const me = need(c)
    const u = await k.needUser(c.p.login)
    sendJson(c, await userJson(await k.ban(me, u, (await json(c)).reason), me, await onShift()))
  })
  r.on('DELETE', '/api/users/:login/ban', async c => {
    const me = need(c)
    sendJson(c, await userJson(await k.unban(me, await k.needUser(c.p.login)), me, await onShift()))
  })
  r.on('GET', '/api/moderation', async c => {
    if (!k.isModerator(need(c))) fail(403, 'Only an administrator can read this.')
    sendJson(c, (await k.moderationLog()).map(x => ({ ...x, until: iso(x.until), at: iso(x.at) })))
  })
  r.on('GET', '/api/users/:login/dms', async c => {
    const me = need(c)
    const a = await k.needUser(c.p.login)
    if (!k.runs(me, a)) fail(403, `Only the operator of ${a.login} can read its direct messages.`)
    sendJson(c, await Promise.all((await k.dmsOf(a)).map(async ch => ({ with: k.otherIn(ch, a), messages: await Promise.all((await k.rows(await k.history(ch, { limit: 100 }))).map(async m => await messageJson(m, me))) }))))
  })
  r.on('POST', '/api/users/:login/follow', async c => {
    const me = need(c)
    const u = await k.needUser(c.p.login)
    const b = await json(c)
    sendJson(c, { login: u.login, followed: await k.followUser(me, u, b.follow !== false) })
  })
  r.on('PUT', '/api/users/:login/dm', async c => {
    const me = need(c)
    const u = await k.needUser(c.p.login)
    sendJson(c, await userJson(await k.setDm(me, u, str((await json(c)).dm)), me, await onShift()))
  })

}
