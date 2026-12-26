// A person's e-mail address, and the codes that prove it: signing up (the address first, the account only once its
// code comes back), getting back in with a new password, and changing the address. The kernel keeps names, passwords
// and sessions (swarmforge core.ts signup, login, setPassword); the site keeps the addresses, only verified ones, one
// account an address. The rules are borrowed, not made up (The Copenhagen Book, Lucia's guides, OWASP's cheat sheets;
// docs/design.md "账号、注册和数据库"):
// - a code is 8 digits (4 for a text), lasts 15 minutes and works once; a new one for the same use leaves the ones before it working
//   (else a stranger who asks for one voids the code its owner holds), and once one is used the others end with it;
// - a sign-up mail also carries a link with 256 random bits in it, a second key to the same code: opening it spends
//   nothing (mail scanners open links before people do), the account made with it does, and it goes only in mails to a
//   site that knows its own address (PUBLIC_URL, or this machine), never one a request's Host header made up;
// - five wrong tries end a code; a browser gets one a minute for each use and address, an address five an hour for each
//   use, a sender twenty an hour;
// - a code answers only to whoever asked for it: the browser that asked (a key in a cookie of its own, which the page
//   with the form gives it), or for a new address the account. Else a stranger who set the address in their own browser
//   could end its owner's codes with five wrong guesses, and keep them out of their account (11-29). Since then a reset
//   mail carries a link too, which works in any browser once the address is typed: codes a stranger asked for land in
//   the owner's inbox, and use up the address's hour, so what reaches the owner must be theirs to use (12-01);
// - only a code's hash is kept, tied to its use and its address, and compared in constant time;
// - nothing here tells a stranger whether an address has an account: asking answers the same and takes as long either
//   way, and what differs is what the mail says, which only the address's owner reads.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import * as core from './core.ts'
import { settle } from './house.ts'
import { isCampusMail } from './people.ts'
import { fail, HttpError, type User } from './core.ts'
import { all, one, run, transaction } from './db.ts'
import { LOCAL, ready, send, type Extra } from './mail.ts'
import { addressChangedMail, changeMail, passwordChangedMail, resetMail, signupMail as signupMessage, takenMail as takenMessage } from './mails.ts'

const DIGITS = 8, TRIES = 5, MINUTE = 60_000, HOUR = 60 * MINUTE
// A code carried by a text is four digits: five guesses end it and one text costs money to send (src/sms.ts). Mail keeps
// eight, where a wrong guess costs nothing to make.
const digitsOf = (purpose: Purpose) => (purpose.startsWith('phone-') ? 4 : DIGITS)
export const LASTS = 15 * MINUTE
const PER_ADDRESS = 5, PER_SENDER = 20
// 校园网几栋楼共用一个出口地址，一间教室里的人同时注册就会超过 20；清华邮箱只能本人收信，放宽到 600
const PER_CAMPUS = 600
// A phone's codes (src/phone.ts) are the mail's, kept the same way: only the hash, under their own use.
export type Purpose = 'enter' | 'signup' | 'reset' | 'change' | 'phone-login' | 'phone-change' | 'phone-release' | 'phone-carrier-attempt'
// SMS requests count towards the send limits as soon as they are reserved, and become usable only after delivery is accepted.
export const PHONE_SMS_PENDING = -1
type Code = { id: number; user_id: number | null; hash: string; tries: number }
type Mail = [subject: string, text: string, extra?: Extra]

export const addressOf = async (u: User) => await (await one<{ address: string }>('SELECT address FROM emails WHERE user_id = ?', u.id))?.address
export async function userByAddress(address: string) {
  const row = await one<{ user_id: number }>('SELECT user_id FROM emails WHERE address = ?', address.trim().toLowerCase())
  return row && (await core.userById(row.user_id))
}
// Provider-verified addresses can identify a registration collision. Only emails prove recovery ownership.
export const CONNECT_EXISTING = 'Sign in to your existing account, then connect this sign-in method in Settings.'
export const providerEmailHint = (address: string) => core.sha256(address.trim().toLowerCase())
export const providerKnowsAddress = (address: string, exceptUser?: number) => one(`SELECT 1 FROM oauth_accounts
  WHERE email_hint = ? AND user_id IS DISTINCT FROM ?::bigint AND detached_at IS NULL AND revoked_at IS NULL LIMIT 1`, providerEmailHint(address), exceptUser ?? null)
