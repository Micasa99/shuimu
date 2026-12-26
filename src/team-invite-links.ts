// A link delegates a member invitation only while its issuer is still an admin.
// Membership transitions and notifications stay in swarmforge.
import { randomBytes } from 'node:crypto'
import * as core from './core.ts'
import { one, run, transaction } from './db.ts'
import { cookies, form, redirect, sendJson, type Ctx, type Router } from './http.ts'
import { shownNames } from './people.ts'
import { html, icon } from './render.ts'
import { page } from './shell.ts'
import { spaceByName } from './spaces.ts'
import { joinedByLink, linkJoinsFull } from './space-limits.ts'

const joinPath = (org: core.User) => `/spaces/${org.name}/join`
async function current(org: core.User) {
  const row = await one<{ code: string; issuer_id: number; created_at: number }>(
    'SELECT code, issuer_id, created_at FROM team_invite_links WHERE org_id = ? AND created_at > ?', org.id, Date.now() - core.INVITE_MS)
  if (!row) return
  const issuer = await core.userById(row.issuer_id)
  if (issuer?.kind === 'human' && await core.roleIn(issuer, org.id) === 'admin') return { ...row, issuer }
}
const expires = (at: number) => `还有 ${Math.max(1, Math.ceil((at + core.INVITE_MS - Date.now()) / 864e5))} 天失效`

// 邀请链接：第一次按下才生成，14 天有效，随时能停用
export async function inviteLinkBox(c: Ctx, org: core.User) {
  const link = await current(org), url = link ? `${c.origin}${joinPath(org)}?code=${link.code}` : ''
  return link ? html`<div class="linkbox"><span>${url.replace(/^https?:\/\//, '')}</span><button class="btn sm" type="button" data-copy="${url}">${icon('copy', '', 14)}复制</button></div>
    <form class="metas" style="margin-top:7px" method="post" action="/spaces/${org.name}/invite-link/revoke"><span>${expires(link.created_at)}</span><button class="act" name="code" value="${link.code}">停用</button></form>`
    : html`<form method="post" action="/spaces/${org.name}/invite-link"><button class="btn sm">${icon('link', '', 14)}生成邀请链接</button></form>`
}

// 点开链接看到的那一页：谁请的、请进哪里、一个按钮。谁都能进的那条和只给一个人的那条（orgs.ts）长得一样
export const joinBox = (o: { by: string; title: string; line: string; project: boolean; next: string; act?: unknown }) => html`<div class="auth"><p class="meta">${o.by}邀请你</p><h1>加入${o.title}</h1><p>${o.line || (o.project ? '加入以后能看到这个项目的讨论、任务和资料。' : '加入以后能看到这里的讨论和资料。')}</p>
      ${o.act || html`<a class="btn primary lg full" href="/login?next=${encodeURIComponent(o.next)}">登录后加入</a><p class="foot-line">没有账号也一样：收一次邮箱验证码就进来，不用设密码。校外邮箱也可以。</p>`}</div>`

function person(c: Ctx) {
  if (c.viaToken || c.user?.kind !== 'human' || c.user.suspended) return core.fail(403, 'Sign in with a personal account.')
  return c.user
}
const team = async (c: Ctx) => await core.orgByName(c.p.org) ?? core.fail(404, 'User not found.')
// 链接里的名字对不对都答同一句，不让人拿它去试有没有这个项目
const invitedTo = async (c: Ctx) => await core.orgByName(c.p.org)

