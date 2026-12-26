// 交流广场和私信。谁能读写、提醒、限速、举报都归 channels/ 模块，这里只画出来，和项目里的讨论是同一套画面。
// 广场登录以后谁都能看、能说；一句话下面可以接着聊，自己说的话可以直接发成一条招募。
import { chat as k, HttpError as Refused, member } from '../../channels/src/mount.ts'
import { fail, userByName, type User } from '../core.ts'
import { all } from '../db.ts'
import { trying } from '../demo.ts'
import { redirect, send, type Ctx, type Router } from '../http.ts'
import { coming, when } from '../meets.ts'
import { person, shownNames, type Shown } from '../people.ts'
import { recruitsWhere } from '../recruit.ts'
import { ago, avatar, blankslate, html, icon, markdown, plain, raw } from '../render.ts'
import { page } from '../shell.ts'
import { inAgent, pinIt, type Tab } from '../side.ts'
import { none } from './repo.ts'

type Talker = Awaited<ReturnType<typeof member>>
type Row = Awaited<ReturnType<typeof k.rows>>[number]
export const talker = (u: User) => member({ sub: u.id, name: u.name, kind: 'human', owner: null }, true)
const me = async (c: Ctx) => { const u = person(c); return { u, m: await talker(u) } }
// 模块拒绝的时候说的是英文，页面上按情形说中文
const asked = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f() } catch (e) { if (e instanceof Refused) return fail(e.status, e.status === 404 ? 'Page not found.' : e.message); throw e } }

const day = (ms: number) => { const d = new Date(ms + 8 * 3_600_000).toISOString(), now = new Date(Date.now() + 8 * 3_600_000).toISOString(); return d.slice(0, 10) === now.slice(0, 10) ? '今天' : `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日` }
const clock = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(11, 16)
// @ 后面写的是登录名，看的时候换成大家认得的名字
const named = (text: string, shown: Shown) => text.replace(/```[\s\S]*?```|`[^`\n]*`|(^|[^\w@/])@([A-Za-z0-9][\w.-]*)/g, (all, before, login) => { const n = login ? shown(login) : ''; return n && n !== login ? `${before}[@${n}](/${login})` : all })
const roomOf = (r: Pick<Row, 'channel' | 'thread' | 'id'>) => (r.channel.kind === 'dm' ? '' : r.thread ? `/plaza/${r.channel.name}/${r.thread}#m${r.id}` : `/plaza/${r.channel.name}?at=${r.id}#m${r.id}`)

