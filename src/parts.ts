// 几页共用的小件：组织的标志、一排头像、「接下来做什么」、交给智能体的一段话、二维码。
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './db.ts'
import { qr } from './qr.ts'
import { avatar, html, icon, oneOf, raw, type Html } from './render.ts'
import type { Shown } from './people.ts'
import { COVERS, coverSrc, official, type Space } from './spaces.ts'

// 头像：负责人传的最先；没传的，有真的标志就用真的（public/marks/<短名>.*），项目用它的图，都没有就写名称的头一个字
const MARKS = new Map(readdirSync(join(ROOT, 'public/marks')).filter(f => f !== 'campus-photo.webp').map(f => [f.replace(/\.\w+$/, ''), `/static/marks/${f}`]))
export const markSrc = (name: string) => MARKS.get(name.toLowerCase())
export function mark(s: Pick<Space, 'name' | 'title' | 'kind' | 'cover' | 'mark'>, size: number) {
  const own = s.mark || (s.kind === 'project' ? s.cover : ''), src = own || markSrc(s.name)
  if (src) return html`<img class="mk ${own ? 'pic' : 'real'}" src="${src}" width="${size}" height="${size}" alt="" loading="lazy">`
  return html`<i class="mk han" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .5)}px" aria-hidden="true">${[...s.title][0] ?? ''}</i>`
}
// 封面：负责人传的或挑的；没有的话，学校用老图书馆，其余按名字从校园照片里定一张，新建的团队也不会是空的
export const coverOf = (s: Pick<Space, 'name' | 'kind' | 'cover'>) => s.cover || coverSrc(s.kind === 'school' ? 'library' : oneOf(s.name, Object.keys(COVERS).filter(k => k !== 'library')))
export const faces = (logins: string[], shown: Shown, o: { max?: number; size?: number } = {}) => logins.length === 0 ? '' : html`<span class="avs">${logins.slice(0, o.max ?? 5).map(n => html`<a href="/${n}" title="${shown(n)}">${avatar(n, o.size ?? 26)}</a>`)}</span>`
export const unchecked = (s: Space) => (s.org_id && official(s) && !s.certified_at ? html`<span class="tag warn" title="能正常使用；名称等本院系的负责人或校级管理员核对">名称待核对</span>` : '')

// 一个地方里各页共用的页头。侧栏开着时，地方的名字和栏目都在侧栏里，这里只写这一页叫什么；收起来、手机上和来访的人，看到的是名字和栏目。
// back：正文是其中一项的页面，标题在正文里，这里只要一个回去的链接。quiet：正文自己有一句大的开头
export const pageTop = (o: { place: unknown; tabs: unknown; title: string; back?: string; quiet?: boolean; acts?: unknown }) => html`<header class="in-top${o.quiet ? ' quiet' : ''}"><div class="in-place">${o.place}</div>${o.acts ? html`<div class="acts">${o.acts}</div>` : ''}${o.tabs}
  ${o.back ? html`<a class="act in-back" href="${o.back}">${icon('arrow-left', '', 15)}${o.title}</a>` : html`<h1>${o.title}</h1>`}</header>`
// 走到哪一步了：上面是图，下面是数字。图默认是一条分段的进度，每段多长照数目来；也可以换成一点一个的点阵
export const meter = (list: [label: string, n: number, href?: string][], graph: unknown = html`<div class="meter-bar" aria-hidden="true">${list.map(([, n], i) => (n ? html`<i class="m${i}" style="flex-grow:${n}"></i>` : ''))}</div>`) => html`<div class="meter">${graph}<dl>${list.map(([l, n, href], i) => html`<div class="m${i}"><dd>${href && n ? html`<a href="${href}">${n}</a>` : n}</dd><dt>${l}</dt></div>`)}</dl></div>`
// 这周和下周：今天圈起来，有事的日子下面有一个点
export function fortnight(at: number[]) {
  const day = (t: number) => Math.floor((t + 8 * 3_600_000) / 864e5), now = day(Date.now()), monday = now - (now + 3) % 7, busy = new Set(at.map(day))
  return html`<div class="fortnight" aria-hidden="true">${[...'一二三四五六日'].map(x => html`<small>${x}</small>`)}${Array.from({ length: 14 }, (_, i) => monday + i).map(d => html`<i class="${[d < now && 'past', d === now && 'now', busy.has(d) && 'busy'].filter(Boolean).join(' ')}">${new Date(d * 864e5).getUTCDate()}</i>`)}</div>`
}
// 同一个检验量出来的几档结果，从差到好：一条一档，长短照数值来，最后一条是现在最好的
export type Rung = { who: string; score: number; mine?: boolean }
export const ladder = (metric: { name: string; better: 'lower' | 'higher' }, list: Rung[]) => { const max = Math.max(...list.map(x => x.score)) || 1; return html`<figure class="ladder"><figcaption>${metric.name}，${metric.better === 'lower' ? '越小越好' : '越大越好'}</figcaption>${list.map((x, i) => html`<div${i === list.length - 1 ? raw(' class="peak"') : ''}><span>${x.who}</span><i style="--w:${Math.max(0, x.score / max).toFixed(3)}"></i><b>${x.score}</b></div>`)}</figure>` }
// 一个日子和那天的事
export const dated = (at: number, href: string, title: string, sub: unknown) => { const d = new Date(at + 8 * 3_600_000); return html`<a class="dated" href="${href}"><span class="date"><b>${d.getUTCDate()}</b><small>${d.getUTCMonth() + 1} 月</small></span><span class="grow"><b class="clip2">${title}</b><small>${sub}</small></span></a>` }

