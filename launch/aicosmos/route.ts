// 放进 AICosmos 前端：app/auth/tsinghua/handoff/route.ts（和 complete 并排），不改别的文件。
// 环境变量 SHUIMU_SSO_KEY：和征题站的 SSO_KEY 同一把。不配就是 404。去掉这个文件就是撤回。
// 登录完由现有的 returnTo 带到这里；这里向自己的 session 接口问“现在是谁”，封好交给征题站。
// 不交 access_token；目的地写死，不从参数里取。
import { createCipheriv, randomBytes } from 'node:crypto'
import { request } from 'node:http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const BACK = 'https://ai4science.tsinghua.edu.cn/challenge/sso/back'

// 姓名、学号以外，院系、邮箱、身份有就一并带上，征题站替本人先填好；没有就不带，本人自己填。
// 右边是 tsinghua_user 里可能的叫法，按你们实际的字段改这一处就行。身份要带得出“教师、博士后、博士、硕士、本科”这样的字
const MORE = { department: ['department', 'dept', 'dw'], email: ['email', 'mail'], kind: ['user_type', 'category', 'yhlb'] }

type User = Record<string, unknown>
// 带着这个人自己的请求头去问，和浏览器自己去问一样。不用 fetch：它不让带 Host
const whoIs = (req: Request) => new Promise<User | null>(ok => {
  const headers: Record<string, string> = Object.fromEntries(req.headers)
  for (const h of ['connection', 'content-length', 'transfer-encoding']) delete headers[h]
  const q = request({ host: '127.0.0.1', port: Number(process.env.PORT || 2025), path: '/api/auth/tsinghua/session', headers: { ...headers, 'accept-encoding': 'identity' }, timeout: 8000 }, r => {
    let text = ''; r.setEncoding('utf8').on('data', d => { text += d }).on('end', () => { try { ok(r.statusCode === 200 ? JSON.parse(text).tsinghua_user : null) } catch { ok(null) } })
  })
  q.on('timeout', () => q.destroy()).on('error', () => ok(null)).end()
})

export async function GET(req: Request) {
  const key = Buffer.from(process.env.SHUIMU_SSO_KEY ?? '', 'hex'), state = new URL(req.url).searchParams.get('state') ?? ''
  if (key.length !== 32 || !/^[\w-]{16,64}$/.test(state)) return new Response('Not found', { status: 404 })
  // complete 页用 router.replace 过来，先是一次取数据的请求：答一张空网页，浏览器就会整页再来一次
  if (req.headers.get('rsc')) return new Response('', { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } })
  const user = await whoIs(req)
  let to = `${BACK}?no=1`
  if (user?.student_number) {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from('shuimu-challenge-v1'))
    const more = Object.fromEntries(Object.entries(MORE).map(([k, names]) => [k, names.map(n => user[n]).find(v => typeof v === 'string' && v)]))
    const body = JSON.stringify({ id: String(user.student_number), name: String(user.name ?? ''), ...more, state, at: Date.now() })
    to = `${BACK}?p=${Buffer.concat([iv, c.update(body), c.final(), c.getAuthTag()]).toString('base64url')}`
  }
  return new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } })
}
