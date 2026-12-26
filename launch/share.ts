// 把清华身份带到另一个站（现在只有 Shoal）。标准的 OAuth 2.0 授权码 + PKCE，我们是给身份的那一方：
//   对方把人送到 /share → 没登录先去学校登录 → 第一次当面问，本人点了「继续」才给，以前点过的直接走 → 带着一次性的 code 回去
//   → 对方的服务器拿 code、自己的密钥和校验串，来 /api/share/token 换身份
//   对方带着 prompt=none 来的，是悄悄问一句“还是这个人吗”：要登录、要当面问的都不问，带着 error 直接回去
// 给出去的：是清华的、哪一类人、一个固定不变但看不出学号的编号；姓名、院系、邮箱，本人勾了才有。学号、工号、交过的题，永远不给。
//   SHARE_SHOAL      和 Shoal 约好的密钥，32 位以上。不填，就和没有这回事一样
//   SHARE_SHOAL_AT   Shoal 的地址，几个用逗号隔开，第一个是正式的。默认 https://shoal.club
//   SHARE_ON=1       页面上去 Shoal 的链接才带身份。没填之前是普通链接，知道地址的人可以先试。拿统一身份认证的信息给校外平台，要先得到学校许可
// 题目公开展示是另一件事，不带任何人的身份，也不只给 Shoal 用：
//   SHOW=1           写完整的题自动公开展示：同意里写明，清单 /api/open.json 给用得着的地方取（本站的榜、Shoal 的专栏）
//   SHOAL_LINK=1     页面上有去 Shoal 的入口，题交完能点过去看它的仓库
import { env } from './mount.ts'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const SECRET = (env.SHARE_SHOAL ?? '').trim(), AT = (env.SHARE_SHOAL_AT || 'https://shoal.club').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean)
export const on = () => SECRET.length >= 32, shown = () => on() && env.SHARE_ON === '1'
/** 题目公开展示开了没有；页面上有没有去 Shoal 的入口 */
export const show = () => env.SHOW === '1', link = () => show() && env.SHOAL_LINK === '1'
/** Shoal 的正式地址 */
export const shoal = AT[0]
/** 公开展示的几栏：题面、试过什么、怎样算解决。没有姓名、联系方式和附件 */
export const OPEN = ['title', 'problem', 'domain', 'stuck', 'tried', 'share', 'data', 'compute', 'goal', 'verify', 'method', 'cycle', 'department', 'role']
// 看不见的字符：零宽、方向、软连字符、标签字符。夹在字中间，规则就认不出来；全角的数字、字母也先换成半角
const HIDDEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0]|[\u{e0000}-\u{e01ef}]/gu
/** 去掉看不见的字符，数字、字母换成半角。过规则、给模型看以前都用它 */
export const bare = (t: string) => t.replace(HIDDEN, '').normalize('NFKC')
const wordsOf = (form: Record<string, any>) => OPEN.filter(k => k !== 'share' && k !== 'role').map(k => [form[k] ?? ''].flat().join(' ')).join('\n')
/** 自动放出去以前先筛一遍，看出什么就说什么（接在「某一栏里」后面读得通），留给组委会看；空的就是没看出问题。只是一道筛子，不能替人判断 */
export function risky(form: Record<string, any>): string {
  const raw = wordsOf(form), text = bare(raw), tight = text.replace(/\s+/g, ''), name = bare(String(form.contact ?? '')).trim()
  if ((raw.match(HIDDEN)?.length ?? 0) > 2) return '夹着看不见的字符'
  const secret = /涉密|机密|绝密|保密协议|内部资料|内部数据|(不得|请勿|不要|严禁)外传/.exec(tight)?.[0]; if (secret) return `有像还不能公开的字样「${secret}」`
  // 手机号中间常隔着空格、短横；座机带区号；证件号十八位
  if (/(?<!\d)(?:\+?86[-\s]?)?1[3-9]\d[-\s.·]?\d{4}[-\s.·]?\d{4}(?!\d)|(?<!\d)1[3-9]\d{2}[-\s]\d{3}[-\s]\d{4}(?!\d)|(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)|(?<!\d)\d{17}[\dXx](?!\d)/.test(text)) return '有像手机号、证件号的数字'
  if (/(学号|工号|学工号|证件号|身份证|护照|住院号|病历号|病案号|门诊号|就诊号|医保号|银行卡|卡号)\D{0,6}[A-Za-z]{0,3}\d{4,}/.test(text) || /(?<![\d.])20[12]\d[0-3]\d{5}(?![\d.])/.test(text)) return '有像学号、病历号这类编号'
  if (/[\w.+-]+\s?@\s?[\w-]+\s?\.\s?[\w.]+|(?:微信|扣扣|(?<![A-Za-z])(?:weixin|wechat|vx|QQ))(号|群)?\s*(是|为|[:：])?\s*[A-Za-z0-9][\w-]{4,}/i.test(text)) return '有像联系方式的内容'
  return name.length > 1 && tight.includes(name.replace(/\s+/g, '')) ? '有出题人的名字' : ''
}
export const DOUBT = '题面里提到还没发表，或不能公开'
/** 只有出题人自己说得准的：提到没发表、不能公开。问他一句，他说可以就放，不等组委会 */
export const doubt = (form: Record<string, any>) => /不(便|能|宜|可以?)公开|未公开|(未|没有?)(公开)?发表|未投稿|在投(?![资入放票影产])/.test(bare(wordsOf(form)).replace(/\s+/g, ''))
/** 启动时说一句 */
export const state = () => `${show() ? '题目自动公开展示' : '题目不公开'}，Shoal 的入口${link() ? '有' : '没有'}，身份${SECRET && !on() ? '没有开（SHARE_SHOAL 要 32 位以上）' : !on() ? '不带' : shown() ? '可以带' : '只能从对方那边试'}`
const BACK = '/login/shuimu/callback', LIFE = 6e4
/** 本人可以勾的几样 */
export const EXTRA = ['name', 'department', 'email', 'questions'] as const
export type Person = { sub: string; campus: string; role: string; name: string; department: string; email: string; questions: number[] }
export type Ask = { client: 'shoal'; redirect: string; state: string; challenge: string; connect: boolean; silent: boolean; bad: string }

