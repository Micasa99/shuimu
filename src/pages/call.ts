// 征集：一个组织把「请提出科学问题」转给老师和同学，看谁打开了、提了什么、走到哪一步。
// 转发的人不用审题，也不用批准给谁看；草稿没送出来之前，这里只数得到有几份正在写，看不到内容。
import { challengeId, invitation } from './edition.ts'
import { randomBytes } from 'node:crypto'

import { fail, type User } from '../core.ts'
import { all, one, run } from '../db.ts'
import { contestById, contests, daysLeft, isOpen, SENT, type Contest } from '../contests.ts'
import { cookies, form, redirect, send, type Ctx, type Router } from '../http.ts'
import { hrefOf, problemsFor, type Problem } from '../library.ts'
import { linkBox, qrcode } from '../parts.ts'
import { person, shownNames, unitName } from '../people.ts'
import { ago, html, icon, raw } from '../render.ts'
import { said } from '../shell.ts'
import { leads, leadsOf, placeOf, spaceById, type Space } from '../spaces.ts'

export type Link = { code: string; org_id: number; contest: string; name: string; created_at: number; opened_at: number | null }
export const linkBy = (code: string) => (/^[\w-]{8,24}$/.test(code) ? one<Link>('SELECT * FROM call_links WHERE code = ?', code) : undefined)
async function linkFor(u: User, s: Space, contest: string, name = '') {
  if (!await leads(u, s)) fail(403, '由组织的负责人发起征集。')
  await run('INSERT INTO call_links (code, org_id, contest, name, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, contest, name) DO NOTHING', randomBytes(7).toString('base64url'), s.org_id, contest, name.trim().slice(0, 40), u.id, Date.now())
  return (await one<Link>('SELECT * FROM call_links WHERE org_id = ? AND contest = ? AND name = ?', s.org_id, contest, name.trim().slice(0, 40)))!
}
const calling = async () => (await contests()).filter(x => isOpen(x, 'call'))
const deadline = (x: Contest) => { const s = x.stages.find(y => y.key === 'call'); return s?.to ? `${Number(s.to.slice(5, 7))} 月 ${Number(s.to.slice(8))} 日` : '' }
// 发出去的话。开头写清是哪个院系、在什么地方征集；往下只说三件事：写什么、给谁看由你定、多久写完
function notice(s: Space, x: Contest | undefined, url: string, contact: string, long: boolean, to = '') {
  const whose = s.kind === 'unit' ? s.title : `「${s.title}」`, where = '水木研智（清华大学科学智能平台）'
  const sure = x && !x.notice // 比赛还没有正式公布（写着「以正式通知为准」），转给全系的通知里就不提它
  return [to ? `${to}，您好！` : '各位老师、同学：', to ? `${whose}正在${where}上征集科学问题，想请您把手上想弄明白、愿意让更多人一起研究的一个问题写下来。` : `${whose}正在${where}上征集科学问题。请把您手上想弄明白、愿意让更多人一起研究的问题写下来。`,
    ...(long ? ['需要写的只有三件事：\n1. 要弄明白什么\n2. 目前知道什么\n3. 怎样算有进展、怎么检验', '大约十分钟，手机也能写。写到一半可以存着，请学生接着补充，也可以让自己的智能体帮忙查文献。', '问题公开，还是只给清华校内看，由您自己选。提出以后会有自己的页面，别人可以跟进、提问、接着研究，进展会提醒您。']
      : ['写清三件事就行：要弄明白什么、目前知道什么、怎样算有进展。大约十分钟，手机也能写。公开还是只给校内看，由您决定。']),
    ...(sure ? [`几天内能检验出结果的，可以同时参加「${x.title}」${x.organiser ? `（${x.organiser}主办）` : ''}${deadline(x) ? `，截止 ${deadline(x)}` : ''}。没有列入赛题，问题照样开放。`] : []), `从这里写：${url}`, ...(contact ? [`联系：${contact}`] : [])].join('\n\n')
}
// 单独发出去的每一位走到哪了；从公用链接来的，一份题算一位
export const LINK = { got: '已提出', writing: '正在写', opened: '打开过，还没写', sent: '还没打开' } as const
export type LinkState = keyof typeof LINK
export async function linksOf(s: Pick<Space, 'org_id'>, contest: string) {
  const rows = (await all<Link & { got: number; all: number }>(`SELECT l.*, (SELECT COUNT(*) FROM problems p WHERE p.link = l.code AND (p.state <> 'draft' OR EXISTS (SELECT 1 FROM contest_problems cp WHERE cp.problem = p.id))) AS got, (SELECT COUNT(*) FROM problems p WHERE p.link = l.code) AS all
    FROM call_links l WHERE l.org_id = ? AND l.contest = ? ORDER BY l.created_at`, s.org_id, contest)).map(l => ({ ...l, got: Number(l.got), all: Number(l.all) }))
  const from = rows.some(l => !l.name && Number(l.got)) ? await all<{ title: string; asker: string }>(`SELECT p.title, a.name AS asker FROM problems p JOIN call_links l ON l.code = p.link AND l.name = '' AND l.org_id = ? AND l.contest = ? JOIN users a ON a.id = p.asker_id WHERE p.state <> 'draft' OR EXISTS (SELECT 1 FROM contest_problems cp WHERE cp.problem = p.id) ORDER BY p.created_at`, s.org_id, contest) : []
  const named = rows.filter(l => l.name).map(l => ({ ...l, state: (l.got ? 'got' : l.all ? 'writing' : l.opened_at ? 'opened' : 'sent') as LinkState })), open = rows.find(l => !l.name)
  const count = (k: LinkState) => named.filter(l => l.state === k).length + (k === 'got' ? open?.got ?? 0 : k === 'writing' ? (open?.all ?? 0) - (open?.got ?? 0) : 0)
  return { named, from, writing: (open?.all ?? 0) - (open?.got ?? 0), count, total: (Object.keys(LINK) as LinkState[]).reduce((n, k) => n + count(k), 0) }
}
// 现在征的是哪一次、还有几天、通知和提醒怎么写
export async function callOf(c: Ctx, u: User, s: Space, contest?: string | null) {
  const open = await calling(), x = open.find(y => y.id === contest) ?? open[0], [link, links, heads] = await Promise.all([linkFor(u, s, x?.id ?? ''), linksOf(s, x?.id ?? ''), leadsOf(s)]), shown = await shownNames(heads.map(h => h.login)), url = `${c.origin}/call/${link.code}`
  const contact = s.contact || heads.slice(0, 1).map(h => `${shown(h.login)}${h.duty ? `（${h.duty}）` : ''}`).join('')
  return { open, x, url, links, left: x ? daysLeft(x.stages.find(y => y.key === 'call')) : null, until: x ? deadline(x) : '', text: (long = false) => notice(s, x, url, contact, long), letter: (l: Link) => notice(s, x, `${c.origin}/call/${l.code}`, contact, false, l.name),
    nudge: (l: Link) => `${l.name}：\n\n想再请您看一眼科学问题征集${x && !x.notice && deadline(x) ? `，${deadline(x)}截止` : ''}。写清要弄明白什么、目前知道什么、怎样算有进展就行，十分钟左右。写不完可以先存着，请学生接着写。\n\n${c.origin}/call/${l.code}` }
}
type Row = Problem & { from: string | null; sent: keyof typeof SENT | null }
async function rowsOf(c: Ctx, s: Space): Promise<{ rows: Row[]; drafts: number }> {
  const key = s.kind === 'unit' ? s.unit : s.org_id, where = s.kind === 'unit' ? '(p.unit = ? OR p.link IN (SELECT code FROM call_links WHERE org_id = ?))' : '(p.org_id = ? OR p.link IN (SELECT code FROM call_links WHERE org_id = ?))'
  const list = await problemsFor(c.user, `${where} AND p.state IN ('open', 'closed') ORDER BY p.opened_at DESC LIMIT 300`, key, s.org_id)
  // 送去比赛但还没开放的：负责人看得到题目和进度，内容要等提出的人开放
  const sent = await all<{ problem: string; state: keyof typeof SENT; title: string; asker: string | null; unit: string; created_at: number; name: string | null }>(`SELECT cp.problem, cp.state, p.title, a.name AS asker, p.unit, cp.created_at, l.name FROM contest_problems cp JOIN problems p ON p.id = cp.problem LEFT JOIN users a ON a.id = p.asker_id LEFT JOIN call_links l ON l.code = p.link WHERE ${where} ORDER BY cp.created_at DESC`, key, s.org_id)
  const state = new Map(sent.map(x => [x.problem, x])), have = new Set(list.map(p => p.id))
  const hidden = sent.filter(x => !have.has(x.problem)).map(x => ({ id: x.problem, title: x.title, asker: x.asker, unit: x.unit, state: 'draft', repo: null, opened_at: x.created_at, follows: 0, outcomes: 0, projects: 0 }) as unknown as Problem)
  const names = new Map((await all<{ id: string; name: string }>('SELECT p.id, l.name FROM problems p JOIN call_links l ON l.code = p.link WHERE l.org_id = ?', s.org_id)).map(r => [r.id, r.name]))
  const drafts = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM problems p WHERE p.state = 'draft' AND p.link IN (SELECT code FROM call_links WHERE org_id = ?) AND NOT EXISTS (SELECT 1 FROM contest_problems cp WHERE cp.problem = p.id)`, s.org_id)
  return { rows: [...hidden, ...list].map(p => ({ ...p, from: names.get(p.id) || null, sent: state.get(p.id)?.state ?? null })), drafts: Number(drafts!.n) }
}
const where = (r: Row) => [r.state === 'open' ? (r.sees === 'campus' ? '已开放（校内）' : '已开放') : r.state === 'closed' ? '已关闭' : '还没开放', r.sent ? SENT[r.sent] : ''].filter(Boolean).join(' · ')

export async function callTab(c: Ctx, s: Space) {
  const u = person(c), [{ open, x, url, links, text, letter, nudge }, { rows, drafts }] = await Promise.all([callOf(c, u, s, c.url.searchParams.get('contest')), rowsOf(c, s)]), shown = await shownNames([...rows.map(r => r.asker), ...links.from.map(p => p.asker)])
  const kinds = Object.keys(LINK) as LinkState[], sent = links.named.length + links.from.length + links.writing
  return html`<div class="split"><div>
    <section><div class="bar"><h2>转给老师和同学</h2>${open.length > 1 ? html`<nav class="chips right">${open.map(y => html`<a href="?tab=call&contest=${y.id}"${y.id === x?.id ? raw(' aria-current="page"') : ''}>${y.title}</a>`)}</nav>` : ''}</div>
      <div class="copybox"><textarea class="txt" id="notice" rows="14" aria-label="征集通知，可以改">${text()}</textarea><footer><button class="btn sm primary" type="button" data-copy data-from="#notice">${icon('copy', '', 14)}复制，发到微信群</button><button class="btn sm" type="button" data-copy="${text(true)}">${icon('mail', '', 14)}复制邮件版</button><span class="meta">可以按您的口气改了再复制</span></footer></div>${x?.notice ? html`<p class="meta" style="margin-top:10px">「${x.title}」的安排还没有正式公布，通知里先不提，公布以后会自己加上。</p>` : ''}</section>
    <section id="sent"><div class="bar"><h2>单独发给老师${sent ? html`<span class="count">${sent}</span>` : ''}</h2></div><p class="meta" style="margin-bottom:12px">每人一条自己的链接，才看得出谁还没打开。整张名单可以一次贴进来。</p>
      <form class="name-list" method="post" action="/${s.name}/call"><input type="hidden" name="contest" value="${x?.id ?? ''}"><textarea name="name" rows="1" placeholder="例如：王老师、李老师课题组" aria-label="老师或课题组，用顿号或换行分开" required></textarea><button class="btn">写好链接</button></form>
      ${links.named.map(l => html`<div class="row slim"><i class="dot m${kinds.indexOf(l.state)}"></i><div class="grow"><b class="t">${l.name}</b> <span class="meta">${LINK[l.state]}</span></div>${l.state === 'got' ? '' : l.state === 'sent' ? html`<button class="btn sm" type="button" data-copy="${letter(l)}">${icon('copy', '', 14)}复制给 TA</button>` : html`<button class="btn sm" type="button" data-copy="${nudge(l)}">${icon('bell', '', 14)}复制提醒</button>`}
        <details class="menu"><summary class="tool" aria-label="${l.name}">${icon('dots')}</summary><div class="menu-pop"><div class="menu-group"><button type="button" data-copy="${c.origin}/call/${l.code}">${icon('link')}<span>只复制链接</span></button>${l.state === 'sent' ? html`<button type="button" data-copy="${nudge(l)}">${icon('bell')}<span>复制一条提醒</span></button>` : ''}${l.all ? '' : html`<form method="post" action="/${s.name}/call/drop"><button name="code" value="${l.code}">${icon('trash')}<span>不用再等 TA</span></button></form>`}</div></div></details></div>`)}
      ${links.from.map(p => html`<div class="row slim"><i class="dot m${kinds.indexOf('got')}"></i><div class="grow"><b class="t">${shown(p.asker)}</b> <span class="meta">${LINK.got} · 从群里的链接来</span></div></div>`)}${links.writing ? html`<p class="meta" style="margin-top:10px">还有 ${links.writing} 位从群里的链接来，正在写。写好送出以前看不到是谁。</p>` : ''}</section>
    <section><div class="bar"><h2>${s.kind === 'unit' ? '本院系的问题' : '我们的问题'}<span class="count">${rows.length}</span></h2>${rows.length ? html`<a class="more" href="/${s.name}/call.csv">${icon('download', '', 14)}导出表格</a>` : ''}</div>
      ${rows.length ? html`<div class="scroll"><table class="table"><thead><tr><th>题目</th><th>提出的人</th><th>走到哪了</th><th class="n">关注</th><th class="n">时间</th></tr></thead><tbody>${rows.slice(0, 100).map(r => html`<tr><td>${r.repo ? html`<a class="link" href="${hrefOf(r)}">${r.title}</a>` : r.title}</td><td>${shown(r.asker)}${r.from ? html` <span class="meta">${r.from}</span>` : ''}</td><td>${where(r)}</td><td class="n">${r.follows || ''}</td><td class="n meta">${r.opened_at ? ago(Number(r.opened_at)) : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="empty slim">还没有。老师写好送出后，会出现在这里。</p>`}
      ${drafts ? html`<p class="meta" style="margin-top:10px">另有 ${drafts} 份从你的链接开始、还在写的草稿。写完之前只有本人看得到。</p>` : ''}</section></div>
    <aside class="aside"><div><h3>常被问到的</h3><ul class="qa"><li><b>要我审题吗？</b>不用。写得好不好由老师和参与的人判断，您只管转通知、看进度。</li><li><b>一定要公开吗？</b>不用。可以只给清华校内看，也可以先不开放。</li><li><b>会不会泄露没发表的想法？</b>只写愿意让别人知道的部分。草稿只有本人和他请来的人看得到。</li><li><b>没选上比赛怎么办？</b>问题照样开放，谁感兴趣都能接着研究。</li></ul></div>
      ${x?.id === challengeId ? html`<div><h3>院系征题</h3><a class="link" href="${invitation(s.unit)}">预览征题邀请 →</a><br><a class="link" href="${invitation(s.unit,true)}">选择题卡并下载海报 →</a><p class="meta">海报使用公开院系链接。需要记录邀请进度时，请使用左侧征集通知。</p></div>` : ''}
      <div><h3>线下用</h3><div class="qrside">${qrcode(url, 118)}<p class="meta">贴在通知栏或放进幻灯片。扫码打开征集。</p></div></div></aside></div>`
}

export function callRoutes(r: Router) {
  // 收到通知的人从这里进来：记住是谁转的，直接开始写
  r.on('GET', '/call/:code', async c => {
    const l = await linkBy(c.p.code), s = l && await spaceById(l.org_id)
    if (!l || !s) return fail(404, '这个征集链接没有了，请向发给你的人再要一次。')
    if (!l.opened_at && !await leads(c.user, s)) await run('UPDATE call_links SET opened_at = ? WHERE code = ? AND opened_at IS NULL', Date.now(), l.code)
    c.res.appendHeader('set-cookie', `call=${l.code}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 86_400}${c.origin.startsWith('https:') ? '; Secure' : ''}`)
    redirect(c, l.contest === challengeId ? invitation(s.unit) : '/problems/new')
  })
  r.on('POST', '/:owner/call', async c => {
    const u = person(c), f = await form(c), s = await placeOf(c.p.owner) ?? fail(404, 'Page not found.'), names = [...new Set((f.get('name') ?? '').split(/[\n,，、;；]+/).map(x => x.trim()).filter(Boolean))].slice(0, 200)
    if (!names.length) fail(422, '写上老师或课题组的名字。')
    if (f.get('contest') && !await contestById(f.get('contest')!)) fail(404, '没有这项活动。')
    for (const name of names) await linkFor(u, s, f.get('contest') ?? '', name)
    said(c, `${names.length > 1 ? `${names.length} 条` : `给${names[0]}的`}链接写好了，还没有发。点「复制给 TA」，贴到微信里。`)
    redirect(c, `/${s.name}?tab=call#sent`)
  })
  r.on('POST', '/:owner/call/drop', async c => {
    const u = person(c), s = await placeOf(c.p.owner) ?? fail(404, 'Page not found.'), code = (await form(c)).get('code') ?? ''
    if (!await leads(u, s)) fail(403, '由组织的负责人发起征集。')
    const gone = await run("DELETE FROM call_links WHERE code = ? AND org_id = ? AND name <> '' AND NOT EXISTS (SELECT 1 FROM problems p WHERE p.link = call_links.code)", code, s.org_id)
    if (!gone.changes) fail(409, '已经开始写了，链接留着才接得上。')
    said(c, '从名单里去掉了，那条链接也不再能用。')
    redirect(c, `/${s.name}?tab=call#sent`)
  })
  r.on('GET', '/:owner/call.csv', async c => {
    const u = person(c), s = await placeOf(c.p.owner) ?? fail(404, 'Page not found.')
    if (!await leads(u, s)) fail(403, '由组织的负责人导出。')
    const { rows } = await rowsOf(c, s), shown = await shownNames(rows.map(r => r.asker))
    // 以 = + - @ 开头的格子，表格软件会当公式算，前面加一个引号
    const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replaceAll('"', '""')}"`
    const csv = [['题目', '提出的人', '院系', '从哪条链接来', '走到哪了', '关注', '成果', '地址'], ...rows.map(r => [r.title, shown(r.asker), unitName(r.unit), r.from ?? '', where(r), String(r.follows), String(r.outcomes), r.repo ? c.origin + hrefOf(r) : ''])].map(l => l.map(cell).join(',')).join('\r\n')
    send(c, 200, `\ufeff${csv}\r\n`, 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="${s.name}-problems.csv"`, 'cache-control': 'private, no-store' })
  })
}
// 正从哪条征集链接过来
export async function cameBy(c: Ctx) { const l = await linkBy(cookies(c.req).call ?? ''), s = l && await spaceById(l.org_id); return l && s ? { link: l, space: s, contest: l.contest ? await contestById(l.contest) : undefined } : null }