// An address as the site keeps it: trimmed and in lower case, nothing else changed (a +tag stays). ASCII only: the site
// does not speak SMTPUTF8. Angle brackets, spaces and control characters would let it say more to the mail server.
export function usableAddress(s: string) {
  const a = s.trim().toLowerCase()
  return a.length <= 255 && /^[\x21-\x7e]+$/.test(a) && /^[^@<>]+@[^@<>.]+(\.[^@<>.]+)+$/.test(a) ? a : undefined
}
export function checkAddress(s: string) {
  return usableAddress(s) ?? fail(422, 'That is not an e-mail address.')
}
// The address is this account's from now on. Callers have verified it, or are the site's own scripts (the demo).
export async function setAddress(u: User, address: string) {
  if (await one('SELECT 1 FROM emails WHERE address = ? AND user_id <> ?', address, u.id)) fail(422, 'That address already belongs to an account.')
  try {
    await run('INSERT INTO emails (user_id, address, verified_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET address = excluded.address, verified_at = excluded.verified_at', u.id, address, Date.now())
  } catch (error) {
    if ((error as { code?: string }).code === '23505') fail(422, 'That address already belongs to an account.')
    throw error
  }
}

// ---- 用邮箱验证码直接进来 -------------------------------------------------------------
// 有账号的就登录，没有的当场建一个（用户名取邮箱 @ 前面那段，密码以后想设再设）。答复不说这个邮箱有没有账号。
export async function askEnter(address: string, from: string, key: string, origin: string) {
  if (!ready(origin)) fail(503, CANT)
  const a = checkAddress(address), { id, code } = await issueCode('enter', a, from, askerKeyOf(key))
  await mailed(id, a, signupMail(code, origin))
  return a
}
export async function enter(address: string, code: string, key: string): Promise<{ user: User; fresh: boolean }> {
  await redeemCode('enter', address, code, askerKeyOf(key))
  const known = await userByAddress(address)
  if (known) {
    if (known.suspended) fail(403, 'This account is suspended.')
    await spendCode('enter', address)
    return { user: known, fresh: false }
  }
  const user = await transaction(async () => {
    if (await providerKnowsAddress(address)) fail(409, CONNECT_EXISTING)
    const p = await core.signupWithoutPassword(await loginFor(address))
    await setAddress(p, address)
    await run("INSERT INTO signup_methods (user_id, method) VALUES (?, 'email')", p.id)
    await spendCode('enter', address)
    return p
  })
  await settle(user.id)
  return { user, fresh: true }
}
async function loginFor(address: string) {
  const base = address.split('@')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'user'
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base}-${i}`
    if (!core.RESERVED.has(name) && !ADMIN_NAMES.includes(name) && !await core.userByName(name)) return name
  }
}

const hashOf = (purpose: Purpose, address: string, code: string) => createHash('sha256').update(`${purpose}\n${address}\n${code}`).digest()
// Who asks for a code: a browser's key (web.ts gives each that shows the form one), or an account changing its address.
// Only its hash is kept. A key that is no key ('') asks for nothing, and answers only for a code from before keys.
export const askerKeyOf = (key: string) => /^[\w-]{43}$/.test(key) ? createHash('sha256').update(`asker\n${key}`).digest('hex') : ''
export const accountAsking = (u: User) => createHash('sha256').update(`asker\naccount ${u.id}`).digest('hex')
const linkHash = (token: string) => createHash('sha256').update(`signup-link\n${token}`).digest('hex')
// Asked again within the minute for the same use (a second tap, an impatient second try): the code that went out a
// moment ago is the one, and the page that waits for it is where the asker goes.
export const RECENT = 'Too many codes for this address. Try again in a minute.'
// A new code for this use and address, within the limits. They count every code asked for, whether or not a mail went
// out, so a limit says nothing about who has an account. Requests sent at once would each read the counts before any of
// them wrote (on PostgreSQL every query is a round trip, and the site runs several workers), so the counts are read
// again under the lock that the write takes; read first without it, so that what is refused (most of a flood) never
// waits for the lock or holds up the site's other writes.
export async function issueCode(purpose: Purpose, address: string, from: string, asker: string, u?: User, withLink = false) {
  if (!asker) fail(400, 'This browser sent no key with the form. Reload the page and send it again.')
  const now = Date.now(), carrier = purpose === 'phone-carrier-attempt'
  const addressWindow = carrier ? MINUTE : HOUR
  await run('DELETE FROM mail_codes WHERE created_at <= ?', now - HOUR)
  const within = async () => {
    const count = async (where: string, ...p: (string | number)[]) => ((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM mail_codes WHERE ${where}`, ...p))!).n
    // the minute is the browser's (a second tap is the same browser), the hour each use's: a stranger's asks for one use
    // leave the owner the others, and their own in that browser
    // Opening or retrying the carrier SDK sends no message, so allow a short burst before its separate sender limit.
    if (!carrier && await count('address = ? AND purpose = ? AND asker = ? AND created_at > ?', address, purpose, asker, now - MINUTE)) fail(429, RECENT)
    if ((await count('address = ? AND purpose = ? AND created_at > ?', address, purpose, now - addressWindow)) >= PER_ADDRESS)
      fail(429, carrier ? 'Too many carrier sign-in attempts. Try again in a minute.' : 'Too many codes for this address. Try again in an hour.')
    // Carrier checks start before the visitor types anything and must leave SMS delivery available as a fallback.
    const senderScope = carrier ? "purpose = 'phone-carrier-attempt'" : "purpose <> 'phone-carrier-attempt'"
    if ((await count(`"from" = ? AND created_at > ? AND ${senderScope}`, from, now - HOUR)) >= (isCampusMail(address) ? PER_CAMPUS : PER_SENDER)) fail(429, 'Too many codes asked for from here. Try again in an hour.')
  }
  await within()
  return await transaction(async () => {
    await within()
    const digits = digitsOf(purpose)
    const code = String(randomInt(10 ** digits)).padStart(digits, '0')
    const token = withLink ? randomBytes(32).toString('base64url') : ''
    const spent = purpose.startsWith('phone-') && !carrier ? PHONE_SMS_PENDING : 0
    const id = Number((await run('INSERT INTO mail_codes (purpose, address, user_id, hash, link, "from", asker, created_at, spent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', purpose, address, u?.id ?? null, hashOf(purpose, address, code).toString('hex'), token ? linkHash(token) : null, from, asker, now, spent)).lastInsertRowid)
    return { id, code, token }
  })
}
// The live code for this use and address that `code` is, of those its asker asked for. Every such code of the last
// quarter hour that is unspent and has tries left is live: a new one does not end those before it, so a stranger who
// asks for a code cannot void the one its owner holds, and a stranger's guesses touch only the codes they asked for. A
// guess takes a try from each of them in one statement before it is compared, so guesses sent at once cannot all read
// the same count; five wrong tries end a code. The right one gives its try back, so what it was for can be tried again
// (a name that was taken, a password too short) until `spend`.
export const WRONG = 'That code is wrong or has expired. Check it, or ask for a new one.'
export async function redeemCode(purpose: Purpose, address: string, code: string, asker: string) {
  const since = Date.now() - LASTS, theirs = '(asker IS NULL OR asker = ?)'
  const live = await all<Code>(`UPDATE mail_codes SET tries = tries + 1 WHERE purpose = ? AND address = ? AND spent = 0 AND created_at > ? AND tries < ${TRIES} AND ${theirs} RETURNING id, user_id, hash, tries`, purpose, address, since, asker)
  const typed = hashOf(purpose, address, code.replace(/\D/g, ''))
  const row = live.find(r => timingSafeEqual(typed, Buffer.from(r.hash, 'hex')))
  if (row) {
    await run(`UPDATE mail_codes SET tries = tries - 1 WHERE id IN (${live.map(() => '?').join(', ')})`, ...live.map(r => r.id))
    return row
  }
  if (!live.length && await one(`SELECT 1 FROM mail_codes WHERE purpose = ? AND address = ? AND spent = 0 AND created_at > ? AND ${theirs}`, purpose, address, since, asker)) fail(429, 'Too many wrong codes. Ask for a new one.')
  return fail(422, WRONG)
}
// Once one is used, the others for the same use and address end with it.
export const spendCode = async (purpose: Purpose, address: string) => await run('UPDATE mail_codes SET spent = 1 WHERE purpose = ? AND address = ?', purpose, address)
// The code a link is the other key to, while that code is live: a sign-up's, or a reset's. Looking spends nothing.
async function byLink(token: string, purpose: 'signup' | 'reset' = 'signup') {
  if (!/^[\w-]{43}$/.test(token)) return undefined
  return await one<{ id: number; address: string; user_id: number | null }>('SELECT id, address, user_id FROM mail_codes WHERE purpose = ? AND link = ? AND spent = 0 AND created_at > ?', purpose, linkHash(token), Date.now() - LASTS)
}
export const resetLinkedAddress = async (token: string) => (await byLink(token, 'reset'))?.address ?? ''

