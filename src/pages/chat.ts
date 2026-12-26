// 一个项目或团队里的讨论和文件，只有成员进得来。消息、附件、提醒智能体由 team-chat.ts 管，文件柜由 team-files.ts 管，这里只画出来。
import * as core from '../core.ts'
import { fail } from '../core.ts'
import { fileList, imageList } from '../chat-images.ts'
import { one } from '../db.ts'
import { form, redirect, send, type Ctx, type Router } from '../http.ts'
import { person, shownNames } from '../people.ts'
import { avatar, blankslate, html, icon, markdown, plain, raw } from '../render.ts'
import { page, said } from '../shell.ts'
import { inSpace, tabsOf, viewOf } from '../side.ts'
import { orgOf, peopleOf, repoOf, spaceByName, type Space } from '../spaces.ts'
import { chatDirectory, displayMentions, groupsOf, markTeamRead, mentionedNames, teamFeed } from '../team-chat.ts'
import { teamFiles } from '../team-files.ts'
import { pageTop } from '../parts.ts'
import { crumb, inner, tabRow } from './orgs.ts'

async function room(c: Ctx) {
  const u = person(c), s = await spaceByName(c.p.space)
  if (!s?.org_id || !await core.roleIn(u, s.org_id)) return fail(404, 'Page not found.')
  if (s.kind === 'unit' || s.kind === 'school') return fail(404, 'Page not found.') // 院系不设群聊：人多，公开的话去广场说
  const org = await orgOf(s)
  const groups = await groupsOf(org, u)
  const id = Number(c.url.searchParams.get('group')), g = groups.find(x => Number(x.id) === id) ?? [...groups].sort((a, b) => Number(a.id) - Number(b.id))[0]
  return { u, s, org, groups, g }
}
type Line = Awaited<ReturnType<typeof teamFeed>>['messages'][number]
const day = (ms: number) => { const d = new Date(ms + 8 * 3_600_000).toISOString(), now = new Date(Date.now() + 8 * 3_600_000).toISOString(); return d.slice(0, 10) === now.slice(0, 10) ? '今天' : `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日` }
const at = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(11, 16)
// 交给智能体的话走到哪了：发出去、收到、在做、答完
const handed = (d: Line['deliveries'][number]) => d.completed_at || d.replied ? '已回复' : d.listener_error ? '没有完成' : d.waiting ? '在等你回答' : d.started_at ? '正在做' : d.received_at ? '已收到' : '还没上线，上线后会看到'
async function lines(s: Space, list: Line[], before = '') {
  const { names } = await chatDirectory(await orgOf(s)), shown = await shownNames(list.map(m => m.by)), said = (t: string) => displayMentions(t, names)
  let last = before
  return list.map(m => { const d = day(m.created_at), fresh = d !== last, cite = /^↪ (.*?) ?(\/[^/\s]\S*)\n?/.exec(m.text); last = d // 第一行「↪ 摘要 地址」：转述别处的话
    return html`${fresh ? html`<p class="day"><span>${d}</span></p>` : ''}<article class="line${m.decision ? ' decided' : ''}" id="msg-${m.id}" data-id="${m.id}" data-day="${d}"><a href="/${m.by}">${avatar(m.by, 34, m.agent)}</a><div class="grow"><header><a class="name" href="/${m.by}">${shown(m.by)}</a>${m.agent ? html`<span class="tag work">智能体</span>` : ''}${m.decision ? html`<span class="tag brand">${icon('check', '', 12)}定下来的</span>` : ''}<time>${at(m.created_at)}</time></header>
      ${m.reply_to && m.quoted ? html`<a class="quote clip" href="#msg-${m.reply_to}">${said(m.quoted)}</a>` : ''}${cite ? html`<a class="quote clip" href="${cite[2]}">${said(cite[1]) || '看原话'}</a>` : ''}<div class="markdown-body">${/^(📎|📷)$/u.test(m.text) ? '' : markdown(said(cite ? m.text.slice(cite[0].length) : m.text), { repo: `/${s.name}/research` })}</div>${imageList(s.name, m.images)}${fileList(s.name, m.files)}
      ${m.deliveries.length ? html`<p class="metas">${m.deliveries.map(x => html`<span>${avatar(x.name, 16, true)}${x.name} ${handed(x)}</span>`)}</p>` : ''}</div>
      <div class="line-acts"><button type="button" data-reply="${m.id}" data-who="${shown(m.by)}" data-text="${plain(m.text, 60)}">回复</button>${s.kind === 'project' ? html`<form method="post" action="/spaces/${s.name}/chat/${m.id}/task"><button>变成任务</button></form>` : ''}</div></article>` })
}

