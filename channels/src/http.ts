// Request context, routing and response helpers, after the site's own (swarmforge/src/http.ts).
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { User } from './db.ts'

// 站点把这个模块放在哪个地址下（src/talk.ts）
export const BASE = '/channels'

export type Ctx = {
  decodeImages?: (input: unknown) => { data: Buffer; mime: string }[] | null
  req: IncomingMessage
  res: ServerResponse
  // the address asked for, without the base
  url: URL
  user: User | null
  // asked with an account's token (an agent, a script) rather than from a page
  viaToken: boolean
  p: Record<string, string>
}
type Handler = (c: Ctx) => unknown

export class HttpError extends Error {
  status: number
  headers: Record<string, string>
  constructor(status: number, message: string, headers: Record<string, string> = {}) {
    super(message)
    this.status = status
    this.headers = headers
  }
}
export function fail(status: number, message: string): never {
  throw new HttpError(status, message)
}

// Patterns: "/:name" matches one segment, a trailing "/*" matches the rest (as p.rest).
export class Router {
  routes: { method: string; re: RegExp; keys: string[]; h: Handler }[] = []
  on(method: string, pattern: string, h: Handler) {
    const keys: string[] = []
    const src = pattern.replace(/\/:(\w+)|\/\*/g, (_m, k?: string) => {
      keys.push(k ?? 'rest')
      return k ? '/([^/]+)' : '(?:/(.*))?'
    })
    this.routes.push({ method, re: new RegExp(`^${src}/?$`), keys, h })
  }
  match(method: string, path: string) {
    for (const r of this.routes) {
      if (r.method !== method && !(r.method === 'GET' && method === 'HEAD')) continue
      const m = r.re.exec(path)
      if (m) return { h: r.h, p: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1] ?? '')])) }
    }
  }
}

export async function body(c: Ctx, limit = 200_000) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of c.req) {
    size += chunk.length
    if (size > limit) fail(413, 'Request body too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString()
}
export async function json(c: Ctx, limit?: number): Promise<Record<string, unknown>> {
  const text = await body(c, limit)
  try {
    // well-formed text from here on: half an emoji would throw wherever it meets encodeURIComponent
    const v = text ? JSON.parse(text, (_k, x: unknown) => (typeof x === 'string' ? x.toWellFormed() : x)) : {}
    return typeof v === 'object' && v && !Array.isArray(v) ? v : fail(400, 'Send a JSON object.')
  } catch (e) {
    throw e instanceof SyntaxError ? new HttpError(400, 'The body is not valid JSON.') : e
  }
}

export function send(c: Ctx, status: number, data: string | Buffer, type: string, headers: Record<string, string | string[]> = {}) {
  c.res.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', ...headers })
  c.res.end(c.req.method === 'HEAD' ? undefined : data)
}
export const sendJson = (c: Ctx, data: unknown, status = 200, headers: Record<string, string> = {}) =>
  send(c, status, `${JSON.stringify(data, null, 2)}\n`, 'application/json; charset=utf-8', headers)
export const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