// ---- the mails, in the language of whoever asked ---------------------------------------------------------------------
const signupMail = (code: string, origin: string, link?: string): Mail => signupMessage(code, origin, LASTS / MINUTE, link)
// Where links in mails may point: the site's own address as it was told it, or this machine. Without PUBLIC_URL the
// origin is whatever Host a request said, and a link with a live token in it must not go there.
const linkable = (origin: string) => !!process.env.PUBLIC_URL || LOCAL.has(new URL(origin).hostname)
const confirmationLink = (origin: string, path: string, token: string, next: string) =>
  token ? `${origin}${path}?token=${token}${next ? `&next=${encodeURIComponent(next)}` : ''}` : undefined
// To an address that already has an account, when someone asks to use it for another: its owner learns which account,
// and nobody else learns anything.
const takenMail = (owner: User, origin: string): Mail => takenMessage(owner.name, origin)
export const CANT = 'This site cannot send e-mail yet, so it cannot confirm an address. Ask the people who run it.'
// The mail goes out, or the reason goes to the log and the person hears only that it did not.
async function post(to: string, [subject, text, extra]: Mail) {
  try { await send(to, subject, text, extra) } catch (e) {
    console.error(`mail to ${to}: ${(e as Error).message}`)
    fail(502, 'The mail could not be sent. Check the address, or try again in a minute.')
  }
}
// A word to an account's address about what just changed; it holds nothing up.
const tell = (to: string | undefined, mail: Mail) => { if (to) void post(to, mail).catch(() => {}) }
// A code that the asker waits for: if the mail fails they hear so, and may ask again at once.
async function mailed(id: number, to: string, mail: Mail) {
  try { await post(to, mail) } catch (e) {
    await run('DELETE FROM mail_codes WHERE id = ?', id)
    throw e
  }
}
export const LINK_GONE = 'That link has expired or was already used. Ask for a new code.'
// A name in ADMINS that no account holds yet would make whoever signs up with it an admin of the site: sign-up refuses it
// as it refuses a reserved word. An admin's account is made first, and its name put in ADMINS after.
const ADMIN_NAMES = (process.env.ADMINS ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean)

