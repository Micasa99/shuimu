// 页框。登录以后左边是两层的侧栏（side.ts），正文像一张纸压在它旁边；手机上侧栏收起来，页头留搜索和收件箱。
// 没登录时是一条页头，几个能直接逛的地方。
import { DEMO, demoBar, trying } from './demo.ts'
import { cookies, send, type Ctx } from './http.ts'
import { asset, DESCRIPTOR, html, icon, raw, SITE, type Html } from './render.ts'
import { lang } from './lang.ts'
import { sidebar, type Nav } from './side.ts'

// nav：在哪个地方，侧栏里当前的一项（home inbox problems progress … guide admin，或一个组织、项目的短名）；sect：那个地方里的哪一页
export type PageOpts = Nav & {
  title: string
  body: unknown
  status?: number
  fill?: boolean // 正文占满窗口、自己滚动：群聊、广场
  bare?: boolean // 只有标志：登录、接受邀请
  scripts?: string[]
  desc?: string
  image?: string
  noStore?: boolean
  private?: boolean
  alternate?: string
}
// 办完一件事，下一页回一句：办成了没有，接下来等谁；没办成的写为什么。能当场改回来的，后面跟一个钮。记在 cookie 里，只说一遍
type Undo = { to: string; label: string; form: Record<string, string> }
export const said = (c: Ctx, text: string, o: { undo?: Undo; bad?: boolean } = {}) => c.res.appendHeader('set-cookie', `said=${encodeURIComponent(JSON.stringify([text.slice(0, 160), o.undo ?? null, o.bad ? 1 : 0]))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60${c.origin.startsWith('https:') ? '; Secure' : ''}`)
function reply(v: string): Html | '' {
  try {
    const [text, undo, bad] = JSON.parse(v) as [string, Undo | null, number]
    return html`<div class="said${bad ? ' bad' : ''}" role="${bad ? 'alert' : 'status'}">${icon(bad ? 'alert' : 'check', '', 17)}<span>${text}</span>${undo && /^\/(?!\/)/.test(undo.to) ? html`<form method="post" action="${undo.to}">${Object.entries(undo.form).map(([k, x]) => html`<input type="hidden" name="${k}" value="${x}">`)}<button>${undo.label}</button></form>` : ''}</div>`
  } catch { return '' } // 不是我们写的，当没有
}
const PUBLIC: [string, string, string][] = [['problems', '/problems', '科学问题'], ['progress', '/progress', '研究进展'], ['activities', '/activities', '竞赛活动'], ['orgs', '/orgs', '院系与团队'], ['recruits', '/recruits', '招募与合作'], ['guide', '/guide', '使用指南']]
const logo = () => html`<a class="brand" href="/" aria-label="${SITE}首页"><img class="on-light" src="/static/brand/lockup-horizontal.svg" alt="${SITE}" height="27"><img class="on-dark" src="/static/brand/lockup-horizontal-reverse.svg" alt="" height="27" aria-hidden="true"></a>`

