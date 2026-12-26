// The mail the site sends (src/account.ts): a code that confirms an address, and a word when an account's password or
// address changes. Plain text with an optional HTML version and inline images. Plain SMTP submission, so any provider works:
//   SMTP_URL=smtps://user:password@host:465   TLS from the first byte; a character of the user or password that a URL
//                                             would read as its own (@ : / ? #) is written %40 %3A %2F %3F %23
//   MAIL_FROM='Shuimu <no-reply@mail.example.org>'   by default the SMTP user, which most providers require it to be
// smtp:// (no TLS) goes only to this machine: a catcher such as Mailpit, and the tests.
import { randomBytes } from 'node:crypto'
import { connect as plain, type Socket } from 'node:net'
import { connect as secure } from 'node:tls'

export const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
// 演示站（DEMO=1，只在本机监听）没有发出去的信，按收件人记最后一封：登录页把里面的验证码直接写出来
export const unsent = new Map<string, string>()
const TIMEOUT = 20_000

// Read as it is used, so a site's tests can point it at a server of their own; server.ts reads it once as it starts,
// so a value that cannot work stops the start with its reason.
export function smtp() {
  const raw = process.env.SMTP_URL
  if (!raw) return null
  const u = URL.parse(raw)
  if (!u?.hostname || (u.protocol !== 'smtps:' && u.protocol !== 'smtp:')) throw new Error('SMTP_URL: write it as smtps://user:password@host:465')
  if (u.protocol === 'smtp:' && !LOCAL.has(u.hostname)) throw new Error('SMTP_URL: smtp:// has no TLS and goes only to this machine; elsewhere use smtps://host:465')
  const user = decodeURIComponent(u.username), from = process.env.MAIL_FROM?.trim() || user
  const address = /<([^<>\s]+)>$/.exec(from)?.[1] ?? from
  if (!/^[^@\s<>]+@[^@\s<>]+$/.test(address)) throw new Error('MAIL_FROM: an address, or Name <address>; without it the SMTP user must be an address')
  return {
    tls: u.protocol === 'smtps:', host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (u.protocol === 'smtps:' ? 465 : 25),
    user, pass: decodeURIComponent(u.password), address, name: from === address ? '' : from.slice(0, from.lastIndexOf('<')).trim().replace(/^"|"$/g, ''),
  }
}
// Whether a code asked for at this address of the site reaches anyone. With SMTP_URL it is sent. Without it, a private
// site and one reached on this machine write the mail to the server's log, for whoever runs it to read (development,
// the demo, a closed team); a public site says it cannot send, so nobody waits for a mail that never comes and no
// account is made that nothing verified.
export const ready = (origin: string) => !!process.env.SMTP_URL || process.env.PRIVATE === '1' || LOCAL.has(new URL(origin).hostname)

