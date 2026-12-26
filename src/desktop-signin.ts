// The desktop app (Shuimu Workbench) signed in as its person. An agent's token stays an agent's: a person's own words in
// a team space (deciding, directing a follow-up, managing rooms and topics) are taken only from a person signed in on
// the site (render.ts need, web.ts human). The app asks the way an agent's client does (agents.ts askToConnect): it
// shows a code, its person approves it on the site in a browser where they are signed in, and the app takes a session
// of its own, the same kind a browser holds, for thirty days. The site keeps which sessions are the app's, on which
// computer, so its person sees them and signs any of them out (GET /api/desktop/sessions, Settings → Account).
import { randomBytes } from 'node:crypto'
import { SESSION_COOKIE } from '#forge/serve.ts'
import * as core from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { cookies, clientAddress, form, json, redirect, sendJson, type Ctx, type Router } from './http.ts'
import { avatarSrc, blankslate, html, icon, need } from './render.ts'
import { page, said } from './shell.ts'
import { approve, connectByCode } from './agents.ts'
import { answerLeave, answersHere, openLeaves } from './asks.ts'
import { teamAgents } from './team-chat.ts'

// /desktop/<code> is the page that approves; no account takes the name
core.RESERVED.add('desktop')

const now = () => Date.now()
export const DESKTOP_ASK_MS = 15 * 60_000
const POLL_S = 3
// Codes people read off a screen, as agents.ts makes them: no 0/O, 1/I/L, and no vowels.
const LETTERS = 'BCDFGHJKMNPQRSTVWXZ23456789'
const newCode = () => [...randomBytes(8)].map((b, i) => (i === 4 ? '-' : '') + LETTERS[b % LETTERS.length]).join('')

type Ask = { id: number; code: string; device: string; app: string; user_id: number | null; state: string; session_hash: string | null; created_at: number; expires_at: number; claimed_at: number | null }

const person = (c: Ctx) => {
  const u = need(c)
  if (u.kind !== 'human') core.fail(403, 'Only a person signs the desktop app in.')
  return c.viaToken ? core.fail(403, 'A person does this, signed in on the site. A token cannot.') : u
}
const askByCode = async (code: string) => await one<Ask>('SELECT * FROM desktop_signins WHERE code = ?', code.trim().toUpperCase())