/** 读懂对方送来的请求。对方是谁、回到哪里，有一样没登记过就是 null，这时哪儿也不跳；别的不对，带着 bad 回对方那里去说 */
export function asked(q: URLSearchParams): Ask | null {
  const redirect = q.get('redirect_uri') ?? '', state = q.get('state') ?? '', challenge = q.get('code_challenge') ?? ''
  if (!on() || q.get('client_id') !== 'shoal' || !AT.some(a => redirect === a + BACK)) return null
  const fine = q.get('response_type') === 'code' && q.get('code_challenge_method') === 'S256' && /^[\w-]{43}$/.test(challenge) && /^[\x21-\x7e]{8,200}$/.test(state)
  return { client: 'shoal', redirect, state: state.slice(0, 200), challenge, connect: q.get('intent') === 'connect', silent: q.get('prompt') === 'none', bad: fine ? '' : 'invalid_request' }
}
/** 回对方那里去：成了带 code，不成带 error */
export const back = (ask: Ask, what: Record<string, string>) => `${ask.redirect}?${new URLSearchParams({ ...what, state: ask.state })}`

// ponytail: 一次性的 code 放在内存里，一分钟就作废，重启时正在走的人重来一次。要开多个进程时挪到库里
const codes = new Map<string, { ask: Ask; person: Person; until: number }>()
export function issue(ask: Ask, person: Person) {
  for (const [k, v] of codes) if (v.until < Date.now()) codes.delete(k)
  const code = randomBytes(32).toString('base64url'); codes.set(code, { ask, person, until: Date.now() + LIFE }); return code
}
const sha = (x: string) => createHash('sha256').update(x).digest(), same = (a: string, b: string) => timingSafeEqual(sha(a), sha(b))
/** 对方的服务器拿 code 来换人。code 拿出来就作废，对不对都只有这一次 */
export function redeem(f: URLSearchParams): { status: number; body: object } {
  const no = (status: number, error: string) => ({ status, body: { error } })
  if (f.get('client_id') !== 'shoal' || !on() || !same(f.get('client_secret') ?? '', SECRET)) return no(401, 'invalid_client')
  if (f.get('grant_type') !== 'authorization_code') return no(400, 'unsupported_grant_type')
  const code = f.get('code') ?? '', x = codes.get(code); codes.delete(code)
  if (!x || x.until < Date.now() || f.get('redirect_uri') !== x.ask.redirect || sha(f.get('code_verifier') ?? '').toString('base64url') !== x.ask.challenge) return no(400, 'invalid_grant')
  return { status: 200, body: { access_token: 'unused', token_type: 'Bearer', expires_in: 0, person: x.person } }
}
