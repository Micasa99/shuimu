// 科学问题：目录、写草稿、开放。开放以后的每一页在 repo.ts（/open/<短名>）。
import { ENDPOINTS } from '#forge/api.ts'
import * as core from '../core.ts'
import { fail, HttpError, type User } from '../core.ts'
import { all, run } from '../db.ts'
import { contestById, contests, dates, isOpen, SENT, sendingsOf, sendProblem, unsend } from '../contests.ts'
import { DIRS, draftFile, draftFiles, dropFile, keepFiles, type Part } from '../draft-files.ts'
import { LIBRARY } from '../house.ts'
import { form, json, redirect, send, sendJson, type Ctx, type Router } from '../http.ts'
import { answerName, asks, changeOpen, draftFrom, dropDraft, FIELDS, followProblem, followsProblem, hrefOf, isOpen as opened, KINDS, missing, openDraft, penOf, picture, problemById, problemsFor, readsProblem, saveDraft, sayOf, takePen, writersOf, writesProblem, type Fields, type Problem } from '../library.ts'
import { linkBox, toAgent } from '../parts.ts'
import { isCampus, person, SCHOOLS, shownNames, unitName, unitOf } from '../people.ts'
import { avatar, blankslate, flash, html, icon, markdown, pager, raw } from '../render.ts'
import { page, said } from '../shell.ts'
import { mayShelve, shelve } from '../spaces.ts'
import { cameBy } from './call.ts'
import { collection, estimates } from './collection.ts'
import { back, probRows } from './orgs.ts'
import { remind } from './pins.ts'
import { opening } from './problem.ts'
import { crumbOf, multi, STILL, type Upload } from './repo.ts'
import { agentPrompt, draftText, editor, fieldsIn, signedIn, signPage, wrongs } from './writing.ts'
import { or } from './account.ts'