export async function page(c: Ctx, o: PageOpts) {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, ck = cookies(c.req)
  const theme = ck.theme === 'dark' || ck.theme === 'light' ? ck.theme : '', next = encodeURIComponent(c.url.pathname + c.url.search)
  if (ck.said) c.res.appendHeader('set-cookie', 'said=; Path=/; Max-Age=0')
  const q = c.url.pathname === '/search' ? c.url.searchParams.get('q') ?? '' : ''
  const find = html`<form class="find" action="/search" role="search">${icon('search', '', 17)}<input type="search" name="q" value="${q}" placeholder="搜索" aria-label="搜索问题、院系、团队、成员、项目"></form>`
  let frame, sect = false
  if (o.bare) frame = html`<header class="mast"><div class="mast-in">${logo()}</div></header><main id="main">${o.body}</main>`
  else if (u) {
    const side = await sidebar(c, u, o, q, theme), { inbox } = side
    sect = side.sect
    frame = html`<div class="app"><input type="checkbox" id="nav" class="nav-open" aria-hidden="true" tabindex="-1">${side.html}<label class="scrim" for="nav" aria-label="收起导航"></label>
      <div class="col"><header class="topbar"><label class="tool burger" for="nav" aria-label="打开导航">${icon('menu', '', 21)}</label>${find}<a class="tool" href="/inbox" title="收件箱" aria-label="${inbox ? `收件箱，${inbox} 条未读` : '收件箱'}">${icon('bell', '', 19)}${inbox ? html`<span class="badge">${inbox > 99 ? '99+' : inbox}</span>` : ''}</a></header>
      <main id="main">${o.body}</main></div></div>`
  } else frame = html`<header class="mast"><div class="mast-in">${logo()}<nav aria-label="主导航">${PUBLIC.map(([k, href, label]) => html`<a href="${href}"${o.nav === k ? raw(' aria-current="page"') : ''}>${label}</a>`)}</nav>
      <div class="tools"><a class="tool" href="/search" title="搜索" aria-label="搜索">${icon('search', '', 19)}</a><a class="btn primary" href="/login?next=${next}">登录或注册</a></div></div></header><main id="main">${o.body}</main>${o.fill ? '' : foot()}`
  const title = c.url.pathname === '/' && !u ? `${SITE} · ${DESCRIPTOR}` : `${o.title} · ${SITE}`
  const doc = html`<!doctype html>
<html lang="${lang() === 'zh' ? 'zh-CN' : 'en'}"${theme ? html` data-theme="${theme}"` : ''}>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>${o.desc ? html`<meta name="description" content="${o.desc}">` : ''}
<meta property="og:title" content="${o.title}"><meta property="og:site_name" content="${SITE}">${o.image ? html`<meta property="og:image" content="${o.image.startsWith('/') ? c.origin + o.image : o.image}">` : ''}${o.private ? html`<meta name="robots" content="noindex">` : ''}
<link rel="icon" href="/static/brand/favicon.svg" type="image/svg+xml"><link rel="help" type="text/markdown" href="${c.origin}/skill.md" title="给智能体的说明">${o.alternate ? html`<link rel="alternate" type="text/markdown" href="${o.alternate}">` : ''}
<script src="${asset('theme.js')}"></script><link rel="stylesheet" href="/static/fonts/serif.css"><link rel="stylesheet" href="/static/katex/katex.min.css"><link rel="stylesheet" href="${asset('app.css')}">
<script src="${asset('app.js')}" defer></script>${(o.scripts ?? []).map(s => html`<script src="${asset(s)}" defer></script>`)}</head>
<body class="${[o.bare && 'bare', o.fill && 'fill', u && ck.side === 'folded' && 'folded', sect && 'sect', trying(c, 'icons') && `icons-${/^(two|wash)$/.exec(trying(c, 'icons'))?.[0]}`].filter(Boolean).join(' ')}"${u ? html` data-me="${u.name}"${o.at ? html` data-at="${o.at}"` : ''}` : ''}>
<a class="skip" href="#main">跳到正文</a>
${frame}${ck.said ? reply(ck.said) : ''}${DEMO && c.req.headers['sec-fetch-dest'] !== 'iframe' ? demoBar(u?.name) : ''}
</body></html>`
  send(c, o.status ?? 200, doc.s, 'text/html; charset=utf-8', {
    'cache-control': o.noStore || o.fill || o.private || u ? 'private, no-store' : 'private',
    ...(o.private ? { 'x-robots-tag': 'noindex' } : {}),
    link: `<${c.origin}/skill.md>; rel="help"; type="text/markdown"`,
    // 频道画在本站自己的一个框里，所以允许同源嵌入；别的站不能
    'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  })
}
const foot = () => html`<footer class="foot"><div class="foot-in">
  <div>${logo()}<p>${DESCRIPTOR}。让人工智能走进一线科研，让每一项发现经得起验证、留得下来。</p></div>
  <nav aria-label="站点"><a href="/problems">科学问题</a><a href="/progress">研究进展</a><a href="/activities">竞赛活动</a><a href="/orgs">院系与团队</a></nav>
  <nav aria-label="使用"><a href="/guide">使用指南</a><a href="/connect">接入智能体</a><a href="/skill.md">给智能体的说明</a><a href="/about">关于水木研智</a></nav>
</div></footer>`
