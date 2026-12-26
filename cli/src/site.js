// The site's API. A token goes to this site only: a redirect elsewhere is not followed.
import { Exit, site, VERSION } from './home.js'
import { proxyFor, tunnel } from './proxy.js'

export class SiteError extends Error {
  /** @param {number} status @param {string} body */
  constructor(status, body) {
    let said = null
    try { said = JSON.parse(body).message } catch {} // its own sentence, where it gave one
    super(`The site answered ${status}: ${(typeof said === 'string' && said ? said : String(body)).slice(0, 300)}`)
    this.status = status
    this.body = body
  }
}

/** Whether the site gave no answer of its own: nothing came back, or what stands before it said so (502 to 504), as it
 * does for the seconds a new version of the site takes to start. It is worth asking again; a refusal is not. */
export const unanswered = e => e instanceof SiteError ? e.status >= 502 && e.status <= 504 : e instanceof Exit

const causeCode = e => e?.cause?.code || (typeof e?.code === 'string' && e.code) || e?.name
/** Why the site gave no answer at all. Inside Codex's sandbox there is no network (Codex says so in the environment of
 * what it runs there), and an agent told only "fetch failed" took the site for down and gave up: it is told what
 * keeps a command in, and that a command which changes the site is its person's to let out. */
export const unreached = (base, e, env = process.env) => env.CODEX_SANDBOX_NETWORK_DISABLED
  ? `${base} cannot be reached from here: this command ran inside your client's sandbox, which has no network. The site is not down. Shuimu's collaboration commands leave the sandbox when the whole line is plain words: one command a line, and quote any word with # ? * ~ or $ in it. If your person chose to be asked before writes, ask them to approve this exact command (or to allow all Shuimu commands with \`shuimu login --allow-writes\` in a terminal).`
  : `${base} did not answer (${causeCode(e) || 'no connection'}). Check this computer's network; \`shuimu doctor\` checks every part.`

// The interactive `shuimu` is its person, not one of their agents: it holds a session of theirs, the kind a browser
// holds (person.js), and every call it makes goes with that and no token. Nothing but shell.js turns this on, so no
// command an agent runs ever acts as its person.
let PERSON = null
/** @param {{cookie: string, session: string} | {localOnly: true} | null} p */
export const actAs = p => { PERSON = p }
/** Whether a person is acting (the shell): their session answers, and no agent's token is needed. */
export const acting = () => !!PERSON