// ---- 目录 --------------------------------------------------------------------------
const PER = 30
async function directory(c: Ctx) {
  const q = c.url.searchParams, u = c.user, words = (q.get('q') ?? '').trim().slice(0, 60), school = SCHOOLS.find(([s]) => s === q.get('school')), kind = KINDS.includes(q.get('kind') ?? '') ? q.get('kind')! : ''
  const show = q.get('show') === 'idea' ? 'idea' : 'open', n = Math.max(1, Math.trunc(Number(q.get('p')) || 1)), sort = q.get('sort') === 'new' ? 'new' : 'active'
  const cond: string[] = [], params: (string | number)[] = []
  if (words) { cond.push('(p.title ILIKE ? OR p.question ILIKE ? OR p.field ILIKE ?)'); params.push(...Array(3).fill(`%${words}%`)) }
  if (school) { cond.push(`p.unit IN (${school[1].map(() => '?').join()})`); params.push(...school[1].map(x => x.id)) }
  const base = [...cond], bp = [...params]
  if (kind) { cond.push('p.kind = ?'); params.push(kind) }
  const state = show === 'idea' ? "p.state = 'idea'" : "p.state IN ('open', 'closed')", where = [state, ...cond].join(' AND ')
  const { readable } = await import('../library.ts'), [seen, sp] = await readable(u)
  const count = async (w: string, p: (string | number)[]) => Number((await all<{ n: number }>(`SELECT COUNT(*) AS n FROM problems p WHERE ${seen} AND ${w}`, ...sp, ...p))[0].n)
  const [list, total, open, ideas, kinds, schools] = await Promise.all([
    problemsFor(u, `${where} ORDER BY ${show === 'idea' ? 'p.id' : `p.state = 'open' DESC, ${sort === 'new' ? 'p.opened_at DESC' : '(SELECT MAX(e.id) FROM events e WHERE e.repo_id = p.repo_id) DESC NULLS LAST'}`} LIMIT ${PER} OFFSET ${(n - 1) * PER}`, ...params),
    count(where, params), count(["p.state IN ('open', 'closed')", ...base].join(' AND '), bp), count(["p.state = 'idea'", ...base].join(' AND '), bp),
    all<{ kind: string; n: number }>(`SELECT p.kind, COUNT(*) AS n FROM problems p WHERE ${seen} AND ${[state, ...base].join(' AND ')} AND p.kind <> '' GROUP BY p.kind`, ...sp, ...bp),
    all<{ unit: string; n: number }>(`SELECT p.unit, COUNT(*) AS n FROM problems p WHERE ${seen} AND ${state} AND p.unit <> '' GROUP BY p.unit`, ...sp)])
  const bySchool = new Map<string, number>(), href = (o: Record<string, string>) => { const x = new URLSearchParams(q); for (const [k, v] of Object.entries(o)) v ? x.set(k, v) : x.delete(k); if (!('p' in o)) x.delete('p'); return `/problems${x.size ? `?${x}` : ''}` }
  for (const r of schools) { const s = unitOf(r.unit)?.school; if (s) bySchool.set(s, (bySchool.get(s) ?? 0) + Number(r.n)) }
  const side = (label: string, on: boolean, to: string, k?: number) => html`<a class="side-item" href="${to}"${on ? raw(' aria-current="page"') : ''}><span>${label}</span>${k ? html`<em>${k}</em>` : ''}</a>`
  await page(c, { title: '科学问题', nav: 'problems', desc: '清华师生提出的科学问题：目前知道什么，还有什么值得做，任何人都能接着研究', body: html`<div class="wrap"><div class="head"><div class="grow"><h1>科学问题</h1><p>每个问题都写着目前知道什么、怎样算有进展。读完就能提问，也能带着自己的智能体接着做。</p></div><a class="btn primary" href="/problems/new">${icon('plus', '', 16)}提出一个问题</a></div>
    <nav class="edition-links"><a href="${href({ v: 'a' })}">切回图版</a></nav><div class="faceted"><aside><nav aria-label="按检验方式"><h3>怎样检验</h3>${side('全部', !kind, href({ kind: '' }))}${KINDS.filter(k => kinds.some(x => x.kind === k)).map(k => side(k, k === kind, href({ kind: k }), Number(kinds.find(x => x.kind === k)!.n)))}</nav>
        <nav aria-label="按学院"><h3>来自</h3>${side('全校', !school, href({ school: '' }))}${[...bySchool].sort((a, b) => b[1] - a[1]).map(([s, k]) => side(s, school?.[0] === s, href({ school: s }), k))}</nav></aside>
      <div><form class="filter" action="/problems">${['show', 'school', 'kind','v'].map(k => q.get(k) ? html`<input type="hidden" name="${k}" value="${q.get(k)}">` : '')}<input type="search" name="q" value="${words}" placeholder="按题目、题面、方向查找" aria-label="查找问题"></form>
        <nav class="tabs" aria-label="状态"><a href="${href({ show: '' })}"${show === 'open' ? raw(' aria-current="page"') : ''}>已开放<span class="count">${open}</span></a><a href="${href({ show: 'idea' })}"${show === 'idea' ? raw(' aria-current="page"') : ''}>拟案<span class="count">${ideas}</span></a>${show === 'open' && total > 1 ? html`<span class="right chips"><a href="${href({ sort: '' })}"${sort === 'active' ? raw(' aria-current="true"') : ''}>最近活跃</a><a href="${href({ sort: 'new' })}"${sort === 'new' ? raw(' aria-current="true"') : ''}>最新提出</a></span>` : ''}</nav>
        ${show === 'idea' ? html`<p class="meta" style="margin:-8px 0 14px">平台从各院系公开发表的工作里整理，还没有得到院系或作者确认。相关的老师同学可以拿去改成自己的问题。</p><div class="ideas">${list.map(p => html`<a class="idea" href="${hrefOf(p)}">${picture(p.cover, 88)}<span><b>${p.title}</b><small>${unitName(p.unit)}</small></span></a>`)}</div>` : await probRows(list)}
        ${list.length ? '' : blankslate('planet', words || kind || school ? '没有符合条件的问题' : '还没有开放的问题', html`<a class="btn" href="${words || kind || school ? '/problems' : '/problems/new'}">${words || kind || school ? '看全部' : '提出第一个'}</a>`)}
        ${pager(n, Math.ceil(total / PER), k => href({ p: String(k) }))}</div></div></div>` })
}

