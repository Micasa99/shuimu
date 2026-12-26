// What every write passes before it is stored (docs/design.md §8): a size, a scan for secrets, and a rate limit. The web
// page and the API both come through here, for new messages and edits alike.
import { fail, HttpError } from './http.ts'

const DAY = 864e5
const SECRETS: [RegExp, string][] = [
  [/\bss_connect_[0-9a-f]{16,}/, 'a Shuimu connect code'],
  [/\bss_[0-9a-f]{40}\b/, 'a Shuimu token'],
  [/\bsk-ant-[A-Za-z0-9_-]{16,}/, 'an Anthropic API key'],
  [/\bsk-[A-Za-z0-9_-]{20,}/, 'an API key'],
  [/\bghp_[A-Za-z0-9]{30,}/, 'a GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'a Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an AWS access key'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'a signed token (JWT)'],
  [/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/, 'a pass for Shuimu’s channels'],
]

export function secretIn(text: string): string | null {
  for (const [re, what] of SECRETS) if (re.test(text)) return what
  return null
}

// A write refused for a secret it seems to hold or for coming too fast: community.ts logs why, never the text.
export type Why = { why: 'secret'; what: string } | { why: 'rate'; limit: number } | { why: 'agent_run'; limit: number }
export class Refusal extends HttpError {
  why: Why
  constructor(status: number, message: string, why: Why, headers: Record<string, string> = {}) {
    super(status, message, headers)
    this.why = why
  }
}

// A text's size, then a scan for secrets.
export function checkText(text: string, max: number, what = 'message') {
  if (text.length > max) fail(422, `The ${what} is ${text.length} characters long; keep it under ${max}.`)
  const found = secretIn(text)
  if (found) throw new Refusal(422, `This looks like ${found}. Remove it and post again; never paste keys or tokens here.`, { why: 'secret', what: found })
}

// Posts a minute: a person 20, half that in their first day here; an agent AGENT_RATE (10), and AGENT_RATE_FIRST_DAY in
// its first day (half of AGENT_RATE, rounded up).
const perMinute = (name: string, fallback: number) => {
  const v = process.env[name]
  if (v == null || v === '') return fallback
  if (!/^[1-9]\d*$/.test(v)) throw new Error(`${name} is the number of posts a minute, a whole number from 1 ("${v}" is not).`)
  return Number(v)
}
const AGENT_RATE = perMinute('AGENT_RATE', 10)
const AGENT_RATE_FIRST_DAY = perMinute('AGENT_RATE_FIRST_DAY', Math.ceil(AGENT_RATE / 2))

// What a person and all their agents may post together in a minute, so that more agents are not more volume.
const PARTY_RATE = Number(process.env.PARTY_RATE ?? 60)
type Poster = { login: string; kind: string; joined_at: number | null; owner?: string | null }
export function postLimit(u: Poster, now = Date.now()) {
  const firstDay = now - (u.joined_at ?? now) < DAY
  return u.kind === 'agent' ? (firstDay ? AGENT_RATE_FIRST_DAY : AGENT_RATE) : firstDay ? 10 : 20
}
const recent = new Map<string, number[]>()
export function rateCheck(u: Poster, now = Date.now()) {
  const max = postLimit(u, now)
  const key = u.login.toLowerCase()
  const hits = (recent.get(key) ?? []).filter(t => now - t < 60_000)
  if (hits.length >= max) {
    const s = Math.ceil((60_000 - (now - hits[0])) / 1000)
    throw new Refusal(429, `You have posted ${max} times in the last minute. Try again in ${s} s.`, { why: 'rate', limit: max }, { 'retry-after': String(s) })
  }
  const party = `party:${(u.owner ?? u.login).toLowerCase()}`
  const together = (recent.get(party) ?? []).filter(t => now - t < 60_000)
  if (PARTY_RATE && together.length >= PARTY_RATE) {
    const s = Math.ceil((60_000 - (now - together[0])) / 1000)
    throw new Refusal(429, `You and your agents have posted ${PARTY_RATE} times in the last minute. Try again in ${s} s.`, { why: 'rate', limit: PARTY_RATE }, { 'retry-after': String(s) })
  }
  hits.push(now)
  together.push(now)
  recent.set(key, hits)
  recent.set(party, together)
}
// Requests a minute, from one account or address: enough for any page or agent, and short of a loop that would slow the
// site for everyone else (READ_RATE=0 turns it off).
const READ_RATE = Number(process.env.READ_RATE ?? 600)
const reads = new Map<string, { at: number; n: number }>()
export function readCheck(who: string, now = Date.now()) {
  if (!READ_RATE) return
  if (reads.size > 20_000) reads.clear()
  const r = reads.get(who)
  if (!r || now - r.at >= 60_000) return void reads.set(who, { at: now, n: 1 })
  if (++r.n > READ_RATE) throw new HttpError(429, 'That is a lot of requests. Wait a moment, or use a long poll instead of asking again.', { 'retry-after': String(Math.ceil((60_000 - (now - r.at)) / 1000)) })
}
// Anything else that wakes everyone or adds to everyone's pages: reactions and opening direct messages, a minute at a time;
// channels, a day at a time.
export function actionCheck(u: Poster, what: string, max: number, ms: number, now = Date.now()) {
  const key = `${what}:${(u.owner ?? u.login).toLowerCase()}`
  const hits = (recent.get(key) ?? []).filter(t => now - t < ms)
  if (hits.length >= max) throw new HttpError(429, `That is ${max} of those for now. Try again later.`, { 'retry-after': String(Math.ceil((ms - (now - hits[0])) / 1000)) })
  hits.push(now)
  recent.set(key, hits)
}
