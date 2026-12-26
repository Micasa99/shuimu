// 写题的三页：写（三段并排切换）、草稿的全文、送去征集前的署名。
// 栏目照《先导赛题目提交表》V5-2，定义在 public/writing/form.js，网页脚本（write.js）用同一份：三段是表里的二至五，署名是一、六、七。
import { example } from '../../public/writing/example.js'
import { asked, compose, errorOf, fields as COLUMNS, full, labels, limits, many, options, recall, sections, signature, store, written } from '../../public/writing/form.js'
import * as account from '../account.ts'
import type { User } from '../core.ts'
import { formOf, type Contest } from '../contests.ts'
import { draftFiles, type Kept, type Part } from '../draft-files.ts'
import { seg, type Ctx } from '../http.ts'
import { FIELDS, problemById, readsProblem, type Fields, type Problem } from '../library.ts'
import { paperCard, toAgent } from '../parts.ts'
import { affiliationsOf, shownNames, UNITS, unitName, unitSelect } from '../people.ts'
import { ago, flash, html, icon, markdown, raw } from '../render.ts'
import { page } from '../shell.ts'
import { mine } from '../spaces.ts'
import { cameBy } from './call.ts'

type Column = { key: string; rows?: number; line?: boolean; pick?: string; hint?: string; note?: string; type?: string; auto?: string; list?: string }
type Values = Record<string, string | string[] | undefined>
type Section = { key: Part; heading: string; attach: string; fields: Column[] }
const LABEL = labels as Record<string, string>, OPTION = options as Record<string, string[]>, LIMIT = limits as Record<string, number>, PARTS = sections as unknown as Section[], GROUPS = signature as { heading?: string; note?: string; fields: Column[] }[]
const list = (v: string | string[] | undefined) => (v === undefined ? [] : [v].flat())
const size = (n: number) => (n < 1048576 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)
const personOf = (c: Ctx) => (c.user?.kind === 'human' && !c.viaToken ? c.user : null)

// 表单里分栏填的，合成平台存的四栏。接口和旧表单直接给四栏的照旧
export function fieldsIn(f: URLSearchParams): Fields {
  const got = Object.fromEntries([...FIELDS, 'org'].filter(k => f.has(k)).map(k => [k, f.get(k)!])) as Fields
  if (got.title) got.title = got.title.replace(/\s+/g, ' ')
  if (!f.has('f-problem')) return got
  return { ...got, ...store(Object.fromEntries(COLUMNS.flatMap(x => [...(x.rows ? [[x.key, f.get(`f-${x.key}`) ?? '']] : []), ...(x.pick ? [[x.pick, picked(f, 'f-', x.pick)]] : [])]))) }
}
const picked = (f: URLSearchParams, at: string, k: string) => { const on = f.getAll(at + k).filter(x => OPTION[k].includes(x)); return many.includes(k) ? on : on[0] ?? '' }
const valuesOf = (p: Pick<Fields, 'question' | 'background' | 'materials' | 'verify' | 'field'>): Values => ({ ...recall(p), domain: p.field })