// The app asks: the computer's name, as the agents' batch request gives it, and the app's own name and version.
export async function askDesktop(b: Record<string, unknown>, origin: string) {
  const device = typeof b.device === 'string' ? b.device.trim().toLowerCase() : ''
  if (!/^[a-z0-9-]{1,39}$/.test(device)) core.fail(422, 'device: the computer’s name, 1 to 39 letters, digits or hyphens.')
  const app = typeof b.app === 'string' ? b.app.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
  await run('DELETE FROM desktop_signins WHERE expires_at < ? AND state <> ?', now() - 864e5, 'claimed')
  const secret = `ss_desktop_${randomBytes(20).toString('hex')}`
  const code = newCode()
  await run('INSERT INTO desktop_signins (code, secret_hash, device, app, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    code, core.sha256(secret), device, app || '桌面程序', 'pending', now(), now() + DESKTOP_ASK_MS)
  return { user_code: code, verification_uri: `${origin}/desktop/${code}`, device_code: secret, interval: POLL_S, expires_in: DESKTOP_ASK_MS / 1000 }
}

// The app asks every few seconds. Approved, it is handed a session once, made at that moment (the site keeps only its
// hash, as for any browser's); after that the code is spent.
export async function takeDesktop(secret: string) {
  const a = await one<Ask>('SELECT * FROM desktop_signins WHERE secret_hash = ?', core.sha256(secret)) ?? core.fail(404, 'Unknown device_code: ask again with POST /api/desktop/connect.')
  if (a.state === 'denied') core.fail(403, 'The person declined this sign-in.')
  if (a.state === 'claimed' || a.state === 'ended') core.fail(410, 'This sign-in was handed over already. Sign in again.')
  if (a.state === 'pending' && a.expires_at < now()) core.fail(410, 'The request lapsed: ask again.')
  if (a.state !== 'approved') return { state: 'pending' as const, interval: POLL_S }
  const u = (await core.userById(a.user_id!)) ?? core.fail(410, 'This account is gone.')
  if (u.suspended) core.fail(403, 'This account is suspended by the site’s admins.')
  return await transaction(async () => {
    const session = await core.newSession(u)
    if (!(await run("UPDATE desktop_signins SET state = 'claimed', session_hash = ?, claimed_at = ? WHERE id = ? AND state = 'approved'", core.sha256(session), now(), a.id)).changes)
      core.fail(410, 'This sign-in was handed over already. Sign in again.')
    return { state: 'approved' as const, session, cookie: SESSION_COOKIE, login: u.name, expires_at: new Date(now() + core.SESSION_MS).toISOString() }
  })
}

// The app's sessions of this person that still sign it in, newest first.
export async function desktopSessions(u: core.User) {
  return await all<{ id: number; device: string; app: string; claimed_at: number }>(`SELECT d.id, d.device, d.app, d.claimed_at FROM desktop_signins d
    JOIN sessions s ON s.hash = d.session_hash WHERE d.user_id = ? AND d.state = 'claimed' AND s.created_at > ? ORDER BY d.claimed_at DESC`, u.id, now() - core.SESSION_MS)
}
export async function endDesktop(u: core.User, id: number) {
  const a = await one<Ask>("SELECT * FROM desktop_signins WHERE id = ? AND user_id = ? AND state = 'claimed'", id, u.id) ?? core.fail(404, 'No such desktop sign-in.')
  await transaction(async () => {
    if (a.session_hash) await run('DELETE FROM sessions WHERE hash = ?', a.session_hash)
    await run("UPDATE desktop_signins SET state = 'ended' WHERE id = ?", a.id)
  })
}

const SAID: Record<string, [string, string]> = { denied: ['已经拒绝', '那台电脑没有登录。'], approved: ['已经同意', '回到刚才的窗口，它会自己登录。'], claimed: ['已经登录', '不再需要时，在设置的「账号」里退出那台电脑。'], ended: ['这台电脑已经退出', '需要时在电脑上重新登录。'] }
async function approvePage(c: Ctx, a: Ask, u: core.User) {
  const lapsed = a.state === 'pending' && a.expires_at < now(), answered = lapsed ? ['请求已经过期', '超过 15 分钟没有回应。请在电脑上重新登录。'] : SAID[a.state]
  if (answered) return page(c, { title: '在电脑上登录', private: true, body: html`<div class="wrap narrow">${blankslate(a.state === 'denied' || lapsed ? 'circle-x' : 'check', answered[0], answered[1])}</div>` })
  await page(c, { title: '在电脑上登录', private: true, noStore: true, body: html`<div class="wrap narrow"><div class="head"><div class="grow"><h1>允许这台电脑登录？</h1><p>电脑 <b>${a.device}</b> 上的 <b>${a.app}</b> 请求用你的账号 <b>@${u.name}</b> 登录。请确认编号 <b class="mono">${a.code}</b> 和电脑上显示的一致。</p></div></div>
    <p class="note note-warn">${icon('alert')}<span>只同意你自己刚刚发起的登录。别人发给你的编号，一律拒绝。</span></p>
    <p class="meta" style="margin:16px 0 20px">登录以后，那台电脑能做你在网页上能做的事，有效 30 天，随时可以在设置的「账号」里退出。</p>
    <form class="acts" method="post"><button class="btn primary lg" name="answer" value="approve">同意登录</button><button class="btn lg" name="answer" value="deny">拒绝</button></form>
    <form method="post" action="/logout" style="margin-top:18px"><input type="hidden" name="next" value="/desktop/${a.code}"><button class="act">换一个账号</button></form></div>` })
}

// Asking needs no account, so one address asks sixty times in ten minutes at most (kept in this process: enough to
// keep a script from filling the table, not a count to rely on).
const ASKS_PER_ADDRESS = 60, ASK_WINDOW = 10 * 60_000
const asked = new Map<string, number[]>()
function countAsk(c: Ctx) {
  const at = now(), from = clientAddress(c.req)
  const recent = (asked.get(from) ?? []).filter(t => t > at - ASK_WINDOW)
  if (recent.length >= ASKS_PER_ADDRESS) core.fail(429, 'Too many sign-in requests from here. Try again in ten minutes.')
  recent.push(at)
  asked.set(from, recent)
  if (asked.size > 10_000) for (const [k, v] of asked) if (!v.some(t => t > at - ASK_WINDOW)) asked.delete(k)
}

export function desktopSigninRoutes(r: Router) {
  r.on('POST', '/api/desktop/connect', async c => (countAsk(c), sendJson(c, await askDesktop(await json(c), c.origin), 201)))
  r.on('POST', '/api/desktop/connect/token', async c => {
    const b = await json(c)
    const answer = await takeDesktop(typeof b.device_code === 'string' ? b.device_code : '')
    sendJson(c, answer, answer.state === 'pending' ? 202 : 200)
  })
  // The app signed in as its person approves the agents its own computer asked for (`shuimu login`, which it ran): one
  // approval in the browser in all, the person's sign-in, and none for the agents. Each takes the name it was offered.
  r.on('POST', '/api/desktop/agents/:code/approve', async c => {
    const u = person(c)
    const x = await connectByCode(c.p.code) ?? core.fail(404, 'No such request. It may have lapsed: ask again.')
    const made = await approve(u, x.code)
    sendJson(c, { agents: made.map(a => a.name) })
  })
  // Who the app is signed in as, and their team spaces (the kernel's /api/user takes tokens alone).
  r.on('GET', '/api/desktop/me', async c => {
    const u = person(c)
    const [spaces, invited] = await Promise.all([core.orgsOf(u), core.orgsOf(u, 'invited')])
    sendJson(c, {
      login: u.name, avatar_url: c.origin + avatarSrc(u.name), html_url: `${c.origin}/${u.name}`,
      // each space's agents, so the app can say which of its computer's agents listen there
      spaces: await Promise.all(spaces.map(async m => ({ login: m.org, description: m.description, role: m.role, avatar_url: c.origin + avatarSrc(m.org),
        agents: (await teamAgents({ id: m.org_id } as core.User)).map(a => a.name) }))),
      invitations: invited.map(m => ({ login: m.org, description: m.description, role: m.role })),
    })
  })
  r.on('GET', '/api/desktop/sessions', async c => {
    const u = person(c)
    sendJson(c, { sessions: (await desktopSessions(u)).map(s => ({ id: s.id, device: s.device, app: s.app, signed_in_at: new Date(Number(s.claimed_at)).toISOString() })) })
  })
  r.on('DELETE', '/api/desktop/sessions/:id', async c => {
    await endDesktop(person(c), Number(c.p.id) || core.fail(404, 'No such desktop sign-in.'))
    sendJson(c, { ended: true })
  })
  // The app signs itself out: its own session ends, as a browser's does at Sign out.
  r.on('POST', '/api/desktop/sign-out', async c => {
    person(c)
    const sid = cookies(c.req)[SESSION_COOKIE]
    if (sid) await transaction(async () => {
      await run("UPDATE desktop_signins SET state = 'ended' WHERE session_hash = ?", core.sha256(sid))
      await core.endSession(sid)
    })
    sendJson(c, { ended: true })
  })
  r.on('POST', '/settings/desktop/:id/end', async c => {
    await endDesktop(person(c), Number(c.p.id) || core.fail(404, 'No such desktop sign-in.'))
    said(c, '那台电脑退出登录了。')
    redirect(c, '/settings/account')
  })
  // What sessions of the person's agents ask leave for right now, and their answer (asks.ts), for the shell. By the
  // person's own session: a token of theirs never answers, or a session could allow itself.
  r.on('GET', '/api/desktop/asks', async c => { const u = person(c); sendJson(c, { on: await answersHere(u), asks: await openLeaves(u) }) })
  r.on('POST', '/api/desktop/asks/:id', async c => {
    const u = person(c), b = await json(c), a = await core.userByName(String(b.agent ?? ''))
    if (a?.kind !== 'agent' || !await core.sameParty(u, a.id)) return core.fail(404, 'No such agent of yours.')
    await answerLeave(u, a, Number(c.p.id), String(b.answer ?? ''))
    sendJson(c, { ok: true })
  })
  r.on('GET', '/desktop/:code', async c => {
    if (!c.user) return redirect(c, `/login?next=${encodeURIComponent(c.url.pathname)}`)
    const u = person(c)
    const a = await askByCode(c.p.code) ?? core.fail(404, 'No such request. It may have lapsed: ask again from the app.')
    if (a.user_id && a.user_id !== u.id) core.fail(404, 'No such request. It may have lapsed: ask again from the app.')
    await approvePage(c, a, u)
  })
  r.on('POST', '/desktop/:code', async c => {
    const u = person(c)
    const f = await form(c)
    const a = await askByCode(c.p.code) ?? core.fail(404, 'No such request. It may have lapsed: ask again from the app.')
    if (a.state !== 'pending' || a.expires_at < now()) return approvePage(c, a, u)
    const to = f.get('answer') === 'deny' ? 'denied' : 'approved'
    // one answer goes on: of two at once (two tabs), the other sees how it stands
    await run('UPDATE desktop_signins SET state = ?, user_id = ? WHERE id = ? AND state = ?', to, u.id, a.id, 'pending')
    await approvePage(c, (await askByCode(a.code))!, u)
  })
}
