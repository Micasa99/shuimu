// 使用指南：docs/guide/ 下的几篇，原样画在页面上。改文字只改那里。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as core from '../core.ts'
import { fail } from '../core.ts'
import { all, one, ROOT } from '../db.ts'
import { HELP } from '../help.ts'
import { SCHOOL } from '../house.ts'
import type { Ctx, Router } from '../http.ts'
import { hrefOf, problemsFor } from '../library.ts'
import { shownNames } from '../people.ts'
import { avatar, html, icon, markdown, raw } from '../render.ts'
import { page } from '../shell.ts'
import { PIC } from '../side.ts'
import { spaceByName } from '../spaces.ts'

const GUIDE: [string, string][] = [['start', '从这里开始'], ['office', '院系老师和教务'], ['ask', '提出一个科学问题'], ['research', '参与研究'], ['sast', '学生科协'], ['lab', '课题组和实验室'], ['school', '校级管理员'], ['agents', '接入智能体'], ['about', '关于水木研智']]
const guideAt = (k: string) => (k === 'about' ? '/about' : k === 'start' ? '/guide' : `/guide/${k}`)
const DIR = join(ROOT, 'docs/guide'), TEXT = new Map(readdirSync(DIR).filter(f => f.endsWith('.md')).map(f => [f.slice(0, -3), readFileSync(join(DIR, f), 'utf8')]))
const NEXT: Record<string, [string, string]> = { start: ['/problems', '看看有哪些问题'], office: ['/orgs', '找到我的院系'], ask: ['/problems/new', '开始写一个问题'], research: ['/problems', '找一个问题'], sast: ['/orgs', '找到我们科协'], lab: ['/orgs/new', '建一个课题组'], school: ['/admin', '打开全校管理'], agents: ['/connect', '接入我的智能体'], about: ['/problems', '看看有哪些问题'] }

// 第一页中间的两张图。一个问题怎样走，拿站上正在研究的一道当例子；每一栏是做什么的，和侧栏里指着停一下看到的是同一份（help.ts）
const WAY: [string, string, string][] = [['提出', '写清要弄明白什么、怎样算有进展。谁都能提，不用审批。', ''], ['分成小事', '一两天能做完的一小块叫一个任务，谁都能接。', '/issues'], ['各自去试', '每人一条研究路线，过程都写在里面，走不通的也留着。', '/routes'], ['验证', '照题目写明的办法：跑程序，换人重做，或请人评审。', '/checks'], ['采纳，接着做', '照看这道题的人采纳以后，写进「目前知道什么」，后来的人从这里开始。', '/results']]
const MAP: [string, string[]][] = [['每天先看', ['home', 'inbox']], ['开放科学', ['problems', 'progress', 'activities']], ['社区', ['plaza', 'recruits', 'orgs']], ['你自己的', ['projects', 'agents', 'resources']]]
async function overall(c: Ctx) {
  const [p] = await problemsFor(c.user, "p.state = 'open' ORDER BY (SELECT COUNT(*) FROM issues i WHERE i.repo_id = p.repo_id) DESC, p.opened_at LIMIT 1"), at = p && hrefOf(p)
  return html`<h2>一个问题在这里怎样走</h2>${at ? html`<p class="meta">以站上的「<a class="link" href="${at}">${p.title}</a>」为例，点每一步看它现在的样子。</p>` : ''}
    <ol class="way">${WAY.map(([b, t, to]) => html`<li>${at ? html`<a href="${at}${to}">${b}</a>` : html`<b>${b}</b>`}<p>${t}</p></li>`)}</ol>
    <h2>每一栏是做什么的</h2><div class="site-map">${MAP.map(([l, keys]) => html`<section><h3>${l}</h3>${keys.map(k => html`<a href="${k === 'home' ? '/' : `/${k}`}">${icon(PIC[k], '', 19)}<span><b>${HELP[k].name}</b><small>${HELP[k].say}</small></span></a>`)}</section>`)}</div>`
}
// 关于：现在有多少、谁在管理。管理员的名字登录以后才看得到
async function runBy(c: Ctx) {
  const [n, staff, home] = await Promise.all([one<Record<'units' | 'problems' | 'people' | 'routes', number>>(`SELECT (SELECT COUNT(DISTINCT s.org_id) FROM spaces s JOIN org_members m ON m.org_id = s.org_id AND m.role = 'admin' AND m.state = 'active' JOIN users u ON u.id = m.user_id AND u.name <> '${core.OPERATOR}' WHERE s.kind = 'unit') AS units, (SELECT COUNT(*) FROM problems WHERE state = 'open') AS problems, (SELECT COUNT(DISTINCT user_id) FROM affiliations) AS people,
    (SELECT COUNT(*) FROM branches b JOIN problems p ON p.repo_id = b.repo_id AND p.state = 'open' JOIN users u ON u.id = b.creator_id WHERE u.name <> '${core.OPERATOR}') AS routes`), core.admins(), spaceByName(SCHOOL)])
  const shown = await shownNames(staff.map(a => a.name)), duty = new Map(home ? (await all<{ name: string; duty: string }>('SELECT u.name, d.duty FROM duties d JOIN users u ON u.id = d.user_id WHERE d.org_id = ?', home.org_id)).map(d => [d.name, d.duty]) : [])
  const fact = (k: keyof NonNullable<typeof n>, l: string) => (Number(n![k]) ? html`<div><b class="big">${Number(n![k])}</b><span>${l}</span></div>` : '')
  return html`<h2>现在</h2><div class="now-here">${fact('units', '个院系已有负责人')}${fact('problems', '个开放的科学问题')}${fact('people', '位师生写了自己的院系')}${fact('routes', '条研究路线')}</div>
    <h2>由谁管理</h2>${c.user ? html`<div class="lead-list">${staff.map(a => html`<a href="/${a.name}">${avatar(a.name, 30)}<span><b>${shown(a.name)}</b><small>${duty.get(a.name) || '校级管理员'}</small></span></a>`)}</div>` : html`<p>由校级管理员照看，各院系由本院系的负责人照看。登录以后能看到是谁、怎样联系。</p>`}`
}
async function show(c: Ctx, id: string) {
  const text = TEXT.get(id) ?? fail(404, 'Page not found.'), [, title, rest] = /^# (.+)\n([\s\S]*)$/.exec(text)!, [intro, ...more] = id === 'start' || id === 'about' ? rest.split(/^(?=## )/m) : [rest]
  await page(c, { title, nav: 'guide', desc: rest.trim().split('\n')[0].slice(0, 140), body: html`<div class="wrap"><div class="faceted"><aside><nav aria-label="使用指南">${GUIDE.map(([k, l]) => html`<a class="side-item" href="${guideAt(k)}"${k === id ? raw(' aria-current="page"') : ''}><span>${l}</span></a>`)}</nav></aside>
    <article class="guide${id === 'start' ? ' start' : ''}"><h1>${title}</h1>${markdown(intro)}${id === 'start' ? await overall(c) : id === 'about' ? await runBy(c) : ''}${more.length ? markdown(more.join('')) : ''}<p class="acts" style="margin-top:30px"><a class="btn primary lg" href="${NEXT[id][0]}">${NEXT[id][1]}</a><a class="btn lg" href="/plaza">到广场问一句</a></p></article></div></div>` })
}
export function guideRoutes(r: Router) {
  r.on('GET', '/guide', c => show(c, 'start'))
  r.on('GET', '/guide/:id', c => show(c, c.p.id === 'about' ? fail(404, 'Page not found.') : c.p.id))
  r.on('GET', '/about', c => show(c, 'about'))
}
