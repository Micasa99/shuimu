// 演示站：只有 DEMO=1、并且只在本机监听时才有。页面底下一行小字换身份，把每种人的流程都走一遍。
// 能换的只有下面这几个示例账号；正式站不设 DEMO，这些地址就不存在。
import * as core from './core.ts'
import { fail } from './core.ts'
import { cookies, form, redirect, type Ctx, type Router } from './http.ts'
import { avatar, html, raw } from './render.ts'

export const DEMO = process.env.DEMO === '1'
const local = (h: string) => /^(127\.0\.0\.1|localhost|::1|\[::1\])$/.test(h)
if (DEMO && (!local(process.env.HOST ?? '') || (process.env.PUBLIC_URL && !local(new URL(process.env.PUBLIC_URL).hostname)))) throw new Error('DEMO=1 只能在本机用：HOST 设成 127.0.0.1，不要设 PUBLIC_URL。')
// 还没定的几处做法，演示站里能换着看（pages/compare.ts）：地址里带着的是预览，cookie 是这个浏览器选下的。正式站永远是默认那一种
export const trying = (c: Ctx, key: string) => (DEMO ? c.url.searchParams.get(key) ?? cookies(c.req)[`sm_${key}`] ?? '' : '')
// 账号、页面上的名字、院系、身份、在底下那一行里叫什么、从哪里看起
export const CAST: [string, string, string, string, string, string][] = [
  ['demo-admin', '孟老师（示例）', '', '研究人员', '校级管理员', '/'],
  ['demo-office', '王老师（示例）', 'cs', '教务与行政', '系管理员', '/'],
  ['demo-sast', '陈同学（示例）', 'cs', '本科生', '学生科协主席', '/'],
  ['demo-teacher', '刘老师（示例）', 'civil', '教师', '课题组老师', '/'],
  ['demo-lin', '林同学（示例）', 'civil', '博士生', '课题组的博士生', '/'],
  ['demo-zhou', '周同学（示例）', 'industrial', '硕士生', '自己来的同学', '/'],
  ['demo-guest', '何工（示例）', '', '校外合作者', '校外合作者', '/'],
]
export const demoBar = (login?: string) => html`<form class="demo-bar" method="post" action="/demo"><a href="/compare">版本对比</a><span>演示站，人员、团队和项目都是示例</span>${CAST.map(([l, , , , what]) => html`<button name="as" value="${l}"${l === login ? raw(' aria-current="true"') : ''}>${avatar(l, 18)}${what}</button>`)}<button name="as" value="">没登录的人</button></form>`
export function demoRoutes(r: Router) {
  if (!DEMO) return
  r.on('POST', '/demo', async (c: Ctx) => {
    const { signIn, signOut } = await import('./pages/account.ts'), login = (await form(c)).get('as') ?? '', x = CAST.find(([l]) => l === login)
    const from = URL.parse(c.req.headers.referer ?? '', c.origin), to = from?.pathname === '/compare' ? from.pathname + from.search : '' // 在版本对比里换人，还留在那一页
    if (!login) { await signOut(c); return redirect(c, to || '/') }
    const u = x && await core.userByName(login)
    if (!u) return fail(404, 'No such sample person.')
    await signIn(c, u)
    redirect(c, to || x[5])
  })
}