// 一栏一行：左边是栏名和说明，右边是填的内容，和 Word 表的两列一致
function row(x: Column, v: Values, at: string, name = at + x.key, bad = '') {
  const id = at + x.key, about = html`id="${id}" name="${name}"${x.hint ? html` aria-describedby="${id}-hint"` : ''}${bad ? raw(' aria-invalid="true"') : ''}`
  const box = x.rows ? html`<textarea ${about} rows="${x.rows}" style="--rows:${x.rows}">${v[x.key]}</textarea><p class="w-count" data-count="${x.key}"></p>`
    : x.line ? html`<input ${about} type="${x.type ?? 'text'}" value="${v[x.key]}" maxlength="${LIMIT[x.key]}" autocomplete="${x.auto ?? 'off'}" enterkeyhint="next"${x.list ? html` list="${x.list}"` : ''}>` : ''
  const said = html`${LABEL[x.key]}${x.note ? html` <small>${x.note}</small>` : ''}`
  return html`<div class="w-row" data-row="${x.key}">${box ? html`<label for="${id}">${said}</label>` : html`<b>${said}</b>`}${x.hint ? html`<p class="w-hint" id="${id}-hint">${x.hint}</p>` : ''}<div class="w-val">
    ${x.pick ? html`<div class="w-chips" role="group" aria-label="${LABEL[x.pick]}">${OPTION[x.pick].map(o => html`<label><input type="${many.includes(x.pick!) ? 'checkbox' : 'radio'}" name="${at}${x.pick}" value="${o}"${list(v[x.pick!]).includes(o) ? raw(' checked') : ''}>${o}</label>`)}</div>` : ''}${box}${bad ? html`<p class="w-bad" role="alert">${bad}</p>` : ''}</div></div>`
}
const fileHref = (id: string, x: Kept) => `/problems/${id}/files/${x.part}/${seg(x.name)}`
// 月亮跟着写：标题和三段都有了，才是一轮完整的月亮
const cardOf = (v: Values, title: string, by: string) => { const cuts = PARTS.map(s => written(s, v))
  return html`<div class="w-card" data-card>${paperCard({ art: `/static/challenge/assets/ld-moon-${1 + (title ? 1 : 0) + cuts.filter(Boolean).length}.png`, field: String(v.domain ?? ''), title: title || '留给下一次发现', by: by || '你的署名', cuts })}</div>` }
const kicker = (a: string, b: string) => html`<p class="w-kicker">${a}<i></i><span>${b}</span></p>`

const TOOLS: [kind: string, title: string, face: unknown][] = [['heading', '小标题', html`H<sub>2</sub>`], ['bold', '加粗 ⌘B', html`<b>B</b>`], ['italic', '斜体 ⌘I', html`<em>I</em>`], ['bullet', '列表', raw('<svg class="ic" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.7M3 12h.7M3 18h.7"/></svg>')],
  ['link', '链接 ⌘K', icon('link', '', 18)], ['math', '公式，用 LaTeX 写', icon('sigma', '', 18)], ['code', '代码', raw('<svg class="ic" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>')]]
const sample = { ...example, ...Object.fromEntries(sections.map(s => [s.key, compose(s, example)])) }