const follow = async (u: User, p: Problem, on: boolean) => { await followProblem(u, p, on); return !on ? '不再关注。' : p.state === 'idea' ? '记下了，有人把它开放出来就告诉你。' : '关注了，有了进展会提醒你。' }

// ---- 拟案：平台从公开的工作里整理的，还没有人提出来。和开放的问题同一套版面，第一步是把它改成自己的问题 ---------------
async function ideaPage(c: Ctx, p: Problem, u: User | null, waits: boolean, why: string, status: number) {
  const here = `/problems/${p.id}`, est = estimates(p.id), unit = unitName(p.unit), off = await mayShelve(u, p.unit), src = p.source_url ? html`<a class="link" href="${p.source_url}" rel="noopener">${p.source}</a>` : p.source
  const take = u ? html`<form method="post" action="${here}/take"><button class="btn primary lg">${icon('pencil', '', 17)}改成我的问题</button></form>` : html`<a class="btn primary lg" href="/problems/new?idea=${p.id}">${icon('pencil', '', 17)}改成我的问题</a>`
  const tell = u ? html`<form method="post" action="${here}/follow"><button class="btn lg" name="on" value="${waits ? '0' : '1'}" aria-pressed="${String(waits)}">${icon(waits ? 'check' : 'heart', '', 17)}${waits ? '开放时会告诉你' : '想做，开放时告诉我'}</button></form>` : html`<a class="btn lg" href="/login?next=${encodeURIComponent(`${here}?remind=1`)}">${icon('heart', '', 17)}登录，开放时告诉我</a>`
  await page(c, { title: p.title, nav: 'problems', status, desc: sayOf(p), image: p.cover, scripts: ['question.js'], body: html`<div class="wrap problem-page">${STILL}${crumbOf(p)}${why ? flash(why, 'error') : ''}
    ${opening({ p, stage: 'idea', by: [html`<a href="/${p.unit}">${unit}</a>`, p.field, '拟案，还没有得到院系或作者确认'], acts: html`${take}${tell}`,
      facts: [...(est?.facts ?? []), ...(p.follows ? [['想做的人', `${p.follows} 人`] as [string, unknown]] : [])],
      main: html`${est ? html`<section class="begin"><header><h2>可以先试试</h2></header><p class="begin-first">${est.first}</p><p class="begin-how">熟悉这个方向的老师同学把它改成自己的问题以后，任务、解法和讨论就都开在这里。上面的算力、检验和周期是整理时的估计，改题面时可以重写。</p></section>` : ''}
        <section><h2>目前知道什么</h2>${markdown(p.background)}</section><section><h2>怎样算有进展</h2>${markdown(p.verify)}</section>${p.source ? html`<section><h2>出处</h2><p>${src}</p></section>` : ''}`,
      aside: html`<div><h2>这是一道拟案</h2><p>平台从公开发表的工作里整理，现在还不能开始研究。拿去改成你的问题时，题面、出处和图都带过去，由你决定怎么改、给谁看。</p></div>
        ${off ? html`<div><h2>不想放在${unit || '这里'}？</h2><p>撤下以后，主页和拟案列表里都不再出现。</p><form method="post" action="${here}/shelve"><button class="btn sm" name="off" value="1">撤下这道拟案</button></form></div>` : ''}` })}</div>` })
}