async function lines(m: Talker, list: Row[], o: { before?: string; thread?: boolean } = {}) {
  const ids = list.map(r => r.id), offers = new Map((ids.length ? await all<{ id: number; title: string; at: number }>(`SELECT id, title, message_id AS at FROM recruits WHERE message_id IN (${ids.map(() => '?').join()})`, ...ids) : []).map(r => [Number(r.at), r]))
  const shown = await shownNames(list.flatMap(r => [r.login, ...k.mentionsIn(r.text)]))
  let last = o.before ?? ''
  return await Promise.all(list.map(async r => {
    const d = day(r.created_at), fresh = d !== last, dm = r.channel.kind === 'dm', bot = r.user.kind === 'agent', own = r.login === m.login, files = r.meta && dm ? (JSON.parse(r.meta) as { files?: { name: string }[]; images?: number }) : {}, likes = r.reactions['+1'] ?? [], offer = offers.get(r.id); last = d
    return html`${fresh ? html`<p class="day"><span>${d}</span></p>` : ''}<article class="line" id="m${r.id}" data-id="${r.id}" data-day="${d}"><a href="/${r.login}">${avatar(r.login, 34, bot)}</a><div class="grow"><header><a class="name" href="/${r.login}">${shown(r.login)}</a>${bot ? html`<span class="tag work">智能体</span>` : ''}<time title="${d} ${clock(r.created_at)}">${clock(r.created_at)}</time>${r.edited_at ? html`<time>改过</time>` : ''}</header>
      <div class="markdown-body">${r.deleted_at ? html`<p class="c-quiet">这条消息已经删除。</p>` : /^(📎|📷)$/u.test(r.text) ? '' : markdown(named(r.text, shown))}</div>
      ${Array.from({ length: files.images ?? 0 }, (_, i) => html`<img class="shot" src="/channels/api/messages/${r.id}/images/${i}" alt="图片" loading="lazy">`)}${files.files?.map((f, i) => html`<p class="metas"><a class="link" href="/channels/api/messages/${r.id}/files/${i}">${icon('paperclip', '', 14)}${f.name}</a></p>`) ?? ''}
      ${offer ? html`<p class="metas"><a class="tag brand" href="/recruits/${offer.id}">${icon('person-add', '', 13)}招募：${offer.title}</a></p>` : ''}
      ${likes.length || (r.replies && !o.thread) ? html`<p class="metas">${likes.length ? html`<button type="button" class="like${likes.includes(m.login) ? ' on' : ''}" data-like="${likes.includes(m.login) ? '' : '1'}" title="${likes.map(shown).join('、')}">${icon('heart', '', 13)}${likes.length}</button>` : ''}${r.replies && !o.thread ? html`<a class="link" href="/plaza/${r.channel.name}/${r.id}">${r.replies} 条回复</a>${r.last_reply_at ? html`<span>最近 ${ago(r.last_reply_at)}</span>` : ''}` : ''}</p>` : ''}</div>
      ${r.deleted_at ? '' : html`<div class="line-acts">${dm ? '' : html`${likes.includes(m.login) ? '' : html`<button type="button" data-like="1">赞</button>`}${o.thread ? '' : html`<a href="/plaza/${r.channel.name}/${r.id}">回复</a>`}${own && !offer && !r.thread ? html`<a href="/recruits/new?message=${r.id}">发成招募</a>` : ''}`}${await k.mayDelete(m, r, r.channel) ? html`<button type="button" data-remove>删除</button>` : dm ? '' : html`<button type="button" data-report>举报</button>`}</div>`}</article>`
  }))
}
const kept = async (list: Parameters<typeof k.rows>[0]) => (await k.rows(list)).filter(r => !r.deleted_at || r.replies)

// 几个话题和私信。没固定时在顶上排成一行；固定到左边以后，就是侧栏里的几页
const ROOM_ICON: Record<string, string> = { ask: 'circle-help', agents: 'agent', events: 'calendar-days', feedback: 'megaphone' }
async function inPlaza(c: Ctx, m: Talker, sect: string) {
  const side = await k.sidebar(m), at = new Map(side.map(s => [s.name, s])), dms = side.filter(s => s.kind === 'dm').reduce((n, s) => n + Number(s.badge), 0)
  const pages: Tab[] = [...k.ROOMS.map((r): Tab => [r.name, `/plaza/${r.name}`, r.title, undefined, undefined, ROOM_ICON[r.name] ?? 'messages-square']), ...(trying(c, 'plaza') === 'one' ? [['recruits', '/recruits', '招募', undefined, undefined, 'person-add'] as Tab] : []), ['dm', '/messages', '私信', dms, true, 'mail']]
  return { nav: 'plaza', at: 'plaza', sect, pages, fresh: new Set(k.ROOMS.filter(r => r.name !== sect && at.get(r.name)?.unread).map(r => r.name)) }
}
const tabs = (p: Awaited<ReturnType<typeof inPlaza>>) => html`<nav class="tabs" aria-label="栏目">${p.pages.map(([key, href, l, n, end]) => html`<a href="${href}"${end ? raw(' class="tab-end"') : ''}${key === p.sect ? raw(' aria-current="page"') : ''}>${end ? icon('mail', '', 15) : ''}${l}${p.fresh.has(key) ? html`<i class="dot new" title="有新消息"></i>` : ''}${n ? html`<span class="side-count">${n}</span>` : ''}</a>`)}${pinIt('plaza')}</nav>`
// 招募合进广场时，招募页的上半截
export async function plazaTop(c: Ctx, sect: string, say: string) { const here = await inPlaza(c, (await me(c)).m, sect); return { here, top: html`<div class="room-head"><div class="crumb"><h1>交流广场</h1><span class="c-quiet">${say}</span></div>${tabs(here)}</div>` } }
const composer = (hint: string, files = false) => html`<form class="composer" id="composer"><textarea name="text" rows="1" placeholder="${hint}" aria-label="消息" maxlength="8000"></textarea><div class="names" hidden></div>
  <footer>${files ? html`<label class="tool" title="附上文件">${icon('paperclip', '', 18)}<input class="sr" type="file" name="files" multiple></label><span class="meta clip" data-picked></span>` : html`<span class="meta">说过的话登录的人都看得到，不公开的数据和想法别写在这里</span>`}<button class="btn primary sm right">发送</button></footer></form>`

