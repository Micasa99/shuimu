// 左边那一列的「固定」：挑一样固定上去，或拿下来。开着 JS 时在弹出的框里挑、拖着换次序（app.js），没有 JS 就是这一页。
import { awaited, contestById } from '../contests.ts'
import type { Ctx, Router } from '../http.ts'
import { form, redirect, send } from '../http.ts'
import type { User } from '../core.ts'
import { person } from '../people.ts'
import { orderPins, pickable, railOf, setPin } from '../pins.ts'
import { html, icon } from '../render.ts'
import { page, said } from '../shell.ts'
import { railList, signsOf } from '../side.ts'
import { leadsOf, placeOf } from '../spaces.ts'
import { back } from './orgs.ts'
import { none } from './repo.ts'

async function pinsPage(c: Ctx) {
  const u = person(c), q = (c.url.searchParams.get('q') ?? '').trim().slice(0, 60), [groups, { rail }] = await Promise.all([pickable(u, q), railOf(u)]), there = new Set(rail.map(p => p.key))
  const list = groups.length ? groups.map(([label, l]) => html`<p class="side-label">${label}</p>${l.map(p => { const on = there.has(p.key), more = p.sort.split(' · ').filter(t => t !== label).join(' · ')
    return html`<form method="post" action="/pins"><input type="hidden" name="item" value="${p.key}"><button class="pin-row" name="on" value="${on ? 0 : 1}" aria-pressed="${String(on)}" title="${on ? '从左边拿下来' : '固定到左边'}">${p.pic(36)}<span class="grow"><b class="clip">${p.name}</b>${more && html`<small class="clip">${more}</small>`}</span><i>${icon(on ? 'check' : 'plus', '', 16)}</i></button></form>` })}`) : none('没有找到，换个说法试试。')
  if (c.url.searchParams.has('part')) return send(c, 200, html`${list}`.s, 'text/html; charset=utf-8', { 'cache-control': 'private, no-store' })
  await page(c, { title: '固定到左边', private: true, noStore: true, body: html`<div class="wrap mid"><div class="head"><div class="grow"><h1>固定到左边</h1><p>放上去的一直在，点一下就到。这一列只有你自己看得到。</p></div></div>
    <form class="filter" action="/pins"><input type="search" name="q" value="${q}" placeholder="院系、团队、项目、问题、征集、竞赛" aria-label="找一样东西"></form><div class="pin-list">${list}</div></div>` })
}
// 固定上去以后会发生什么：等赛题的、等人来认领的，说的是会提醒
async function saysOf(item: string) {
  const [, kind, id] = /^(\w+):(.+)$/.exec(item) ?? [], x = kind === 'contest' ? await contestById(id) : undefined, s = kind === 'space' ? await placeOf(id) : undefined
  return x && awaited(x) ? '公布赛题时会提醒你，也固定在左边了。' : s?.kind === 'team' && !(await leadsOf(s)).length ? '有人认领时会告诉你，也固定在左边了。' : '固定在左边了，点一下就到。'
}
// 没登录就按了「提醒我」的，登录回来替 TA 办好，不用再按一次。只认从本站转过来的，别的网站放一个链接不算
export const keep = (item: string) => async (u: User) => { await setPin(u, item, true); return saysOf(item) }
export async function remind(c: Ctx, to: string, act: (u: User) => Promise<string>) {
  if (!c.url.searchParams.has('remind')) return false
  if (c.user?.kind === 'human' && !c.viaToken && c.req.headers['sec-fetch-site'] === 'same-origin') said(c, await act(c.user))
  redirect(c, to)
  return true
}
export function pinRoutes(r: Router) {
  r.on('GET', '/pins', pinsPage)
  r.on('POST', '/pins', async c => {
    const u = person(c), f = await form(c)
    await setPin(u, f.get('item') ?? '', f.get('on') === '1')
    // 弹出的框里挑的，只把那一列重画一遍送回去
    if (c.req.headers.accept?.includes('application/json')) return send(c, 200, railList((await railOf(u)).rail, f.get('at') ?? '', await signsOf(u)).s, 'text/html; charset=utf-8', { 'cache-control': 'private, no-store' })
    said(c, f.get('on') === '1' ? await saysOf(f.get('item') ?? '') : '从左边拿下来了。'); redirect(c, back(c, '/pins'))
  })
  r.on('POST', '/pins/order', async c => { await orderPins(person(c), ((await form(c)).get('items') ?? '').split(',').slice(0, 60)); send(c, 204, '') })
}