async function chatPage(c: Ctx) {
  const { u, s, org, groups, g } = await room(c), v = await viewOf(c, s), before = Number(c.url.searchParams.get('before')) || undefined, feed = await teamFeed(org, u, Number(g.id), before), last = feed.messages.at(-1)?.id ?? 0
  if (!before) await markTeamRead(org, u, Number(g.id))
  const [dir, people] = await Promise.all([chatDirectory(org), peopleOf(s)]), shown = await shownNames(people.map(p => p.login)), who = [...dir.agents.map(a => ({ n: a.name, l: a.display_name || a.name, o: a.owner ?? '', a: 1 })), ...people.filter(p => p.login !== u.name).map(p => ({ n: p.login, l: shown(p.login), o: '', a: 0 })), ...(people.length > 2 ? [{ n: '所有人', l: '所有人', o: '', a: 0 }] : [])], q = (id: number) => `/spaces/${s.name}/chat?group=${id}`
  await page(c, { title: `讨论 · ${s.title}`, ...inSpace(s), sect: 'chat', fill: true, private: true, scripts: ['chat.js'], body: html`<div class="room"><div class="room-head">${pageTop({ title: '讨论', place: crumb(s), tabs: tabRow(await tabsOf(v), 'chat', inSpace(s).at), acts: html`${groups.length > 1 || v.lead ? html`<details class="menu"><summary class="btn sm">${icon('hash', '', 14)}${g.name}${icon('chevron-down', '', 14)}</summary><div class="menu-pop"><div class="menu-group">${groups.map(x => html`<a href="${q(Number(x.id))}"${x.id === g.id ? raw(' aria-current="true"') : ''}>${icon(x.members ? 'lock' : 'hash')}<span>${x.name}</span></a>`)}</div><form class="menu-group menu-form" method="post" action="/spaces/${s.name}/chat/groups"><input name="name" maxlength="30" placeholder="新讨论组的名字" aria-label="新讨论组的名字" required><button class="btn sm">新建</button></form></div></details>` : ''}` })}</div>
    <div class="stream" id="stream" data-lines="/spaces/${s.name}/chat/lines?group=${g.id}" data-next="/api/spaces/${s.name}/next?wait=25" data-send="/api/spaces/${s.name}/groups/${g.id}/messages" data-home="${q(Number(g.id))}" data-last="${last}"${before ? raw(' data-old="1"') : ''}>${feed.more ? html`<p class="day"><a class="act" href="${q(Number(g.id))}&before=${feed.messages[0].id}">看更早的</a></p>` : ''}${feed.messages.length ? await lines(s, feed.messages) : blankslate('comment-discussion', '说第一句话', html`这里只有${s.kind === 'project' ? '项目成员' : '团队成员'}看得到。用 @ 可以叫人，也可以把事情直接交给智能体。`)}${before ? html`<p class="day"><a class="act" href="${q(Number(g.id))}">回到最新</a></p>` : ''}</div>
    <form class="composer" id="composer" data-names="${JSON.stringify(who)}"><div class="replying" hidden><span class="clip"></span><button type="button" aria-label="不回复了">${icon('x', '', 14)}</button></div><textarea name="text" rows="1" placeholder="说点什么。@ 叫人，或把事情交给智能体" aria-label="消息" maxlength="8000"></textarea><div class="names" hidden></div>
      <footer><label class="tool" title="附上文件">${icon('paperclip', '', 18)}<input class="sr" type="file" name="files" multiple></label><span class="meta clip" data-picked></span><label class="act right"><input type="checkbox" name="decision" value="true">作为定下来的事</label><button class="btn primary sm">发送</button></footer></form></div>` })
}

