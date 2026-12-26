// 清华统一身份认证。登录和写题是两件事：不登录照样写、照样交。两种接法，填了 SSO_APP 就走第一种：
//
// 一、直接接（学校批给我们自己域名的）。照《清华统一用户登录系统 API 说明文档》2025 年 9 月 2 日那一版：
//   /sso/go → id.tsinghua.edu.cn/do/off/ui/auth/login/form/{AppID 的 MD5}/{序号}?/challenge/sso/back/{随机号} → 登录 → 带着 ticket 回来
//   → 我们的服务器拿 AppID、ticket、访客的 IP 去 /thuser/authapi/verifyticket 换人。姓名、学工号、院系、邮箱、身份类别都有
//   SSO_APP  学校给的 AppID      SSO_SEQ  我们的网址前缀在学校那张表里的序号，默认 0      SSO_NAME  登录页上显示的系统名，跳过去之前告诉大家没走错
//   SSO_ID   学校那边的地址，模拟环境填 https://id.syx.thcic.cn
//   学校那边要先登记好两样：网址前缀 https://ai4science.tsinghua.edu.cn，和来验票的服务器 IP
//
// 二、借 AICosmos（ai4edu.tsinghua.edu.cn）已经批下来的那一份：
//   右上角点登录 → /sso/go → AICosmos 的登录入口 → id.tsinghua.edu.cn → AICosmos 的 /auth/tsinghua/handoff → 带着封好的身份回到 /sso/back → 回到刚才那一页
//   一定带回来的是姓名和学号（工号）；院系、邮箱、身份，对方有就带，没有就空着，由本人自己填。
//   封条是 AES-256-GCM，两边同一把 SSO_KEY；里面有这次登录的随机号和时间，拿到别人的浏览器里、过了两分钟都打不开。
//
// 配好一种，地址就通，知道网址的人（/challenge/sso/go）可以先试；SSO_ON=1 以后，右上角才有“登录”。都不配，和没有这回事一样。
// 填错了不让服务停下来：登录不开，照常收题，启动时在日志里说。
import { env } from './mount.ts'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { campus } from './page/form.js'

const { SSO_KEY = '', SSO_ON = '', SSO_APP = '', SSO_SEQ = '0' } = env, KEY = /^[0-9a-f]{64}$/i.test(SSO_KEY) ? Buffer.from(SSO_KEY, 'hex') : null
const AT = (env.SSO_AT || 'https://ai4edu.tsinghua.edu.cn').replace(/\/+$/, ''), FOR = Buffer.from('shuimu-challenge-v1'), LIFE = 12e4
export type Me = { id: string; name: string; role?: string; department?: string; email?: string }
export const own = /^[\w-]{2,64}$/.test(SSO_APP) && /^\d{1,3}$/.test(SSO_SEQ), on = () => own || !!KEY, shown = () => on() && SSO_ON === '1'
/** 学校登录页上显示的系统名 */
export const called = own ? (env.SSO_NAME || '').slice(0, 30) : 'AI自主科研系统'
const ID = (env.SSO_ID || 'https://id.tsinghua.edu.cn').replace(/\/+$/, '')
/** 启动时说一句现在是哪种 */
export const state = () => (SSO_APP && !own ? '没有开：SSO_APP 或 SSO_SEQ 写得不对' : own ? (shown() ? '已打开，直接接学校' : `直接接学校，只能自己打开 /sso/go 试${SSO_ON ? '：SSO_ON 要填 1' : ''}`) : SSO_KEY && !KEY ? '没有开：SSO_KEY 要 64 位十六进制，用 openssl rand -hex 32 生成' : SSO_ON && !KEY ? '没有开：还缺 SSO_APP 或 SSO_KEY' : !KEY ? '没有配' : shown() ? '已打开' : `只能自己打开 /sso/go 试${SSO_ON ? '：SSO_ON 要填 1' : ''}`)
/** back 是回来的路径，不带域名；域名在学校那边登记死了，改不了 */
export const go = (state: string, back = '') => own ? `${ID}/do/off/ui/auth/login/form/${createHash('md5').update(SSO_APP).digest('hex')}/${SSO_SEQ}?${back}/${state}` : `${AT}/api/auth/tsinghua/start?returnTo=${encodeURIComponent(`/auth/tsinghua/handoff?state=${state}`)}`

// 登录在别人的机器上：半分钟问一次还在不在，不在就不把人送过去，留在这边用邮箱写
let asked = 0, fine = true
export async function up() {
  if (Date.now() - asked > 3e4) { asked = Date.now(); fine = await fetch(own ? ID : go('is-it-there-is-it-there'), { redirect: 'manual', signal: AbortSignal.timeout(3000) }).then(r => r.status < 400, () => false) }
  return fine
}