export async function editor(c: Ctx, p: Problem | null, f: Fields & { dept?: string } = {}, why = '', status = 200) {
  const u = personOf(c), q = c.url.searchParams, from = p ? null : await cameBy(c), candidate = !p && q.get('idea') ? await problemById(q.get('idea')!) : undefined
  const idea = candidate?.state === 'idea' ? candidate : undefined, invited = !p && q.get('from') === 'challenge', dept = f.dept || q.get('dept') || ''
  const suggested = invited && /^\d{3}$/.test(dept) ? await problemById(dept) : undefined
  const start: Fields = { title: invited ? (q.get('title') || '').trim() : '', unit: suggested && suggested.state !== 'draft' && await readsProblem(c.user, suggested) ? suggested.unit : '' }
  const [orgs, units, files, shown] = await Promise.all([u ? mine(u, "s.kind IN ('unit', 'team')") : [], u ? affiliationsOf(u.id) : [], p ? draftFiles(p.id) : [], shownNames([p?.asker ?? u?.name])]), get = (k: (typeof FIELDS)[number]) => f[k] ?? p?.[k] ?? idea?.[k] ?? start[k] ?? ''
  const org = f.org ?? p?.org ?? q.get('org') ?? '', unit = get('unit') || (from?.space.kind === 'unit' ? from.space.unit : '') || units[0]?.unit || '', title = get('title') === '未命名的问题' ? '' : get('title')
  const v = valuesOf({ question: get('question'), background: get('background'), materials: get('materials'), verify: get('verify'), field: get('field') }), name = u ? shown(p?.asker ?? u.name) : '', by = [name, unitName(unit)].filter(Boolean).join('　·　')
  await page(c, { title: p ? `修改：${p.title}` : '提出一个科学问题', nav: 'problems', status, private: true, noStore: true, scripts: ['writing/write.js'], body: html`<div class="wrap writing-page"><noscript><style>.w-part[hidden]{display:block}.w-tabs{display:none}</style></noscript>
    ${from ? html`<div class="note">${icon('megaphone', '', 17)}<span><b>${from.space.title}</b>正在征集科学问题。写完可以先存着，也可以直接开放${from.contest ? `，还能同时参加「${from.contest.title}」` : ''}。</span></div>` : ''}${why ? flash(why, 'error') : ''}
    <form class="writing" method="post" enctype="multipart/form-data" action="${p ? `/problems/${p.id}/edit` : '/problems/new'}" data-draft="${p?.id ?? 'new'}" data-at="${p?.updated_at ?? 0}"${u ? raw(' data-in') : ''} data-name="${name}"><input type="hidden" name="base" value="${p?.updated_at}">${idea ? html`<input type="hidden" name="idea" value="${idea.id}">` : ''}
      <div class="w-doc"><header class="w-top">${invited || from?.contest ? kicker('征题', '先导赛题目提交表') : kicker('科学问题', p ? '修改题面' : '写一道新的')}
          <label class="w-word" data-word hidden>${icon('upload', '', 16)}导入 Word 提交表<input type="file" accept=".docx" data-import></label>
          <details class="menu" data-kept><summary class="w-word">${icon('file-text', '', 16)}<span data-saved aria-live="polite">${p ? html`${ago(p.updated_at)}保存` : '本机草稿'}</span></summary><div class="menu-pop w-kept"><p>${u ? '停笔两秒就存到站上，只有一起写的人看得到。' : '写的内容存在这台设备上，不用先登录。'}</p><div data-others></div><button class="act" type="button" data-clear hidden>${icon('trash', '', 14)}清空这一份</button></div></details></header>
        <textarea class="w-title" name="title" rows="1" maxlength="${limits.title}" placeholder="写下你的科学问题" aria-label="题目名称" enterkeyhint="next" autocomplete="off">${title}</textarea>
        <details class="w-by"><summary><span data-by>${by || '署名在提交前再填'}</span><b>${by ? '修改署名' : '现在填写'}</b></summary><div><label class="f">所在院系${unitSelect(unit, { empty: '不属于哪个院系' })}</label>
          ${orgs.length ? html`<label class="f">以谁的名义<select name="org"><option value="">我自己</option>${orgs.map(o => html`<option value="${o.name}"${o.name === org ? raw(' selected') : ''}>${o.title}</option>`)}</select></label><p class="meta">选团队，组里的人能一起改。用组织的名义要它的负责人点头，点头之前先署你的名字。</p>` : u ? '' : html`<p class="meta">姓名取自你的账号，登录以后就有了。</p>`}</div></details>
        <div class="w-bar"><div class="w-tabs" role="tablist" aria-label="题目的三个部分">${PARTS.map((s, i) => html`<a id="tab-${s.key}" href="#part-${s.key}" role="tab" aria-controls="part-${s.key}" aria-selected="${String(!i)}"${written(s, v) ? raw(' class="done"') : ''}><span>0${i + 1}</span>${icon('check', '', 18)}${s.heading}</a>`)}</div>
          <div class="w-tools" role="group" aria-label="文字格式" hidden>${TOOLS.map(([kind, t, face]) => html`<button type="button" data-format="${kind}" title="${t}" aria-label="${t.split(' ')[0]}">${face}</button>`)}<button type="button" class="w-tool" data-example aria-expanded="false">${icon('book-open', '', 18)}<span>示例</span></button><button type="button" class="w-tool" data-read aria-pressed="false">${icon('eye', '', 18)}<span>预览</span></button></div></div>
        <p class="w-note" role="status" popover="manual" data-note></p>
        ${PARTS.map((s, i) => html`<section class="w-part" id="part-${s.key}" role="tabpanel" aria-labelledby="tab-${s.key}" data-key="${s.key}"${i ? raw(' hidden') : ''}><div class="w-rows">${s.fields.map(x => row(x, v, 'f-', x.key === 'domain' ? 'field' : undefined))}</div><div class="w-read markdown-body" hidden></div>
          <div class="w-row"><b>附件</b><p class="w-hint">${s.attach}${u ? html`<span class="w-drag" hidden>，可以直接拖进来</span>` : ''}</p><div class="w-val"><div data-files="${s.key}">${files.filter(x => x.part === s.key).map(x => html`<div class="w-file"><a href="${fileHref(p!.id, x)}">${x.name}</a><small>${size(x.size)}</small><button name="drop" value="${x.part}/${x.name}" title="移除" aria-label="移除 ${x.name}">${icon('x', '', 16)}</button></div>`)}</div>
            ${u ? html`<label class="w-pick">${icon('paperclip', '', 16)}添加附件<input type="file" multiple name="file-${s.key}" aria-label="添加${s.heading}附件"></label>` : html`<a class="w-pick" href="/login?next=${encodeURIComponent('/problems/new?resume=edit')}">${icon('paperclip', '', 16)}登录后添加附件</a>`}</div></div></section>`)}
        <footer class="w-end"><button class="act" type="button" data-zip hidden>${icon('download', '', 15)}下载材料包</button><button class="act w-peek" type="button" data-read hidden>${icon('eye', '', 17)}<span>预览</span></button><button class="btn lg" type="button" data-next hidden><span></span>${icon('arrow-right', '', 17)}</button><button class="btn primary lg w-go">预览并提交${icon('arrow-right', '', 17)}</button></footer>
        <p class="meta">开放之前，正文和附件只有一起写的人看得到。请勿写入密钥、个人隐私或未获授权的材料。</p></div>
      <aside class="w-side">${cardOf(v, title, by)}
        <section class="w-eg" aria-label="填写示例" hidden><header><h2></h2><button type="button" data-example aria-label="收起示例">${icon('x', '', 18)}</button></header>${PARTS.map(s => html`<div class="markdown-body" data-eg="${s.key}" data-title="${s.heading}示例" hidden><p><b>${example.title}</b></p>${markdown(full(s, sample))}</div>`)}<p class="meta">虚构的样例，数字仅供说明。</p></section>
        <button class="btn primary lg full">预览并提交${icon('arrow-right', '', 17)}</button><p class="meta" data-left role="status">${p ? '' : '先写一句问题'}</p>
        <details class="w-agent"><summary class="act">${icon('agent', '', 16)}让智能体帮忙写</summary>${toAgent({ title: '交给我的智能体', hint: '它会先查已有的研究，把每一部分写成草稿，由你来改。', prompt: agentPrompt(c, p) })}</details></aside></form></div>` })
}
export const agentPrompt = (c: Ctx, p: Problem | null) => p ? `请帮我完善一道科学问题的草稿。
先读 ${c.origin}/skill.md 接入，再读 ${c.origin}/api/problems/${p.id}。
1. 查这个方向已有的研究，把 background（目前知道什么）写实，每条给出处和链接，没核对过的写「未核对」。
2. 检查 verify（怎样算有进展）：别人能不能照着判断对错？补一个对的例子和一个看着像对其实不对的例子。
3. 用 PATCH ${c.origin}/api/problems/${p.id} 存回草稿，字段是 title、question、background、materials、verify，带上读到的 updated_at。小标题用三级（###），原有的小标题和「- 检验方式　…」这样的行请留着。
只改草稿，不要开放，也不要替我送去比赛。写完告诉我改了什么、还有什么拿不准。`
  : `我想在水木研智（${c.origin}）提出一道科学问题。请先问我三件事：要弄明白什么、现在知道什么、怎样算有进展。
然后查这个方向已有的研究，把「目前知道什么」写实，每条给出处，没核对过的写「未核对」。
最后读 ${c.origin}/skill.md 接入，用 POST ${c.origin}/api/problems 存成草稿（title、question、background、materials、verify），把地址给我，由我来改和开放。`