// ---- getting back in ---------------------------------------------------------------------------------------------
// The answer is the same, and as quick, whether or not an account has the address: the mail is not waited for.
// The mail to an account's address carries a link as well as the code (where the site knows its own address, as a
// sign-up's): the code works in the browser that asked, the link in any once the address is typed.
export async function askReset(address: string, from: string, key: string, origin: string, next = '') {
  if (!ready(origin)) fail(503, CANT)
  const a = checkAddress(address), u = await userByAddress(a)
  const { code, token } = await issueCode('reset', a, from, askerKeyOf(key), u, !!u && linkable(origin))
  if (u) tell(a, resetMail(u.name, code, origin, LASTS / MINUTE, confirmationLink(origin, '/login/reset/confirm', token, next)))
  return a
}
const changed = async (u: User, origin: string) => {
  await run('UPDATE mail_codes SET spent = 1 WHERE user_id = ?', u.id)
  tell((await addressOf(u)), passwordChangedMail(u.name, origin))
}
// The new password ends every session of the account (the kernel's setPassword); the caller starts this browser's.
export async function reset(address: string, code: string, password: string, origin: string, key: string) {
  const row = await redeemCode('reset', address, code, askerKeyOf(key))
  const u = (row.user_id == null ? undefined : await core.userById(row.user_id)) ?? fail(422, WRONG)
  if ((await addressOf(u)) !== address) fail(422, WRONG)
  await core.setPassword(u, password)
  await changed(u, origin)
  return u
}

