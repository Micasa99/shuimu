// 挑战赛的两套导览图版共享活动、问题和账号。页面不另存一份投稿。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from '../core.ts'
import { ROOT } from '../db.ts'
import { plates } from '../chronicle-data.ts'
import { MIME, redirect, send, serveFile, type Router } from '../http.ts'
import { qrcode } from '../parts.ts'
import { html, raw } from '../render.ts'
import { page } from '../shell.ts'

export const challengeId = 'ai4s-2027'
const at = `/activities/${challengeId}`
// 院系的短名和征题图版的编号由同一份样例关联。不要把邀请口令写进可转发的海报。
const ideas: {unit:string; id:string}[] = JSON.parse(readFileSync(join(ROOT, 'seeds/ideas.json'), 'utf8'))
const units = new Map(ideas.map(i => [i.unit,i.id]))
export function invitation(unit = '', cards = false) {
  const id = units.get(unit)
  return '/challenge/atlas' + (id ? '?u=' + id : '') + (cards ? '#units' : '')
}
export const contestLinks = () => html`<nav class="edition-links" aria-label="挑战赛导览"><a href="${at}">比赛首页</a><a href="/challenge/">挑战赛征题</a><a href="/challenge/questions">问题广场</a><a href="${at}?tab=call">征题邀请</a><a href="/challenge/atlas#units">院系题卡与海报</a><a href="${at}/midterm">中期说明</a></nav>`

export function editionRoutes(r: Router) {
  r.on('GET', '/challenge', c => redirect(c, '/challenge/tracks'))
  r.on('GET', '/challenge/entry.svg', c => {
    const unit = c.url.searchParams.get('u')
    const to = unit && /^\d{3}$/.test(unit) ? `/challenge/atlas?u=${unit}` : '/challenge/tracks'
    const code = qrcode(c.origin + to, 360).s.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')
    send(c, 200, code, MIME.svg, { 'cache-control': 'private, no-store' })
  })
  r.on('GET', '/challenge/*', c => {
    const path = c.p.rest
    if (path === 'tracks' || path === 'atlas') {
      const file = path === 'tracks' ? 'landing-2.html' : 'landing.html'
      return serveFile(c, join(ROOT, 'public/challenge', file), MIME.html, 0, undefined, {
        'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
        'referrer-policy': 'same-origin'
      })
    }
    if (!/^(?:(?:assets|fonts)\/)?[\w-]+\.(?:js|css|jpg|png|svg|woff2)$/.test(path)) return fail(404, 'Not found.')
    return serveFile(c, join(ROOT, 'public/challenge', path), MIME[path.split('.').pop()!], 3600)
  })
  r.on('GET', '/chronicle', c => {
    const n = Number(c.url.searchParams.get('plate')), current = plates.find(x => x.i === n) ?? plates[14]
    const index = plates.indexOf(current)
    return page(c, { title: '科学发现年表', nav: 'activities', scripts: ['chronicle.js'], body: html`<div class="wrap chronicle">
      <div class="crumb"><a href="${at}">首届科学智能开放挑战赛</a> / 图版</div>
      <div class="head"><div class="grow"><h1>科学发现年表</h1></div><a class="btn primary" href="/problems/new">提出一个问题</a></div>
      <article class="plate-reader"><figure><img src="/static/edition/chronicle/${current.file}" alt="${current.zh}"></figure>
      <div><p class="plate-meta">图版 ${current.n}　/　${current.year} 年</p><h2>${current.q}</h2><p>${current.a}</p>
      <p class="plate-label">${current.zh}<br>${current.manner_zh}</p><small>${current.credit} · ${current.licence}</small>
      <nav aria-label="翻页">${([-1, 1] as const).map(d => html`<a class="btn" rel="${d < 0 ? 'prev' : 'next'}" href="?plate=${plates[(index+d+plates.length)%plates.length].i}">${d < 0 ? '← 上一幅' : '下一幅 →'}</a>`)}</nav></div></article>
      <nav class="time-strip" aria-label="所有图版">${plates.map(x => html`<a href="?plate=${x.i}" title="${x.short}"${x.i === current.i ? raw(' aria-current="page"') : ''}><img src="/static/edition/chronicle/${x.file}" alt="${x.short}" loading="lazy"><span>${x.year}</span></a>`)}</nav>
      <div class="bar"><a class="more" href="/challenge/tracks">看挑战赛四条赛道 →</a><a class="more" href="/problems">逛科学问题 →</a></div></div>` })
  })
  r.on('GET', at + '/midterm', c => page(c, { title: '中期说明', nav: 'activities', private: true, scripts: ['midterm.js'], body: html`<div class="wrap mid midterm">
    <div class="crumb noprint"><a href="${at}">首届科学智能开放挑战赛</a> / 中期说明</div>
    <header><div><p class="meta">水木研智 · 首届科学智能开放挑战赛</p><h1>中期说明</h1></div><img width="80" height="80" src="/static/challenge/assets/ld-moon-1.png" alt=""></header>
    <p class="meta noprint">按一页 A4 整理进度。草稿仅保存在当前浏览器，打印前请核对预览。此处不向评委提交。</p>
    <form data-midterm>${['赛题与队伍', '目前的结论', '数据、方法与检验结果', '团队与智能体分工', '下一步和需要的帮助'].map((t,i) => html`<label class="f">${t}<textarea name="item${i}" rows="${i ? 3 : 1}" maxlength="${i ? 220 : 70}"></textarea><span class="print-value"></span></label>`)}
      <div class="acts noprint"><button type="button" class="btn primary" data-print disabled>打印或存为 PDF</button><span class="meta" role="status"></span></div></form></div>` }))
}