// 草稿的全文：三段照开放以后的样子排出来，没写的栏说一声，从那里接着写
export const gapsOf = (v: Values, s: Section) => s.fields.filter(x => !written({ fields: [x] }, v))
export function draftText(p: Problem, files: Kept[], edit: boolean) {
  const v = valuesOf(p), here = `/problems/${p.id}`, text: Record<Part, string> = { problem: [p.question, p.background].filter(Boolean).join('\n\n'), context: p.materials, checks: p.verify }
  return PARTS.map((s, i) => { const gaps = gapsOf(v, s), mine = files.filter(x => x.part === s.key)
    return html`<section class="w-full" id="${s.key}"><h2><span>0${i + 1}</span>${s.heading}${edit && text[s.key] ? html`<a class="act" href="${here}/edit#part-${s.key}">修改</a>` : ''}</h2>${markdown(text[s.key])}
      ${mine.map(x => html`<div class="w-file"><a href="${fileHref(p.id, x)}">${icon('paperclip', '', 15)}${x.name}</a><small>${size(x.size)}</small></div>`)}
      ${edit && gaps.length ? html`<p class="w-gap">还没写${gaps.map(x => LABEL[x.key]).join('、')}<a class="act" href="${here}/edit#f-${gaps[0].key}">去写</a></p>` : ''}</section>` })
}