// 接下来做什么：每一步按真实记录打勾，做完的收成一行，第一件没做的摆在眼前
export type Step = { done: boolean; title: string; text: unknown; act?: unknown }
export function steps(title: string, list: Step[], o: { note?: unknown } = {}): Html {
  const now = list.findIndex(s => !s.done)
  return html`<section class="steps"><header><h2>${title}</h2>${o.note ?? html`<span class="meta">${list.filter(s => s.done).length} / ${list.length}</span>`}</header>${list.map((s, i) => html`<div class="step${s.done ? ' done' : i === now ? ' now' : ''}"><span class="no">${s.done ? icon('check', '', 14) : i + 1}</span><div class="grow"><b>${s.title}</b><p>${s.text}</p></div>${!s.done && s.act ? html`<div class="acts">${s.act}</div>` : ''}</div>`)}</section>`
}

// 交给智能体：一段能直接粘贴的话，写清在哪、做什么、做到哪一步停。谁的智能体都行，不用先装什么。
export const toAgent = (o: { title?: string; prompt: string; hint?: unknown }) => html`<div class="ask"><h3>${o.title ?? '交给我的智能体'}</h3><p class="meta">${o.hint ?? '复制下面这段话，粘贴给 Claude Code、Codex 等任何能联网的智能体。'}</p>
  <div class="copybox" style="margin-top:10px"><pre>${o.prompt}</pre><footer><button class="btn sm primary" type="button" data-copy="${o.prompt}">${icon('copy', '', 15)}复制</button><a class="act" href="/connect">还没接入？</a></footer></div></div>`

// 一张题卡，照印出来的样子：纸、图版、三道线、署名。写题时线跟着写完的部分一道道印上去（cuts）。存成图片时 question.js 照同一份比例画。
export const paperCard = (o: { art: string; depth?: string; stage?: string; no?: string; field?: string; title: string; by?: string; code?: unknown; cuts?: boolean[] }) => html`<figure class="paper" style="--n:${Math.max(12, [...o.title].length)}">
  <div class="paper-art" data-stage="${o.stage ?? 'done'}"><img src="${o.art}" data-depth="${o.depth}" alt=""><canvas aria-hidden="true"></canvas></div>
  <figcaption><p class="paper-top"><b>XVIII</b>${o.no ? html`<small>NO. ${o.no}</small>` : ''}<span>${o.field}</span></p><h2>${o.title}</h2><p class="paper-cuts" aria-hidden="true">${[0, 1, 2].map(i => html`<i${o.cuts?.[i] ?? true ? raw(' class="cut"') : ''}></i>`)}</p>
    <div class="paper-foot"><p class="paper-by">${o.by}</p><img src="/static/challenge/assets/lockup-tsinghua.svg" alt="">${o.code ? html`<span>扫码读题</span>${o.code}` : ''}</div></figcaption></figure>`

export function qrcode(text: string, size = 160) {
  const { size: n, rows } = qr(text)
  return html`<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" width="${size}" height="${size}" role="img" aria-label="二维码" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path fill="#201e23" d="${raw(rows.flatMap((r, y) => [...r].flatMap((on, x) => (on === '1' ? [`M${x} ${y}h1v1h-1z`] : []))).join(''))}"/></svg>`
}
// words：复制走的是整段话。微信里只看到一条链接，收到的人不敢点
export const linkBox = (url: string, words = '') => html`<div class="linkbox"><span>${url.replace(/^https?:\/\//, '')}</span><button class="btn sm" type="button" data-copy="${words || url}">${icon('copy', '', 14)}${words ? '复制整段话' : '复制'}</button></div>`