const b64 = (s: string) => Buffer.from(s).toString('base64')
export type Extra = { html: string; inline?: { cid: string; type: string; filename: string; data: Buffer }[] }
const encoded = (data: string | Buffer) => (Buffer.from(data).toString('base64').match(/.{1,76}/g) ?? []).join('\r\n')
// The underscore cannot occur in base64, so even an attachment cannot contain a boundary.
const boundary = () => `shuimu_${randomBytes(18).toString('hex')}`
function multipart(text: string, extra: Extra) {
  const alt = boundary()
  const part = (type: string, data: string) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${encoded(data)}\r\n`
  const alternative = `Content-Type: multipart/alternative; boundary="${alt}"\r\n\r\n--${alt}\r\n${part('text/plain', text)}--${alt}\r\n${part('text/html', extra.html)}--${alt}--`
  if (!extra.inline?.length) return alternative
  const related = boundary()
  return [
    `Content-Type: multipart/related; boundary="${related}"; type="multipart/alternative"`, '',
    `--${related}`, alternative,
    ...extra.inline.flatMap(a => [
      `--${related}`, `Content-Type: ${a.type}`, `Content-ID: <${a.cid}>`,
      `Content-Disposition: inline; filename="${a.filename}"`, 'Content-Transfer-Encoding: base64', '', encoded(a.data),
    ]),
    `--${related}--`,
  ].join('\r\n')
}
// A header's text: as it is when ASCII, else RFC 2047 words of at most 11 characters (44 bytes), each within 75.
const word = (s: string) => {
  const line = s.replace(/[\r\n]+/g, ' ')
  return /^[\x20-\x7e]*$/.test(line) ? line : (line.match(/[^]{1,11}/gu) ?? []).map(w => `=?UTF-8?B?${b64(w)}?=`).join('\r\n ')
}

// What the server says next, whole: a reply's last line has a space after its code ("250-…" lines come before it).
function replies(sock: Socket) {
  let buf = '', failed: Error | undefined, wake = () => {}
  sock.setEncoding('utf8')
  sock.on('data', (d: string) => { buf += d; wake() })
  sock.on('error', e => { failed ??= e; wake() })
  sock.on('close', () => { failed ??= new Error('the mail server hung up'); wake() })
  sock.setTimeout(TIMEOUT, () => sock.destroy(new Error('the mail server took too long')))
  return async () => {
    for (;;) {
      const m = /^(?:\d{3}-.*\r?\n)*\d{3}(?: .*)?\r?\n/.exec(buf)
      if (m) { buf = buf.slice(m[0].length); return m[0] }
      if (failed) throw failed
      await new Promise<void>(r => { wake = r })
    }
  }
}

// One message, optionally with HTML and inline images, to one address. It resolves once the server has taken the message; a refusal or a server
// that cannot be reached throws with what it said, for the caller to log (never the password: AUTH's lines are not
// quoted). Without SMTP_URL the message goes to the log (see ready).
// replyTo: where an answer goes instead of the sender (a request to the team, answered to who made it)
export async function send(to: string, subject: string, text: string, extra?: Extra, replyTo?: string) {
  const cfg = smtp()
  if (!cfg) { if (process.env.DEMO === '1') unsent.set(to, text); return void console.log(`mail to ${to} · ${subject}\n${text}`) }
  const message = [
    `From: ${cfg.name ? `${word(cfg.name)} <${cfg.address}>` : cfg.address}`, `To: ${to}`, ...(replyTo && !/[\r\n]/.test(replyTo) ? [`Reply-To: ${replyTo}`] : []), `Subject: ${word(subject.replace(/[\r\n]+/g, ' '))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${randomBytes(12).toString('hex')}@${cfg.address.split('@')[1]}>`,
    'Auto-Submitted: auto-generated', 'MIME-Version: 1.0',
    ...(extra ? [multipart(text, extra)] : ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', ...(b64(text).match(/.{1,76}/g) ?? [])]),
  ].join('\r\n')
  const sock: Socket = cfg.tls ? secure({ host: cfg.host, port: cfg.port }) : plain({ host: cfg.host, port: cfg.port })
  const next = replies(sock)
  const step = async (line: string | null, want: string, what = line) => {
    if (line != null) sock.write(`${line}\r\n`)
    const reply = await next()
    if (!reply.startsWith(want)) throw new Error(`after ${what ?? 'connecting'} the mail server said: ${reply.trim()}`)
    return reply
  }
  try {
    await step(null, '220')
    const hello = await step(`EHLO ${cfg.address.split('@')[1]}`, '250')
    if (cfg.user) {
      if (/^250[ -]AUTH\b.*\bPLAIN\b/im.test(hello)) await step(`AUTH PLAIN ${b64(`\0${cfg.user}\0${cfg.pass}`)}`, '235', 'AUTH PLAIN')
      else {
        await step('AUTH LOGIN', '334')
        await step(b64(cfg.user), '334', 'the user name')
        await step(b64(cfg.pass), '235', 'the password')
      }
    }
    await step(`MAIL FROM:<${cfg.address}>`, '250')
    await step(`RCPT TO:<${to}>`, '25')
    await step('DATA', '354')
    await step(`${message}\r\n.`, '250', 'the message')
    sock.end('QUIT\r\n')
  } catch (e) {
    sock.destroy()
    throw e
  }
}