/** 对方那边做的事，这里只有测试用 */
export function seal(me: { id: string; name: string; department?: string; email?: string; kind?: string }, state: string, at = Date.now(), key = KEY!) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(FOR)
  return Buffer.concat([iv, c.update(JSON.stringify({ ...me, state, at })), c.final(), c.getAuthTag()]).toString('base64url')
}
const text = (v: unknown, most: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, '').trim().slice(0, most) : '')
// 身份只认写明白的字；认不出来（比如只有一个代码）就空着，不猜
const roleOf = (s: string) => (/博士后/.test(s) ? '博士后' : /本科/.test(s) ? '本科生' : /硕士|博士|研究生/.test(s) ? '研究生' : /教师|教授|讲师|教职|教工/.test(s) ? '教师' : '')
// 学校回的错误码，照文档抄在这里，日志里好认。1029 要请信息化技术中心把服务器的 IP 加进去
const WHY: Record<number, string> = { 1024: '应用密码错，或者票据服务器没答话', 1026: '票不存在，或者过期了', 1027: '应用名对不上', 1028: '访客的 IP 和登录时的不一样', 1029: '来验票的服务器 IP 没有登记', 1030: '没有权限' }
// 类别的名字就在用户组里：编号和 yhlb 一样的那一组。没有名字才看编号：文档写明 J0000、H0000、J0054 是教师，X 开头四个是学生；学生里哪个是本科没写，不猜
const kindOf = (o: any) => roleOf(text((Array.isArray(o.yhz) ? o.yhz : []).find((g: any) => g?.yhzid === o.yhlb)?.yhzmc, 40)) || (/^(J0000|H0000|J0054)$/.test(o.yhlb) ? '教师' : '')
/** 拿票换人。换不成就抛出原因，只进日志，不给访客看 */
export async function redeem(ticket: string, ip: string): Promise<Me> {
  if (!/^[\w-]{8,200}$/.test(ticket)) throw Error('没有带票回来')
  const from = ip.replace(/^::ffff:/i, ''), six = from.includes(':')
  const ask = async (at: string) => { const r = await fetch(`${ID}/thuser/authapi/verifyticket/${encodeURIComponent(SSO_APP)}/${ticket}/${at}`, { redirect: 'error', signal: AbortSignal.timeout(8000) }); return { status: r.status, v: await r.json().catch(() => null) as any } }
  // 文档只说把“.”换成“_”，没说 IPv6 怎么写：先原样放，对不上再把冒号也换掉试一次
  let { status, v } = await ask(from.replaceAll('.', '_'))
  if (six && Number(v?.code) === 1028) { const again = await ask(from.replace(/[.:]/g, '_')); if (again.v?.result === 'success') ({ status, v } = again) }
  // 数字有可能是写成字符串回来的
  if (v?.result !== 'success' || String(v.code) !== '0') throw Error(v?.code ? `${v.code} ${WHY[Number(v.code)] ?? ''}${Number(v.code) === 1028 ? (six ? '，v6' : '，v4') : ''}`.trim() : `学校那边回 ${status}`)
  const o = v.object ?? {}, id = String(o.zjh ?? ''), name = text(o.xm, 40)
  if (String(o.yhzt) !== '0') throw Error(`账号不是在校状态（${o.yhzt}）`)
  if (!/^[\w-]{4,32}$/.test(id) || !name) throw Error('回来的内容里没有学工号或者姓名')
  return { id, name, role: kindOf(o), department: text(o.dw, 60).replace(/^清华大学\s*/, ''), email: campus(text(o.email, 120)) ? text(o.email, 120).toLowerCase() : '' }
}
/** 封条不对、不是这次登录的、过了时间，都是 null */
export function open(sealed: string, state: string): Me | null {
  try {
    const b = Buffer.from(sealed, 'base64url'), d = createDecipheriv('aes-256-gcm', KEY!, b.subarray(0, 12), { authTagLength: 16 }); d.setAAD(FOR); d.setAuthTag(b.subarray(-16))
    const v = JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString())
    return state && v.state === state && Math.abs(Date.now() - v.at) < LIFE && /^[\w-]{4,32}$/.test(v.id) && text(v.name, 40)
      ? { id: v.id, name: text(v.name, 40), role: roleOf(text(v.kind, 40)), department: text(v.department, 60).replace(/^清华大学\s*/, ''), email: campus(text(v.email, 120)) ? text(v.email, 120).toLowerCase() : '' } : null
  } catch { return null }
}
