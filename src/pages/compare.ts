// 版本对比：还没定的几处做法，同一个位置换着看。只在演示站有。
// 看到的是活的页面，不是截图：框里是本站自己，地址带着 trying()（demo.ts）认的那个参数，能滚能点。选下的写进 cookie，这个浏览器以后都是那一种。
import { DEMO } from '../demo.ts'
import { cookies, type Router } from '../http.ts'
import { html, icon, raw } from '../render.ts'
import { page } from '../shell.ts'

type Choice = [id: string, name: string, url: string, say: string]
// 第一个是现在用着的，lean 是我们推荐的；in 表示要登录以后才看得到
const options: { key: string; title: string; question: string; lean: string; in?: boolean; choices: Choice[] }[] = [
  { key: 'library', title: '题目列表', question: '打开科学问题，先看到什么？', lean: 'a', choices: [
    ['a', '桌面', '/problems?v=a', '题目先摊成一张桌面，往下滚收成列表。心里有目标的人直接搜。'],
    ['b', '对开', '/problems?v=b', '左边一行一题往下扫，右边跟着换大图和条件。最像书目，第一眼不如桌面。'],
    ['c', '一题一屏', '/problems?v=c', '一次只看一道，适合投屏讲。题目多了要滚很久。']] },
  { key: 'desk', title: '个人首页', question: '登录回来，先接着研究，还是先看待办？', lean: 'focus', in: true, choices: [
    ['focus', '研究优先', '/?desk=focus', '最上面是手上的项目和它最近一步，待办在下面。'],
    ['journal', '待办优先', '/?desk=journal', '待办提到最前面，项目收到右边一栏。新来的人和负责人两种都先看到自己该做的事。']] },
  { key: 'org', title: '院系主页的封面', question: '封面和院系名称怎样放在一起？', lean: 'c', choices: [
    ['c', '融进页面', '/cs?v=c', '照片往下淡成白底，名称和内容接在一起。'],
    ['a', '画框', '/cs?v=a', '照片是单独的一条，名称在下面。换什么照片都清楚。'],
    ['b', '压暗', '/cs?v=b', '名称压在照片上。最有气势，照片要挑。']] },
  { key: 'icons', title: '侧栏图标', question: '左边这一列图标上不上色？', lean: 'line', in: true, choices: [
    ['line', '线条，选中填实', '/?icons=line', '平时是线，正在看的那一项填实。最安静。'],
    ['two', '两种颜色', '/?icons=two', '主体近黑，次要的几笔用浅紫。更有自己的样子，也热闹一点。'],
    ['wash', '垫一层浅底', '/?icons=wash', '每个图标都有一点分量，整列会灰一些。']] },
  { key: 'plaza', title: '广场和招募', question: '交流广场和招募与合作，要不要合成一栏？', lean: 'one', in: true, choices: [
    ['split', '两栏', '/recruits?plaza=split', '各占侧栏的一项。找人的一眼看得到入口，但有人分不清这两处。'],
    ['one', '合成一栏', '/recruits?plaza=one', '招募是广场里的一页，侧栏少一项。广场右边本来就列着正在找人的。']] }
]
export function compareRoutes(r: Router) {
  if (!DEMO) return
  r.on('GET', '/compare', c => {
    const q = c.url.searchParams, group = options.find(g => g.key === q.get('area')) ?? options[0], phone = q.get('view') === 'mobile', kept = cookies(c.req)
    const picked = (g: typeof group) => g.choices.find(([id]) => id === kept[`sm_${g.key}`]), first = (g: typeof group) => g.choices.find(([id]) => id === g.lean)!
    const now = group.choices.find(([id]) => id === q.get('show')) ?? picked(group) ?? group.choices[0], link = (area: string, show = '', view = phone) => `/compare?area=${area}${show && `&show=${show}`}${view ? '&view=mobile' : ''}`
    return page(c, { title: '版本对比', bare: true, noStore: true, scripts: ['compare.js'], body: html`<div class="comparison" data-group="${group.key}">
      <header><a href="/" aria-label="回到首页"><img class="on-light" src="/static/brand/mark-24.svg" alt="" width="24" height="24"><img class="on-dark" src="/static/brand/mark-24-reverse.svg" alt="" width="24" height="24"></a><h1>版本对比</h1><nav class="tabs" aria-label="还没定的几处">${options.map(g => html`<a href="${link(g.key)}"${g === group ? raw(' aria-current="page"') : ''}>${g.title}${picked(g) ? icon('check', '', 14) : ''}</a>`)}</nav><button type="button" class="btn sm" data-copy="${options.map(g => `${g.title}：${picked(g)?.[1] ?? `${first(g)[1]}（照推荐）`}`).join('；')}">${icon('copy', '', 14)}复制我的选择</button></header>
      <div class="cmp-bar"><h2>${group.question}</h2><nav class="chips" aria-label="几种做法">${group.choices.map(x => html`<a href="${link(group.key, x[0])}" data-show="${x[0]}" data-say="${x[3]}" data-url="${x[2]}"${x === now ? raw(' aria-current="true"') : ''}>${x[1]}${x[0] === group.lean ? html`<small>推荐</small>` : ''}</a>`)}</nav>
        <p class="meta" data-says>${now[3]}</p><span class="cmp-acts"><a class="act" href="${link(group.key, now[0], !phone)}" data-view>${phone ? '看电脑上的' : '看手机上的'}</a><a class="act" href="${now[2]}" target="_blank" rel="noopener" data-open>单独打开${icon('external-link', '', 14)}</a><button type="button" class="btn sm primary" data-pick="${picked(group)?.[0] ?? ''}">就用这一种</button></span></div>
      ${group.in && !c.user ? html`<form class="cmp-in" method="post" action="/demo"><p>这一处登录以后才看得到。</p><button class="btn primary" name="as" value="demo-lin">用「课题组的博士生」看</button></form>`
        : html`<div class="cmp-frame${phone ? ' phone' : ''}">${group.choices.map(x => html`<iframe title="${x[1]}" data-id="${x[0]}" ${x === now ? 'src' : 'data-src'}="${x[2]}"${x === now ? '' : raw(' hidden')}></iframe>`)}</div>`}</div>` })
  })
}
