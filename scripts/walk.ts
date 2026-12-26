// 像人一样用网页：带着一个人的登录去取页面、交表单。示例数据（demo.ts）和流程测试（test/journeys.test.ts）共用。
import { SESSION_COOKIE } from '#forge/serve.ts'
import * as core from '../src/core.ts'

export type Page = { status: number; to: string; text: string }
export type Files = Record<string, string | Buffer>
export async function as(base: string, login: string | null) {
  const u = login ? await core.userByName(login) : undefined
  if (login && !u) throw new Error(`没有账号 ${login}`)
  const cookie = u ? `${SESSION_COOKIE}=${await core.newSession(u)}` : ''
  const ask = async (path: string, init: RequestInit = {}): Promise<Page> => {
    const r = await fetch(base + path, { redirect: 'manual', ...init, headers: { cookie, origin: base, ...init.headers } })
    return { status: r.status, to: (r.headers.get('location') ?? '').replace(base, ''), text: await r.text() }
  }
  const post = (path: string, f: Record<string, string | string[]> = {}, files?: Files) => {
    const pairs = Object.entries(f).flatMap(([k, v]) => [v].flat().map(x => [k, x]))
    if (!files) return ask(path, { method: 'POST', body: new URLSearchParams(pairs) })
    const d = new FormData()
    for (const [k, v] of pairs) d.append(k, v)
    for (const [name, data] of Object.entries(files)) d.append('files', new Blob([data as BlobPart]), name)
    return ask(path, { method: 'POST', body: d })
  }
  // 应当成功的一步：不是跳转就把页面上说的原因抛出来
  const go = async (path: string, f?: Record<string, string | string[]>, files?: Files) => {
    const r = await post(path, f, files)
    if (r.status !== 303) throw new Error(`${login} ${path}: ${r.status} ${said(r.text)}`)
    return r.to
  }
  const json = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
    const r = await ask(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (r.status >= 400) throw new Error(`${login} ${method} ${path}: ${r.status} ${r.text.slice(0, 300)}`)
    return JSON.parse(r.text || 'null') as T
  }
  return { login, u, cookie, get: (path: string) => ask(path), post, go, json }
}
export type Walker = Awaited<ReturnType<typeof as>>
// 页面上给人看的那句原因
export const said = (page: string) => (/class="note note-error[^>]*>([\s\S]*?)<\/div>/.exec(page)?.[1] ?? /<main[^>]*>([\s\S]*?)<\/main>/.exec(page)?.[1] ?? page).replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