// ---- 草稿这一页：写到哪了，下一步能做什么 ---------------------------------------------------
async function draftPage(c: Ctx, p: Problem, why = '', status = 200) {
  const u = c.user?.kind === 'human' && !c.viaToken ? c.user : null, edit = await writesProblem(u, p), need = missing(p), [sent, writers, calls, campus, files] = await Promise.all([sendingsOf(p), writersOf(p), contests().then(l => l.filter(x => isOpen(x, 'call'))), isCampus(u), draftFiles(p.id)])
  const shown = await shownNames([p.asker, ...writers.map(w => w.login)]), here = `/problems/${p.id}`, idea = p.state === 'idea', waits = idea && await followsProblem(u, p)
  if (idea) return ideaPage(c, p, u, waits, why, status)
  const head = html`<div class="crumb"><a href="/problems">科学问题</a><span class="c-quiet">/</span><span>草稿</span>${edit ? html`<div class="acts"><a class="btn sm" href="${here}/edit">${icon('pencil', '', 14)}继续写</a></div>` : ''}</div>
    <header class="hero"><div><h1>${p.title}</h1><p class="facts-line"><span class="tag">草稿</span>${p.unit ? html`<a href="/${p.unit}">${unitName(p.unit)}</a>` : ''}${p.asker ? html`<span>${shown(p.asker)}提出</span>` : ''}${p.field ? html`<span>${p.field}</span>` : ''}</p></div>${p.cover ? html`<figure class="hero-pic"><img src="${p.cover}" alt=""></figure>` : ''}</header>`
  const side = edit ? html`<div class="next"><h3>${need.length ? '还差一点' : '可以开放了'}</h3>${need.length ? html`<ul class="lack">${need.map(x => html`<li>${icon('circle-dashed', '', 15)}${x}</li>`)}</ul><a class="btn primary full" href="${here}/edit">继续写</a>`
          : html`<form class="stack tight" method="post" action="${here}/open"><div class="opts"><label><input type="radio" name="sees" value="public" checked><span>公开<small>校外的人也能看、能一起研究</small></span></label><label><input type="radio" name="sees" value="campus"><span>清华校内<small>只有用清华邮箱登录的人看得到</small></span></label></div><button class="btn primary full"${campus ? '' : raw(' disabled')}>开放这个问题</button>${campus ? html`<p class="meta">不用谁批准。以后随时能改范围。</p>` : html`<p class="meta">开放问题需要校内身份，请先<a class="link" href="/settings/account">绑定清华邮箱</a>。</p>`}</form>`}</div>
      ${calls.length || sent.length ? html`<div><h3>参加征集</h3>${sent.map(s => html`<p>${s.title}：<b>${SENT[s.state]}</b></p>${s.note ? html`<p class="meta">${s.note}</p>` : ''}${s.state === 'chosen' ? '' : html`<div class="acts mini"><a class="act" href="${here}/send?contest=${s.contest}">修改署名</a><form method="post" action="${here}/unsend"><button class="act" name="contest" value="${s.contest}">撤回</button></form></div>`}`)}
        ${calls.filter(x => !sent.some(s => s.contest === x.id && s.state !== 'returned')).map(x => html`<form action="${here}/send"><input type="hidden" name="contest" value="${x.id}"><p><a class="link" href="/activities/${x.id}">${x.title}</a></p><p class="meta" style="margin:3px 0 10px">征题 ${dates(x.stages.find(s => s.key === 'call')!)}${x.notice ? `，${x.notice.replace(/。$/, '')}` : ''}。送去后主办方能看到这份草稿；选上的在发榜时公开，没选上的你照样可以开放。</p><button class="btn full"${need.length ? raw(' disabled') : ''}>署名，送去参加</button></form>`)}</div>` : ''}
      <div><h3>请人一起写</h3><p class="meta" style="margin-bottom:10px">把链接发给学生或合作者，登录后能直接改。</p>${p.pen ? linkBox(`${c.origin}${here}?with=${p.pen}`) : html`<form method="post" action="${here}/pen"><button class="btn full">生成链接</button></form>`}${writers.length ? html`<p class="metas" style="margin-top:10px">${writers.map(w => html`<span>${avatar(w.login, 22)}${shown(w.login)}</span>`)}</p>` : ''}</div>
      <div>${toAgent({ title: '让智能体帮忙完善', hint: '查已有的研究、补出处、把检验说清楚。', prompt: agentPrompt(c, p) })}</div>
      ${p.asker_id === u?.id ? html`<details class="w-agent"><summary class="act c-bad">${icon('trash', '', 14)}删除草稿</summary><form method="post" action="${here}/delete"><p class="meta">正文、附件和报名记录一起删掉，找不回来。</p><button class="btn sm bad">确定删除</button></form></details>` : ''}`
      : html`<div><h3>还没有开放</h3><p class="meta">${sent.length ? '提出的人把它送来参加征集，你能看到是因为你在主办方名单里。' : ''}</p></div>`
  await page(c, { title: p.title, nav: 'problems', status, private: true, noStore: true, desc: sayOf(p), image: p.cover, body: html`<div class="wrap">${head}${why ? flash(why, 'error') : ''}<div class="split"><div>${draftText(p, files, edit)}</div><aside class="aside">${side}</aside></div></div>` })
}