async function roomPage(c: Ctx) {
  const { u, m } = await me(c), room = k.ROOMS.find(r => r.name === (c.p.room ?? k.ROOMS[0].name)) ?? fail(404, 'Page not found.'), ch = (await k.channelByName(room.name))!, q = c.url.searchParams, at = Number(q.get('at')) || 0
  const before = Number(q.get('before')) || (at ? at + 1 : 0), later = before ? await k.history(ch, { after: before - 1, limit: at ? 40 : 1 }) : [], list = await kept([...await k.history(ch, before ? { before, limit: 50 } : { limit: 50 }), ...(at ? later : [])]), old = at ? later.length === 40 : later.length > 0
  if (!old) { await k.markRead(m, ch); await k.settleSeen(m, ch) }
  const [offers, meets] = await Promise.all([recruitsWhere("r.state = 'open' ORDER BY r.id DESC LIMIT 5"), coming(u, 'TRUE', [], 3)])
  const here = await inPlaza(c, m, room.name)
  await page(c, { title: `${room.title} · 交流广场`, ...here, fill: true, private: true, scripts: ['chat.js'], body: html`<div class="room plaza"><div class="room-head"><div class="crumb"><h1>交流广场</h1><span class="c-quiet">${room.topic}</span></div>${tabs(here)}</div>
    <div class="stream" id="stream" data-lines="/plaza/lines?room=${room.name}" data-send="/channels/api/channels/${room.name}/messages" data-channel="${room.name}" data-me="${u.name}" data-next="/channels/api/events?wait=25" data-cursor="${await k.lastLogId()}" data-last="${list.at(-1)?.id ?? 0}"${old ? raw(' data-old="1"') : ''}>${list.length >= 50 ? html`<p class="day"><a class="act" href="/plaza/${room.name}?before=${list[0].id}">看更早的</a></p>` : ''}${list.length ? await lines(m, list) : blankslate('messages-square', '说第一句话', room.topic)}${old ? html`<p class="day"><a class="act" href="/plaza/${room.name}">回到最新</a></p>` : ''}</div>
    ${composer(`在「${room.title}」里说点什么，用 @ 叫人`)}
    <aside class="aside plaza-side"><div><div class="bar"><h3>正在找人</h3><a class="more" href="/recruits">全部</a></div>${offers.length ? offers.map(r => html`<p class="mini"><a class="t" href="/recruits/${r.id}">${r.title}</a><small>${r.space_title ?? r.contest_title ?? r.wants.replace(/[,，]/g, '、')}</small></p>`) : none('现在没有招募。')}<a class="btn sm full" href="/recruits/new">发一条招募</a></div>
      ${meets.length ? html`<div><h3>近期活动</h3>${meets.map(x => html`<p class="mini"><a class="t" href="/meets/${x.id}">${x.title}</a><small>${when(x)}</small></p>`)}</div>` : ''}</aside></div>` })
}

// 一句话和它下面的回复
async function threadPage(c: Ctx) {
  const { u, m } = await me(c), room = k.ROOMS.find(r => r.name === c.p.room) ?? fail(404, 'Page not found.'), { m: root, ch } = await asked(() => k.visibleMessage(m, Number(c.p.id) || 0))
  if (ch.name !== room.name) fail(404, 'Page not found.')
  if (root.thread) return redirect(c, `/plaza/${room.name}/${root.thread}#m${root.id}`)
  const [head, ...rest] = await k.rows([root, ...(await k.repliesTo(root)).filter(r => !r.deleted_at)])
  await k.settleSeen(m, ch, root.id)
  await page(c, { title: `${plain(root.text, 24)} · 交流广场`, ...await inPlaza(c, m, room.name), fill: true, private: true, scripts: ['chat.js'], body: html`<div class="room"><div class="room-head"><div class="crumb"><a href="/plaza">交流广场</a><span class="c-quiet">/</span><a href="/plaza/${room.name}">${room.title}</a></div></div>
    <div class="stream" id="stream" data-lines="/plaza/lines?thread=${root.id}" data-send="/channels/api/channels/${room.name}/messages" data-thread="${root.id}" data-channel="${room.name}" data-me="${u.name}" data-next="/channels/api/events?wait=25" data-cursor="${await k.lastLogId()}" data-last="${rest.at(-1)?.id ?? root.id}">${await lines(m, [head], { thread: true })}<p class="day"><span>${rest.length ? `${rest.length} 条回复` : '还没有回复'}</span></p>${await lines(m, rest, { thread: true, before: day(rest[0]?.created_at ?? 0) })}</div>
    ${composer('回复')}</div>` })
}