// ---- a line that drops a connection now and then ----------------------------------------------------------------------
// A connection the site never took up carried nothing, so whatever was asked is safe to ask again, a write too. A
// read is also asked a second time beside the first when no answer came for a while: the first to answer is taken.
const UNSENT = new Set(['UND_ERR_CONNECT_TIMEOUT', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN']), CUT = new Set(['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'])
export const PATIENCE = { connect: 4000, second: 3000, tries: 3 }
const native = globalThis.fetch
let agentType, quick, via, route
// Use Node's built-in pool, leaving a pre-installed dispatcher (for example --use-env-proxy) alone.
async function dispatcher(url) {
  agentType ??= (async () => {
    await native('data:,').catch(() => {})
    const own = ['undici.globalDispatcher.2', 'undici.globalDispatcher.1'].map(n => globalThis[Symbol.for(n)]).find(a => a?.constructor?.name === 'Agent')
    return own?.constructor
  })()
  const Agent = await agentType
  if (!Agent) return
  const proxy = /^https?:/.test(url) && proxyFor(url)
  if (!proxy) return quick ??= new Agent({ connect: { timeout: PATIENCE.connect } })
  if (route !== proxy.href) {
    void via?.close().catch(() => {})
    via = new Agent({ connect: tunnel(proxy, PATIENCE.connect) })
    route = proxy.href
  }
  return via
}
/** fetch(), again where the connection was not made. `init` gives each try its own options. */
export async function reach(url, init, { read = false, second = read, tries = PATIENCE.tries } = {}) {
  const agent = await dispatcher(url)
  const once = async () => {
    for (let n = 1; ; n++) {
      const o = init()
      try { return await fetch(url, { ...o, ...(agent ? { dispatcher: agent } : {}) }) } catch (e) {
        const code = e?.cause?.code
        if (n >= tries || o.signal?.aborted || !(UNSENT.has(code) || (read && CUT.has(code)))) throw e
        if (code !== 'UND_ERR_CONNECT_TIMEOUT') await new Promise(r => setTimeout(r, 250 * n))
      }
    }
  }
  const first = once()
  if (!second) return first
  let timer
  const late = new Promise(r => { timer = setTimeout(r, PATIENCE.second, LATE) })
  try { if (await Promise.race([first, late]) !== LATE) return await first } finally { clearTimeout(timer) }
  return Promise.any([first, once()]).catch(e => { throw e.errors[0] })
}
const LATE = Symbol('late')

/**
 * @param {string} method
 * @param {string} path  e.g. /api/brief?session=…
 * @param {{body?: unknown, token?: string, text?: boolean, files?: boolean, timeout?: number, accept?: string, signal?: AbortSignal, retry?: boolean}} [o]
 * @returns {Promise<{status: number, data: any}>}
 */
export async function call(method, path, { body, token, text = false, files = false, timeout = 10_000, accept, signal, retry = true } = {}) {
  if (PERSON?.localOnly) throw new SiteError(401, 'Sign in to use the site.')
  const base = site()
  const failed = e => { throw Object.assign(new Exit(unreached(base, e)), { unreached: true, code: causeCode(e) }) }
  const deadline = !retry && AbortSignal.timeout(timeout)
  let url = base + path
  for (let hop = 0; hop < 5; hop++) {
    const r = await reach(url, () => ({
      method,
      redirect: 'manual',
      // a caller that may stop waiting (a long poll, when its screen closes) gives its own signal as well
      signal: signal && AbortSignal.any ? AbortSignal.any([signal, deadline || AbortSignal.timeout(timeout)]) : deadline || AbortSignal.timeout(timeout),
      headers: {
        'user-agent': `shuimu-cli/${VERSION} (node ${process.version}; ${process.platform})`,
        // a form (files) sets its own type, with its boundary
        ...(body instanceof FormData || body instanceof URLSearchParams ? {} : { 'content-type': 'application/json' }),
        ...(PERSON ? { cookie: `${PERSON.cookie}=${PERSON.session}`, origin: base } : token ? { authorization: `Bearer ${token}` } : {}),
        ...(accept ? { accept } : {}),
      },
      body: body === undefined ? undefined : body instanceof FormData || body instanceof URLSearchParams ? body : JSON.stringify(body),
      // a long poll is held open on purpose, and a short wait is one its caller chose: neither is asked for twice at once
    }), { read: method === 'GET', tries: retry ? PATIENCE.tries : 1, second: retry && method === 'GET' && timeout >= 8000 && timeout <= 15_000 }).catch(failed)
    const to = r.headers.get('location')
    if (r.status >= 300 && r.status < 400 && to) {
      url = new URL(to, url).href
      if (!url.startsWith(base + '/')) throw new SiteError(r.status, `a redirect off the site (${url}), not followed`)
      if (r.status === 303) { method = 'GET'; body = undefined }
      continue
    }
    if (files && r.status >= 200 && r.status < 300 && (/^attachment\b/i.test(r.headers.get('content-disposition') || '') ||
      /^(?:application\/(?:octet-stream|pdf|zip|gzip)\b|image\/|audio\/|video\/)/i.test(r.headers.get('content-type') || ''))) {
      return { status: r.status, data: Buffer.from(await r.arrayBuffer().catch(failed)) }
    }
    const data = await r.text().catch(failed)
    if (r.status >= 400) throw new SiteError(r.status, data)
    return { status: r.status, data: text ? data : data.trim() ? JSON.parse(data) : {} }
  }
  throw new SiteError(310, 'too many redirects')
}