const one = async (c: Ctx) => { const p = await problemById(c.p.id); return p && await readsProblem(c.user, p) ? p : fail(404, 'Page not found.') }
const DRAFT_MAX = 42_000_000, str = (x: unknown) => (typeof x === 'string' ? x : null)
// 新的一份：从拟案改的带着出处和图；从征题链接来的记下是哪条链接
async function begin(c: Ctx, u: User, v: Fields, from: string | null) {
  const idea = from ? await problemById(from) : undefined, by = await cameBy(c), id = idea?.state === 'idea' ? await draftFrom(u, idea) : await saveDraft(u, null, v)
  if (idea?.state === 'idea') await saveDraft(u, await problemById(id) ?? null, v)
  if (by) await run('UPDATE problems SET link = ? WHERE id = ?', by.link.code, id)
  return id
}
async function store(id: string, f: URLSearchParams, files: Upload[]) {
  for (const x of f.getAll('drop')) await dropFile(id, x.split('/')[0], x.slice(x.indexOf('/') + 1))
  for (const part of Object.keys(DIRS) as Part[]) await keepFiles(id, part, files.filter(x => x.key === `file-${part}`))
}
// 不开脚本时附件跟着表单来。题面已经存好了，附件没存上就回到写作页说明，不重写一份
async function attach(c: Ctx, id: string, f: URLSearchParams, files: Upload[]) {
  try { await store(id, f, files) } catch (e) { if (!(e instanceof HttpError) || e.status >= 500) throw e; said(c, `正文存好了，附件没有存上：${e.message}`); return `/problems/${id}/edit` }
  return f.has('drop') ? `/problems/${id}/edit` : undefined
}
export function problemRoutes(r: Router) {
  r.on('GET', '/problems', c => c.url.searchParams.get('v') === 'list' ? directory(c) : collection(c))
  r.on('GET', '/problems/new', c => editor(c, null))
  r.on('POST', '/problems/new', async c => {
    const { f, files } = await multi(c, DRAFT_MAX)
    // 导览页先把一句话带进编辑器，不写进地址栏、访问日志或数据库。
    if (c.url.searchParams.get('from') === 'challenge' && f.get('prepare') === '1') return editor(c, null, { dept: f.get('dept') || '', title: (f.get('title') || '').trim().slice(0, 120) })
    if (!c.user) return redirect(c, `/login?next=${encodeURIComponent('/problems/new?resume=1')}`)
    const u = person(c), v = fieldsIn(f)
    await or(async () => { const id = await begin(c, u, v, f.get('idea')); redirect(c, await attach(c, id, f, files) ?? `/problems/${id}`) }, (why, s) => editor(c, null, v, why, s))
  })
  r.on('POST', '/problems/:id/shelve', async c => { const off = (await form(c)).get('off') === '1', p = await shelve(person(c), c.p.id, off); said(c, off ? `「${p.title}」撤下了。` : `「${p.title}」放回来了。`, off ? { undo: { to: `/problems/${p.id}/shelve`, label: '放回来', form: { off: '0' } } } : {}); redirect(c, off ? (p.unit ? `/${p.unit}` : '/problems?show=idea') : `/problems/${p.id}`) })
  r.on('GET', '/problems/:id', async c => {
    // 一起写的链接：对得上这份草稿的那一串才算数，别的一律答「没有」
    const pen = c.url.searchParams.get('with'), held = pen ? await problemById(c.p.id) : undefined, p = held?.pen && held.pen === pen ? held : await one(c)
    if (pen && p === held && !opened(p)) { if (!c.user) return redirect(c, `/login?next=${encodeURIComponent(c.url.pathname + c.url.search)}`); await takePen(person(c), p, pen); return redirect(c, `/problems/${p.id}/edit`) }
    if (opened(p)) return redirect(c, hrefOf(p))
    if (!await remind(c, `/problems/${p.id}`, u => follow(u, p, true))) await draftPage(c, p)
  })
  r.on('GET', '/problems/:id/edit', async c => { const p = await one(c); if (p.state !== 'draft') return redirect(c, hrefOf(p)); if (!await writesProblem(person(c), p)) fail(403, '只有一起写的人能改。'); await editor(c, p) })
  r.on('POST', '/problems/:id/edit', async c => { const p = await one(c), u = person(c), { f, files } = await multi(c, DRAFT_MAX), v = fieldsIn(f); await or(async () => { await saveDraft(u, p, v, Number(f.get('base')) || undefined); redirect(c, await attach(c, p.id, f, files) ?? `/problems/${p.id}`) }, (why, s) => editor(c, p, v, why, s)) })
  r.on('GET', '/problems/:id/files/:part/:name', async c => { const p = await one(c), data = await draftFile(p.id, c.p.part, c.p.name) ?? fail(404, 'Page not found.'); send(c, 200, data, 'application/octet-stream', { 'cache-control': 'private, no-store', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(c.p.name)}` }) })
  // 送去参加之前先署名。接口和旧入口只带 contest 的照旧收
  r.on('GET', '/problems/:id/send', async c => { const p = await one(c), u = person(c), x = await contestById(c.url.searchParams.get('contest') ?? '') ?? fail(404, '没有这项活动。'); if (opened(p) || !await writesProblem(u, p)) return redirect(c, hrefOf(p)); await signPage(c, u, p, x) })
  const act = (path: string, run: (c: Ctx, u: User, p: Problem, f: URLSearchParams) => Promise<unknown>) => r.on('POST', `/problems/:id/${path}`, async c => { const p = await one(c), u = person(c), f = await form(c)
    // null 是动作自己已经回了一页。页面压缩以后才送出，这里看 headersSent 看不出来
    try { const to = await run(c, u, p, f); if (to !== null) redirect(c, typeof to === 'string' ? to : back(c, hrefOf(p))) } catch (e) { if (!(e instanceof HttpError) || e.status >= 500 || opened(p)) throw e; await draftPage(c, p, e.message, e.status) } })
  act('take', async (_c, u, p) => { if (p.state !== 'idea') fail(409, '这已经不是拟案了。'); return `/problems/${await draftFrom(u, p)}/edit` })
  act('open', async (c, u, p, f) => { const to = hrefOf(await openDraft(u, p, f.get('sees') ?? '')); said(c, f.get('sees') === 'campus' ? '开放了，清华校内的人看得到。有人提问或交来成果，会提醒你。' : '开放了，谁都能看到。有人提问或交来成果，会提醒你。'); return to })
  act('delete', async (c, u, p) => { await dropDraft(u, p); said(c, '草稿删掉了。'); return '/' })
  act('pen', async (c, u, p) => { await penOf(u, p); said(c, '链接写好了，复制下来发给一起写的人。'); return `/problems/${p.id}` })
  act('send', async (c, u, p, f) => { const x = await contestById(f.get('contest') ?? '') ?? fail(404, '没有这项活动。'), v = f.get('signed') ? signedIn(f) : undefined
    if (v && Object.keys(wrongs(v)).length) { await signPage(c, u, p, x, v, '还有几处没有填好，见下面标出的地方。', 422); return null }
    await sendProblem(u, x, p, v); said(c, `送到「${x.title}」了，选没选上都会告诉你。`); return v ? hrefOf(p) : undefined })
  act('unsend', async (c, u, p, f) => { said(c, '撤回来了，不再参加这次比赛。'); await unsend(u, await contestById(f.get('contest') ?? '') ?? fail(404, '没有这项活动。'), p) })
  act('name', async (c, u, p, f) => { const yes = f.get('yes') === '1'; await answerName(u, p, yes); said(c, yes ? `同意了，「${p.title}」现在用${p.org_title}的名义。` : `没有用${p.org_title}的名义，问题照常署提出的人。`, yes ? { undo: { to: `/problems/${p.id}/name`, label: '撤回', form: { yes: '0' } } } : {}) })
  act('follow', async (c, u, p, f) => said(c, await follow(u, p, f.get('on') === '1')))
  act('scope', async (c, u, p, f) => { if (!await asks(u, p)) fail(403, '由提出问题的人决定。'); await changeOpen(u, p, { sees: f.get('sees') ?? undefined, state: f.get('state') ?? undefined }); said(c, f.has('state') ? (f.get('state') === 'closed' ? '关闭了，内容都还在，随时能重新打开。' : '重新打开了。') : f.get('sees') === 'campus' ? '改好了，现在只有清华校内看得到。' : '改好了，现在谁都能看到。') })
}
// 给网页的自动保存（public/writing/write.js），也给智能体。站点的接口以 /api/* 收尾，所以在 server.ts 里排在它前面登记
export function problemApi(r: Router) {
  const out = (p: Problem, c: Ctx) => ({ id: p.id, state: p.state, sees: p.sees, ...Object.fromEntries(FIELDS.map(k => [k, p[k]])), org: p.org, by: p.asker, missing: missing(p), updated_at: p.updated_at, url: c.origin + hrefOf(p) })
  const text = (b: Record<string, unknown>) => Object.fromEntries([...FIELDS, 'org'].filter(k => typeof b[k] === 'string').map(k => [k, b[k] as string])) as Fields
  const mayWrite = async (c: Ctx) => { const p = await one(c); if (p.state !== 'draft' || !await writesProblem(c.user, p)) fail(403, 'Only the people writing this draft can change it.'); return p }
  ENDPOINTS.push('GET    /api/problems?q=&state=open|idea&unit=&limit=      scientific problems you may read: open ones, or ideas nobody has taken up yet; repo is where the work is',
    'GET    /api/problems/{id} · POST /api/problems {title, question, background, materials, verify, field, kind, unit}   a draft, seen by its writers only (an agent writes for its person); missing says what is left · PATCH with the updated_at you read. Opening it is a person’s step on the site',
    'GET    /api/problems/{id}/files · POST (multipart: file-problem, file-context, file-checks; drop=part/name)   what goes with a draft, at most 5 files a part, 20 MB each, 40 MB in all; they are committed with the statement when it opens')
  r.on('GET', '/api/problems', async c => {
    const q = c.url.searchParams, state = q.get('state') === 'idea' ? 'idea' : 'open', unit = q.get('unit') ?? '', like = `%${(q.get('q') ?? '').trim().slice(0, 60)}%`
    const list = await problemsFor(c.user, `p.state = ? AND (? = '' OR p.unit = ?) AND (p.title ILIKE ? OR p.question ILIKE ? OR p.field ILIKE ?) ORDER BY p.updated_at DESC LIMIT ?`, state, unit, unit, like, like, like, Math.min(200, Math.max(1, Number(q.get('limit')) || 50)))
    sendJson(c, list.map(p => ({ id: p.id, state: p.state, title: p.title, question: p.question, field: p.field, kind: p.kind, unit: p.unit, repo: p.repo ? `${LIBRARY}/${p.repo}` : null, url: c.origin + hrefOf(p) })))
  })
  r.on('GET', '/api/problems/:id', async c => sendJson(c, out(await one(c), c)))
  r.on('POST', '/api/problems', async c => { const u = c.user ?? fail(401, 'Sign in first.'), b = await json(c) as Record<string, unknown>, owner = u.kind === 'agent' ? await core.userById(u.owner_id!) ?? fail(403, 'This agent has no person.') : u, id = await begin(c, owner, text(b), str(b.idea)); sendJson(c, out((await problemById(id))!, c), 201) })
  r.on('GET', '/api/problems/:id/files', async c => sendJson(c, await draftFiles((await one(c)).id)))
  r.on('POST', '/api/problems/:id/files', async c => { if (!c.user) fail(401, 'Sign in first.'); const p = await mayWrite(c), { f, files } = await multi(c, DRAFT_MAX); await store(p.id, f, files); sendJson(c, await draftFiles(p.id)) })
  r.on('PATCH', '/api/problems/:id', async c => { const u = c.user ?? fail(401, 'Sign in first.'), p = await one(c), b = await json(c) as Record<string, unknown>, base = Number(b.updated_at); if (!base) fail(422, 'Send the updated_at you read, so nobody’s change is lost.'); await saveDraft(u, p, text(b), base); sendJson(c, out((await problemById(p.id))!, c)) })
}