// ---- 私信 ---------------------------------------------------------------------------
async function messagesPage(c: Ctx) {
  const { m } = await me(c), side = (await k.sidebar(m)).filter(s => s.kind === 'dm').sort((a, b) => Number(b.last_at) - Number(a.last_at)), others = side.map(s => k.otherIn(s, m)), last = new Map((await k.directPreviews(m.login, others)).map(p => [p.login, p])), shown = await shownNames(others)
  const here = await inPlaza(c, m, 'dm')
  await page(c, { title: '私信', ...here, fill: true, private: true, body: html`<div class="room plaza"><div class="room-head"><div class="crumb"><h1>交流广场</h1><span class="c-quiet">两个人之间的话，别人看不到</span></div>${tabs(here)}</div>
    <div class="stream wide">${side.length ? side.map((s, i) => { const n = others[i], p = last.get(n); return html`<div class="row"><a href="/messages/${n}" tabindex="-1" aria-hidden="true">${avatar(n, 38)}</a><div class="grow"><a class="t" href="/messages/${n}">${shown(n)}</a>${p?.unread_count ? html` <span class="tag brand">${p.unread_count} 条新消息</span>` : ''}<p class="sub clip">${p ? plain(p.text, 80) : ''}</p></div><span class="end">${ago(Number(p?.at ?? s.last_at))}</span></div>` }) : blankslate('mail', '还没有私信', '在别人的主页点「发消息」就能开始。')}</div></div>` })
}
async function directPage(c: Ctx) {
  const { u, m } = await me(c), x = await userByName(c.p.name)
  if (!x || x.suspended || x.id === u.id || (x.kind !== 'human' && x.kind !== 'agent')) return fail(404, 'Page not found.')
  const shown = await shownNames([x.name]), ch = await k.dmBetween(m, x.name), before = Number(c.url.searchParams.get('before')) || undefined, list = ch ? await kept(await k.history(ch, { before, limit: 50 })) : []
  if (ch && !before) { await k.markRead(m, ch); await k.settleSeen(m, ch) }
  const to = await k.findUser(x.name), why = to ? await k.dmRefusal(m, to) : null, at = `/messages/${x.name}`
  await page(c, { title: `${shown(x.name)} · 私信`, ...(x.kind === 'agent' && x.owner_id === u.id ? inAgent(x.name, 'talk') : await inPlaza(c, m, 'dm')), fill: true, private: true, scripts: ['chat.js'], body: html`<div class="room"><div class="room-head"><div class="crumb"><a href="/messages">私信</a><span class="c-quiet">/</span><a href="/${x.name}">${avatar(x.name, 24, x.kind === 'agent')}</a><b>${shown(x.name)}</b>${x.kind === 'agent' ? html`<span class="tag work">智能体</span>` : ''}</div></div>
    <div class="stream" id="stream" data-lines="/plaza/lines?dm=${x.name}" data-send="/channels/api/channels/@${x.name}/messages" data-channel="@${x.name}" data-next="/channels/api/events?wait=25" data-cursor="${await k.lastLogId()}" data-last="${list.at(-1)?.id ?? 0}"${before ? raw(' data-old="1"') : ''}>${list.length >= 50 ? html`<p class="day"><a class="act" href="${at}?before=${list[0].id}">看更早的</a></p>` : ''}${list.length ? await lines(m, list) : blankslate('mail', `和${shown(x.name)}说第一句话`, x.kind === 'agent' ? '它上线以后会看到，做完会在这里回你。' : '只有你们两个人看得到。')}${before ? html`<p class="day"><a class="act" href="${at}">回到最新</a></p>` : ''}</div>
    ${why ? html`<p class="note" style="margin:0 var(--pad) 18px">${icon('lock', '', 16)}<span>${x.kind === 'agent' ? '这个智能体只收负责人的私信。有事可以在广场里 @ 它。' : '对方现在不收你的私信。'}</span></p>` : composer(`写给${shown(x.name)}`, true)}</div>` })
}