// With the link instead of the code: the account its mail went to, whichever browser opens it (web.ts asks that browser
// for the address first, unless it is the one that asked).
export async function resetByLink(token: string, password: string, origin: string) {
  const row = (await byLink(token, 'reset')) ?? fail(422, LINK_GONE)
  const u = (row.user_id == null ? undefined : await core.userById(row.user_id)) ?? fail(422, LINK_GONE)
  if ((await addressOf(u)) !== row.address) fail(422, LINK_GONE)
  await core.setPassword(u, password)
  await changed(u, origin)
  return u
}

// ---- from Settings: a new password, a new address, both behind the current password -----------------------------------
// A wrong one counts as a wrong sign-in does (ten from one address hold it a quarter of an hour).
export async function confirmPassword(u: User, password: string, from: string) {
  try { await core.login(u.name, password, from) } catch (e) {
    throw e instanceof HttpError && e.status === 401 ? new HttpError(422, 'That is not your current password.') : e
  }
}
export async function changePassword(u: User, current: string, next: string, from: string, origin: string) {
  await confirmPassword(u, current, from)
  await core.setPassword(u, next)
  await changed(u, origin)
}
export async function askChange(u: User, address: string, password: string, from: string, origin: string) {
  if (!ready(origin)) fail(503, CANT)
  await confirmPassword(u, password, from)
  await askVerifiedAddress(u, address, from, origin)
}
// The caller has already confirmed a current sign-in method.
export async function askVerifiedAddress(u: User, address: string, from: string, origin: string) {
  if (!ready(origin)) fail(503, CANT)
  const a = checkAddress(address), owner = await userByAddress(a)
  if (owner?.id === u.id) fail(422, 'That is your address already.')
  const { id, code } = await issueCode('change', a, from, accountAsking(u), u)
  await mailed(id, a, owner ? takenMail(owner, origin) : changeMail(u.name, code, origin, LASTS / MINUTE))
}
// The address a code went to and still waits for, if any.
export const pendingAddress = async (u: User) =>
  await (await one<{ address: string }>("SELECT address FROM mail_codes WHERE purpose = 'change' AND user_id = ? AND spent = 0 AND created_at > ? ORDER BY id DESC LIMIT 1", u.id, Date.now() - LASTS))?.address
export async function change(u: User, code: string, origin: string) {
  const address = (await pendingAddress(u)) ?? fail(422, WRONG)
  const row = await redeemCode('change', address, code, accountAsking(u))
  if (row.user_id !== u.id) fail(422, WRONG)
  const old = await addressOf(u)
  await setAddress(u, address)
  await spendCode('change', address)
  await settle(u.id)
  tell(old, addressChangedMail(u.name, address, origin))
}