// ---- 团队的文件柜（项目的文件在它的仓库里） ---------------------------------------------------
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1_048_576 ? `${Math.round(n / 1024)} KB` : `${(n / 1_048_576).toFixed(1)} MB`)
async function filesPage(c: Ctx) {
  const u = person(c), s = await spaceByName(c.p.space)
  if (!s?.org_id || !await core.roleIn(u, s.org_id) || s.kind === 'unit' || s.kind === 'school') return fail(404, 'Page not found.')
  if (s.kind === 'project') return redirect(c, `/${s.name}/research/tree`)
  const folder = c.url.searchParams.get('folder') ?? '', lib = await teamFiles(s.org_id, s.name, u, folder || ''), leaf = (n: string) => n.split('/').pop()!, parts = folder.split('/').filter(Boolean), here = `/spaces/${s.name}/files`, to = (f: string) => `${here}?folder=${encodeURIComponent(f)}`
  await page(c, { title: `文件 · ${s.title}`, ...inSpace(s), sect: 'files', private: true, noStore: true, scripts: ['chat.js'], body: await inner(await viewOf(c, s), 'files', html`<div class="files-head"><div class="crumb files-at"><a href="${here}">文件</a>${parts.map((x, i) => html`<span class="c-quiet">/</span>${i === parts.length - 1 ? html`<span>${x}</span>` : html`<a href="${to(parts.slice(0, i + 1).join('/'))}">${x}</a>`}`)}</div><div class="acts"><form class="inline" data-folder><input name="name" placeholder="新文件夹" aria-label="新文件夹的名字" maxlength="60" required><button class="btn sm">新建</button></form></div></div>
    <div class="files">${lib.folders.map(f => html`<a href="${to(f)}">${icon('file-directory', 'c-brand', 18)}<span class="grow clip">${leaf(f)}</span></a>`)}${lib.files.map(f => html`<a href="${f.url}">${icon('file', 'c-quiet', 18)}<span class="grow clip">${leaf(f.name)}</span><span class="end">${size(f.size)}</span></a>`)}</div>${lib.folders.length || lib.files.length ? '' : html`<p class="empty slim">这里还是空的。组会材料、常用模板、仪器说明，放在这里换届也不丢。</p>`}
    <form class="drop" id="drive" data-drop data-space="${s.name}" data-folder-at="${folder}" data-sha="${lib.sha ?? ''}">${icon('upload', '', 18)}<span class="grow">把文件拖到这里，或者<label class="link">选择文件<input class="sr" type="file" name="files" multiple required></label><small class="meta" data-picked>每个不超过 25 MB。每次改动都留着历史。</small></span><button class="btn sm">上传</button></form>`) })
}

export function chatRoutes(r: Router) {
  r.on('GET', '/spaces/:space', c => redirect(c, `/${encodeURIComponent(c.p.space)}`))
  r.on('GET', '/spaces/:space/chat', chatPage)
  r.on('GET', '/spaces/:space/files', filesPage)
  // 新来的几条，页面上的脚本取去接在后面
  r.on('GET', '/spaces/:space/chat/lines', async c => { const { u, s, org, g } = await room(c), after = Number(c.url.searchParams.get('after')) || 0, feed = await teamFeed(org, u, Number(g.id)), list = feed.messages.filter(m => m.id > after); if (list.length) await markTeamRead(org, u, Number(g.id)); send(c, 200, html`${await lines(s, list, c.url.searchParams.get('day') ?? '')}`.s, 'text/html; charset=utf-8', { 'cache-control': 'private, no-store' }) })
  r.on('POST', '/spaces/:space/chat/groups', async c => { const u = person(c), s = await spaceByName(c.p.space), name = ((await form(c)).get('name') ?? '').trim().slice(0, 30); if (!s?.org_id || !await core.roleIn(u, s.org_id) || s.kind === 'unit' || s.kind === 'school') return fail(404, 'Page not found.'); if (!name) return fail(422, '写一个名字。')
    const made = await one<{ id: number }>('INSERT INTO team_groups (org_id, repo_id, name, creator_id, created_at) VALUES (?, NULL, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id', s.org_id, name, u.id, Date.now()) ?? fail(409, '已经有这个名字的讨论组了。'); said(c, `「${name}」建好了，大家都看得到。`); redirect(c, `/spaces/${s.name}/chat?group=${made.id}`) })
  // 聊着聊着定下来要做的事，变成项目里的一个任务，写明是从哪句话来的
  r.on('POST', '/spaces/:space/chat/:message/task', async c => { const { u, s, org } = await room(c), repo = s.kind === 'project' ? await repoOf(s) : undefined, m = await one<{ body: string; by: string; group_id: number }>(`SELECT m.body, a.name AS by, m.group_id FROM team_messages m JOIN team_groups g ON g.id = m.group_id JOIN users a ON a.id = m.author_id WHERE m.id = ? AND g.org_id = ? AND (g.member_ids IS NULL OR ? = ANY(g.member_ids))`, Number(c.p.message) || 0, org.id, u.id)
    if (!repo || !m) return fail(404, 'Page not found.')
    // 开头 @ 到的人不进标题；话是对谁说的，就写明想请谁来做，内核会提醒 TA
    const names = mentionedNames(m.body), to = (await peopleOf(s)).filter(p => p.login !== u.name && names.includes(p.login.toLowerCase())).map(p => p.login), shown = await shownNames(to)
    const first = plain((m.body.split('\n').find(l => l.trim()) ?? '').replace(/^\s*(@\S+\s+)+/, ''), 80)
    const i = await core.createIssue(u, repo, { title: first || '从讨论里来的任务', body: [m.body, to.length === 1 && `想请 @${to[0]} 来做。`, `来自 @${m.by} 在[讨论](/spaces/${s.name}/chat?group=${m.group_id}#msg-${c.p.message})里说的话。`].filter(Boolean).join('\n\n') })
    said(c, `变成任务了，${to.length ? `已经提醒${to.map(shown).join('、')}` : '谁都能接'}。标题和说明可以再改。`); redirect(c, `/${s.name}/research/issues/${i.number}`) })
}
