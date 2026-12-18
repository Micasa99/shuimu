import { execFile } from 'node:child_process'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const mode = process.env.SHUIMU_AUTH_MODE ?? 'local'
if (!['local', 'campus'].includes(mode)) throw new Error('SHUIMU_AUTH_MODE 只支持 local 或 campus。')
const campus = mode === 'campus'
const gatewayKey = process.env.SHUIMU_GATEWAY_SECRET || ''
const origin = campus ? process.env.SHUIMU_PUBLIC_ORIGIN?.replace(/\/$/, '') : null
if (campus && (!origin?.startsWith('https://') || new URL(origin).origin !== origin || Buffer.byteLength(gatewayKey) < 32)) {
  throw new Error('校园模式需要 SHUIMU_PUBLIC_ORIGIN（HTTPS）和至少 32 字节的 SHUIMU_GATEWAY_SECRET。')
}

export function matchesOrigin(req) {
  const { host, origin: source } = req.headers
  const { remoteAddress, localPort } = req.socket
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) return false
  if (campus) {
    if (host !== new URL(origin).host) return false
  } else {
    const suffix = localPort === 80 ? '' : ':' + localPort
    if (host !== '127.0.0.1' + suffix && host !== 'localhost' + suffix) return false
    if (Object.keys(req.headers).some(k => k === 'forwarded' || k.startsWith('x-forwarded-'))) return false
  }
  return (req.method === 'GET' || req.method === 'HEAD') && source === undefined ||
    source === (campus ? origin : 'http://' + host)
}

function identity(provider, sub, profile) {
  const id = createHash('sha256').update(provider + '\0' + sub).digest('hex').slice(0, 32)
  const user = { provider, id }
  for (const key of ['name', 'department', 'email', 'lab', 'domain']) {
    user[key] = typeof profile[key] === 'string' ? profile[key].trim().slice(0, 254) : ''
  }
  return user
}

async function cli(...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(SHUIMU_|SB_)/.test(key)))
  const { stdout } = await run('lark-cli', [...args, '--profile', process.env.SHUIMU_LOGIN_PROFILE || 'work'], {
    timeout: 12000, maxBuffer: 256 * 1024,
    env: { ...env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' },
  })
  return JSON.parse(stdout)
}

async function localLogin() {
  const verify = () => cli('auth', 'status', '--json', '--verify')
  const status = await verify().catch(() => verify())
  const u = status.identities?.user
  if (status.identity !== 'user' || status.verified !== true || u?.verified !== true ||
      u.status !== 'ready' || u.tokenStatus !== 'valid' || !u.openId) return null
  // Optional display fields must come from the same profile that just passed verification.
  const contacts = await cli('contact', '+search-user', '--user-ids', 'me', '--as', 'user', '--format', 'json').catch(() => null)
  const me = contacts?.ok && contacts.identity === 'user'
    ? contacts.data?.users?.find(p => p.open_id === u.openId) : null
  const user = identity('feishu', u.openId, {
    name: me?.localized_name && me.localized_name !== u.openId ? me.localized_name : u.userName,
    email: me?.enterprise_email || me?.email, department: me?.department,
  })
  const file = join(process.env.HOME || homedir(), '.config/shuimu-submission/profile.json')
  const defaults = await readFile(file, 'utf8').then(JSON.parse).catch(() => null)
  if (defaults?.id === user.id) {
    const extra = identity('feishu', u.openId, defaults)
    for (const k of ['department', 'lab', 'domain', 'email']) user[k] ||= extra[k]
  }
  return user
}

// The SSO proxy authenticates the visitor. A short-lived signed assertion binds
// each API request to that visitor, this origin, this method, and this path.
const nonces = new Map()
const assertions = new WeakMap()
function gatewayUser(req) {
  if (assertions.has(req)) return assertions.get(req)
  const data = req.headers['x-shuimu-identity']
  const signature = req.headers['x-shuimu-signature']
  if (!data || !/^[A-Za-z0-9_-]{1,4096}$/.test(data) || !/^[\da-f]{64}$/.test(signature)) return null
  const mac = createHmac('sha256', gatewayKey).update(['shuimu-v1', origin, req.method, req.url, data].join('\n')).digest()
  if (!timingSafeEqual(mac, Buffer.from(signature, 'hex'))) return null
  let claims
  try { claims = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) } catch { return null }
  const now = Math.floor(Date.now() / 1000)
  if (typeof claims?.sub !== 'string' || !claims.sub.trim() || !Number.isSafeInteger(claims.iat) ||
      Math.abs(now - claims.iat) > 30 || typeof claims.nonce !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(claims.nonce)) return null
  for (const [nonce, expiry] of nonces) if (expiry < now) nonces.delete(nonce)
  if (nonces.has(claims.nonce)) return null
  nonces.set(claims.nonce, claims.iat + 30)
  const user = identity('campus', claims.sub, claims)
  assertions.set(req, user)
  return user
}

const sessions = new Map()
const ttl = 60 * 60
function cookieName(req) {
  return campus ? '__Host-shuimu' : 'shuimu_' + req.socket.localPort
}
function sessionId(req) {
  const prefix = cookieName(req) + '='
  return req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(prefix))?.slice(prefix.length)
}
export function currentUser(req) {
  const id = sessionId(req)
  const entry = sessions.get(id)
  if (!entry) return null
  if (entry.until <= Date.now()) {
    sessions.delete(id)
    return null
  }
  if (campus && gatewayUser(req)?.id !== entry.user.id) return null
  return entry.user
}

export async function handleAuth(req, res, path) {
  if (!['/api/session', '/api/login', '/api/logout'].includes(path)) return false
  const respond = (status, user, message) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ ok: status === 200, mode, user, message }))
    return true
  }
  const method = path === '/api/session' ? 'GET' : 'POST'
  if (req.method !== method) {
    res.setHeader('Allow', method)
    return respond(405, null, '不支持此请求方式。')
  }
  if (path === '/api/session') return respond(200, currentUser(req))
  let user = null
  if (path === '/api/login') {
    user = campus ? gatewayUser(req) : await localLogin().catch(() => null)
    if (!user) return respond(401, null, campus ? '未能确认校园身份，请从校方认证入口重新登录。' : '无法验证本机飞书账号，请检查工作账号的登录状态。')
  }
  const now = Date.now()
  sessions.delete(sessionId(req))
  for (const [key, entry] of sessions) if (entry.until <= now) sessions.delete(key)
  const key = user ? randomBytes(32).toString('base64url') : ''
  if (user) sessions.set(key, { user, until: now + ttl * 1000 })
  res.setHeader('Set-Cookie', cookieName(req) + '=' + key + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (user ? ttl : 0) + (campus ? '; Secure' : ''))
  return respond(200, user)
}