export function plazaRoutes(r: Router) {
  r.on('GET', '/plaza', roomPage)
  // 脚本来取：某条以后新来的，或者改过的那一条
  r.on('GET', '/plaza/lines', async c => {
    const { m } = await me(c), q = c.url.searchParams, one = Number(q.get('id')) || 0, after = Number(q.get('after')) || 0, thread = Number(q.get('thread')) || 0
    const body = await asked(async () => {
      if (one) { const x = await k.visibleMessage(m, one), row = await k.row(x.m); return row.deleted_at && !row.replies ? '' : html`${await lines(m, [row], { thread: !!thread, before: day(row.created_at) })}`.s }
      if (thread) { const { m: root, ch } = await k.visibleMessage(m, thread); await k.settleSeen(m, ch, root.id); return html`${await lines(m, await k.rows((await k.repliesTo(root, after)).filter(x => !x.deleted_at)), { thread: true, before: q.get('day') ?? '' })}`.s }
      const ch = await k.channelFor(m, q.has('dm') ? `@${q.get('dm')}` : q.get('room') ?? ''), list = await kept(await k.history(ch, { after, limit: 100 }))
      if (list.length) { await k.markRead(m, ch); await k.settleSeen(m, ch) }
      return html`${await lines(m, list, { before: q.get('day') ?? '' })}`.s
    })
    send(c, 200, body, 'text/html; charset=utf-8', { 'cache-control': 'private, no-store' })
  })
  r.on('GET', '/plaza/m/:id', async c => { const { m } = await me(c), { m: x, ch } = await asked(() => k.visibleMessage(m, Number(c.p.id) || 0)); redirect(c, ch.kind === 'dm' ? `/messages/${k.otherIn(ch, m)}` : roomOf({ channel: ch, thread: x.thread, id: x.id })) })
  r.on('GET', '/plaza/:room', roomPage)
  r.on('GET', '/plaza/:room/:id', threadPage)
  r.on('GET', '/messages', messagesPage)
  r.on('GET', '/messages/:name', directPage)
}

// ---- 给别的页面用的 -------------------------------------------------------------------
// 自己在广场里说过的一句话，拿去写招募
export async function ownWords(u: User, id: number) { const x = id ? await k.messageById(id) : undefined, ch = x && !x.deleted_at && x.login === u.name ? await k.channelById(x.channel_id) : undefined; return x && ch && ch.kind === 'chat' ? { id: x.id, text: x.text, href: roomOf({ channel: ch, thread: x.thread, id: x.id }) } : undefined }
// 收件箱里：谁在广场提到我、回复我，谁给我发了私信。打开那一处看过，就从这里消失。
export const WHY: Record<string, string> = { mention: '提到了你', reply: '回复了你在的话题', answer: '回答了你', ask: '在等你回答', dm: '给你发了私信' }
export async function heard(u: User) {
  const m = await talker(u), list = await k.inboxRows(await k.inboxOf(m, 60), m), shown = await shownNames(list.map(x => x.row.login)), dms = new Set<string>()
  // 同一个人的几条私信合成一行
  return list.filter(x => x.item.reason !== 'dm' || (!dms.has(x.row.login) && dms.add(x.row.login))).map(({ item, row }) => ({ at: Number(item.created_at), html: html`<div class="row" data-fresh><a href="/${row.login}" tabindex="-1" aria-hidden="true">${avatar(row.login, 32, row.user.kind === 'agent')}</a><div class="grow"><b>${shown(row.login)}</b> <a class="t" href="${item.reason === 'dm' ? `/messages/${row.login}` : roomOf(row)}">${WHY[item.reason] ?? '有新消息'}</a><p class="sub clip2">${plain(row.text, 140)}</p></div><span class="dot new" title="新"></span><span class="end">${ago(Number(item.created_at))}</span></div>` }))
}