// ---- 署名：提交表的一、六、七。只跟着这一次报名走，提出的人和主办方看得到 --------------------------------
export const signs = GROUPS.flatMap(g => g.fields)
export const signedIn = (f: URLSearchParams): Values => { const v = Object.fromEntries(signs.flatMap(x => [...(x.line ? [[x.key, (f.get(`s-${x.key}`) ?? '').replace(/\s+/g, ' ').trim()]] : []), ...(x.pick ? [[x.pick, picked(f, 's-', x.pick)]] : [])])) as Values, ask = asked(v) as Record<string, boolean>
  return Object.fromEntries(Object.entries(v).filter(([k]) => ask[k] !== false)) }
export const wrongs = (v: Values) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, errorOf(k, x ?? '')]).filter(([, e]) => e)) as Record<string, string>
export const signRows = (v: Values) => signs.flatMap(x => (list(v[x.key]).filter(Boolean).length ? [[LABEL[x.key], list(v[x.key]).join('、')] as [string, string]] : []))
export async function signPage(c: Ctx, u: User, p: Problem, x: Contest, given: Values | null = null, why = '', status = 200) {
  const [was, units, address, shown] = await Promise.all([formOf(x, p), affiliationsOf(u.id), account.addressOf(u), shownNames([u.name])])
  const v: Values = given ?? was ?? { contact: shown(u.name), department: unitName(p.unit || units[0]?.unit || ''), email: address ?? '' }, bad = given ? wrongs(given) : {}, body = valuesOf(p), gaps = PARTS.flatMap(s => gapsOf(body, s)), here = `/problems/${p.id}`
  await page(c, { title: '给这道题署名', nav: 'problems', status, private: true, noStore: true, scripts: ['writing/sign.js'], body: html`<div class="wrap writing-page">${why ? flash(why, 'error') : ''}
    <form class="writing" method="post" action="${here}/send" data-sign novalidate><input type="hidden" name="contest" value="${x.id}"><input type="hidden" name="signed" value="1">
      <div class="w-doc w-sign"><header class="w-top">${kicker('征题', x.title)}<a class="w-word" href="${here}">${icon('arrow-left', '', 16)}回到草稿</a></header><h1>给这道题署名</h1>
        <p class="sub">这一页只交给组委会，题面和公开的页面上都不出现。署名与冠名不影响遴选。</p>
        <datalist id="departments">${UNITS.map(y => html`<option value="${y.name}">`)}</datalist>
        ${GROUPS.map(g => html`<div class="w-group">${g.heading ? html`<h2>${g.heading}${g.note ? html` <small>${g.note}</small>` : ''}</h2>` : ''}${g.fields.map(y => row(y.key === 'open' ? { ...y, hint: '组委会介绍这道题时怎样写你。平台上显示的是你账号里的名字，可以在设置里改' } : y, v, 's-', undefined, bad[y.key]))}</div>`)}
        <p class="meta">受邀人同意后，组委会确认委员名单。联系方式仅供赛事联络。</p></div>
      <aside class="w-side">${cardOf(body, p.title, [shown(p.asker), unitName(p.unit)].filter(Boolean).join('　·　'))}
        ${gaps.length ? html`<p class="w-gap">提交表里还有 ${gaps.length} 栏没写：${gaps.map(g => LABEL[g.key]).join('、')}<a class="act" href="${here}/edit#f-${gaps[0].key}">去写</a></p>` : ''}
        <button class="btn primary lg full"${gaps.length ? raw(' disabled') : ''}>${was ? '改好，重新送去' : '送去参加'}${icon('arrow-right', '', 17)}</button><p class="meta">主办方会看到这份草稿和附件。选没选上都会告诉你，没选上的照样可以开放。</p></aside></form></div>` })
}