export function teamInviteRoutes(r: Router) {
  r.on('POST', '/spaces/:org/invite-link', async c => {
    const org = await team(c), admin = person(c)
    const link = await transaction(async () => {
      await core.needAdmin(admin, org)
      const active = await current(org)
      if (active) return active
      const code = randomBytes(24).toString('base64url'), created_at = Date.now()
      await run(`INSERT INTO team_invite_links (org_id, issuer_id, code, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (org_id) DO UPDATE SET issuer_id=excluded.issuer_id, code=excluded.code, created_at=excluded.created_at`,
        org.id, admin.id, code, created_at)
      return { code, created_at }
    })
    if (c.req.headers.accept?.includes('application/json')) { c.res.setHeader('cache-control', 'no-store'); return sendJson(c, { url: c.origin + joinPath(org) + '?code=' + link.code, expiry: expires(link.created_at) }) }
    redirect(c, `/${org.name}?tab=people`)
  })
  r.on('POST', '/spaces/:org/invite-link/revoke', async c => {
    const org = await team(c), admin = person(c), code = (await form(c)).get('code') ?? ''
    await transaction(async () => {
      await core.needAdmin(admin, org)
      await run('DELETE FROM team_invite_links WHERE org_id = ? AND code = ?', org.id, code)
    })
    redirect(c, `/${org.name}?tab=people`)
  })

  r.on('GET', '/spaces/:org/join', async c => {
    const org = await invitedTo(c)
    if (!org) return expired(c)
    const path = joinPath(org)
    if (c.user && await core.roleIn(person(c), org.id)) return redirect(c, `/${org.name}`)
    const code = c.url.searchParams.get('code') ?? cookies(c.req).team_join
    const link = await current(org)
    if (!link || link.code !== code) return expired(c)
    // Keep the bearer code out of login redirects and OAuth state.
    if (!c.user) c.res.appendHeader('set-cookie', `team_join=${code}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=3600${c.origin.startsWith('https:') ? '; Secure' : ''}`)
    const sp = await spaceByName(org.name), title = sp?.title ?? org.name, shown = await shownNames([link.issuer.name, c.user?.name])
    c.res.setHeader('referrer-policy', 'strict-origin')
    await page(c, { title: `加入${title}`, bare: true, private: true, noStore: true, body: joinBox({ by: shown(link.issuer.name), title, line: sp?.line ?? '', project: sp?.kind === 'project', next: path,
      act: c.user && html`<form method="post" action="${path}"><input type="hidden" name="code" value="${code}"><button class="btn primary lg full" type="submit">以 ${shown(c.user.name)} 的身份加入</button></form>` }) })
  })
  r.on('POST', '/spaces/:org/join', async c => {
    const org = await team(c), u = person(c), f = await form(c), code = f.get('code'), answer = f.get('answer')
    if (answer === 'yes') { await core.acceptInvitation(u, org); return redirect(c, `/${org.name}`) }
    if (answer === 'no') { await core.removeMembership(u, org, u.name); return redirect(c, '/') }
    const joined = await transaction(async () => {
      if (await core.roleIn(u, org.id)) return true
      const link = await current(org)
      if (!link || link.code !== code) return false
      // one invited by name already joins as ever; anyone else is one of the day's joins by link (src/space-limits.ts)
      const invited = (await core.membership(org, u))?.state === 'invited'
      if (!invited && await linkJoinsFull(org)) return 'full'
      const m = await core.setMembership(link.issuer, org, u.name, 'member')
      if (m.state === 'invited') await core.acceptInvitation(u, org)
      if (!invited) await joinedByLink(org, link.issuer, u)
      return true
    })
    if (joined === 'full') return full(c)
    if (!joined) return expired(c)
    redirect(c, `/${org.name}`, { 'set-cookie': `team_join=; Path=${joinPath(org)}; HttpOnly; SameSite=Lax; Max-Age=0` })
  })
}

const ended = (c: Ctx, status: number, title: string, text: string) => page(c, { title, status, private: true, noStore: true, bare: true, body: html`<div class="auth"><h1>${title}</h1><p>${text}</p></div>` })
const full = (c: Ctx) => ended(c, 429, '今天通过这个链接加入的人太多了', '明天再试，或请负责人按用户名邀请你。')
const expired = (c: Ctx) => ended(c, 410, '这个邀请链接已经失效', '请向发给你的人要一个新的。')
