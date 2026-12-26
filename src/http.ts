// Request context, routing and response helpers come from swarmforge.
import type { IncomingMessage } from 'node:http'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { BlockList, isIP, isIPv4 } from 'node:net'
import { pipeline } from 'node:stream'
import { createGzip, gzipSync } from 'node:zlib'
import { fail } from '#forge/core.ts'
import { send, type Ctx } from '#forge/http.ts'
export * from '#forge/http.ts'

// What a file goes out as, by its extension: one table for every place the site serves files, each with its own list
// of the extensions it lets through (a runner's script, ts, as text).
export const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', ts: 'text/plain; charset=utf-8',
  json: 'application/json', wasm: 'application/wasm', pdf: 'application/pdf', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', vtt: 'text/vtt; charset=utf-8',
}
// Bytes as they are, whole or the range asked for (a video or a sound is read in ranges: Safari plays nothing else, and
// every browser seeks that way), each answer with its length: Safari plays no media sent in chunks of unknown length.
export function sendBytes(c: Ctx, data: Buffer, type: string, headers: Record<string, string>) {
  const h = { ...headers, 'accept-ranges': 'bytes' }
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range ?? '')
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, data.length - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1
    if (start > end) return send(c, 416, '', type, { ...h, 'content-range': `bytes */${data.length}` })
    return send(c, 206, data.subarray(start, end + 1), type, { ...h, 'content-range': `bytes ${start}-${end}/${data.length}`, 'content-length': String(end + 1 - start) })
  }
  send(c, 200, data, type, { ...h, 'content-length': String(data.length) })
}
// A file of the site's own as it is on disk, read again when it changes; text is kept gzipped too (pictures and fonts
// come packed already), and anything else is sent as sendBytes sends it. `edit` rewrites it as it is read; `more` are
// headers of the caller's own, over these (a repository's file: its policy and its cache, src/web.ts raw).
// What is kept in memory is bounded: a file over SMALL is streamed from disk instead (a post's film, a sound, the site's
// own css), and the kept files share one budget, the least recently served going first. Every worker process keeps its
// own copy, so the budget is what one process may hold.
const SMALL = 256 * 1024
const BUDGET = 8 * 1024 * 1024
type Kept = { mtime: number; raw: Buffer; gz?: Buffer }
const files = new Map<string, Kept>()
let held = 0
const weigh = (f: Kept) => f.raw.length + (f.gz?.length ?? 0)
function forget(path: string) {
  const f = files.get(path)
  if (!f) return
  held -= weigh(f)
  files.delete(path)
}
function keep(path: string, f: Kept) {
  forget(path)
  files.set(path, f)
  held += weigh(f)
  for (const k of [...files.keys()]) { // insertion order: the oldest served goes first
    if (held <= BUDGET) break
    if (k !== path) forget(k)
  }
}
// The bytes a Range header asks for, if it asks for any.
function rangeOf(c: Ctx, size: number): { start: number; end: number } | { bad: true } | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.headers.range ?? '')
  if (!m || (!m[1] && !m[2])) return null
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  return start > end ? { bad: true } : { start, end }
}
export function serveFile(c: Ctx, path: string, type: string, maxAge: number, edit?: (raw: Buffer) => Buffer, more: Record<string, string> = {}) {
  const stat = statSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile()) return fail(404, 'Not found.')
  const headers = { ...(maxAge ? { 'cache-control': `public, max-age=${maxAge}`, vary: 'accept-encoding' }
    : { 'cache-control': 'private', vary: 'accept-encoding, cookie, accept-language' }), ...more }
  let f = files.get(path)
  if (f?.mtime === stat.mtimeMs) { files.delete(path); files.set(path, f) } // served again: last to go
  else f = undefined
  const text = /^text\/|svg/.test(type)
  // A big file: read as it goes out, in the range asked for, never kept. A video or a sound is played this way (Safari
  // plays nothing else), and the site's own css is read once a request rather than held in every process.
  if (!f && !edit && stat.size > SMALL) {
    const range = rangeOf(c, stat.size)
    if (range && 'bad' in range) return send(c, 416, '', type, { ...headers, 'accept-ranges': 'bytes', 'content-range': `bytes */${stat.size}` })
    const gz = text && !range && /\bgzip\b/.test(String(c.req.headers['accept-encoding'] ?? ''))
    const start = range ? range.start : 0, end = range ? range.end : stat.size - 1
    const h: Record<string, string> = { ...headers, 'accept-ranges': 'bytes' }
    if (range) Object.assign(h, { 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': String(end - start + 1) })
    else if (!gz) h['content-length'] = String(stat.size)
    if (gz) h['content-encoding'] = 'gzip'
    c.res.writeHead(range ? 206 : 200, { 'content-type': type, 'x-content-type-options': 'nosniff', ...h })
    if (c.req.method === 'HEAD') return void c.res.end()
    // A read that fails (the file went away, or is not readable) is this answer's failure, not the process's: pipeline
    // closes every stream on the way and, on a client that left, takes the read down with it.
    const streams = gz ? [createReadStream(path, { start, end }), createGzip(), c.res] : [createReadStream(path, { start, end }), c.res]
    return void pipeline(streams, err => { if (err) c.res.destroy() })
  }
  if (!f) {
    const raw = edit ? edit(readFileSync(path)) : readFileSync(path)
    const entry: Kept = { mtime: stat.mtimeMs, raw, gz: text ? gzipSync(raw) : undefined }
    if (weigh(entry) <= BUDGET) keep(path, entry) // a file that would fill the budget alone is sent and forgotten
    f = entry
  }
  const gz = /\bgzip\b/.test(String(c.req.headers['accept-encoding'] ?? '')) ? f.gz : undefined
  if (gz) send(c, 200, gz, type, { ...headers, 'content-encoding': 'gzip', 'content-length': String(gz.length) })
  else sendBytes(c, f.raw, type, headers)
}

// Who is asking, as an address: the socket's peer, or, when the peer is a proxy of ours, the address the proxies say
// they serve. A proxy on this machine (Caddy, nginx, the test stack's Cloudflare tunnel) is one; so is a load balancer
// reaching the site over the LAN from a network named in TRUST_PROXY (comma-separated addresses or CIDRs, such as the
// ALB's vSwitches). Each proxy appends the address it saw to X-Forwarded-For, and one that keeps what came before it
// (nginx's $proxy_add_x_forwarded_for) keeps what the visitor wrote there too: so the visitor is the last address no
// proxy of ours added, and whatever comes before it, anyone could have sent. Cloudflare's CF-Connecting-IP counts only
// where the stack runs its tunnel (TUNNEL): elsewhere a visitor could send it to Caddy or nginx. Without this every
// visitor behind the load balancer would be one address, sharing the limits on codes and sign-in misses; with the
// first address taken, anyone could step around those limits by writing a new one.
const proxies = new BlockList()
for (const net of (process.env.TRUST_PROXY ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
  const [ip, bits] = net.split('/'), v4 = isIPv4(ip)
  try {
    proxies.addSubnet(ip, bits === undefined ? (v4 ? 32 : 128) : Number(bits), v4 ? 'ipv4' : 'ipv6')
  } catch {
    throw new Error(`TRUST_PROXY: ${net} is not an address or a network (address/bits)`)
  }
}
const ours = (address: string) => {
  const ip = address.replace(/^::ffff:/, '')
  return /^(127\.|::1$)/.test(ip) || (isIP(ip) > 0 && proxies.check(ip, isIPv4(ip) ? 'ipv4' : 'ipv6'))
}
export function clientAddress(req: IncomingMessage) {
  const peer = req.socket.remoteAddress ?? ''
  if (!ours(peer)) return peer
  const cf = process.env.TUNNEL ? req.headers['cf-connecting-ip'] : undefined
  if (typeof cf === 'string' && cf.trim()) return cf.trim()
  return String(req.headers['x-forwarded-for'] ?? '').split(',').map(s => s.trim()).filter(Boolean).findLast(a => !ours(a)) ?? peer
}
