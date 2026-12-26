// 科学问题：全部题目在一页里。筛选、排序和搜索都是普通的链接和表单，不开脚本也能用；public/collection/start.js 取回同一个地址，
// 只换上变了的部分，所以怎么筛只写在这里。版式有三种，标记是同一份：a 桌面，b 对开，c 一题一屏（选定以前用 ?v= 或「版本对比」换）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPERATOR, type Repo } from '../core.ts'
import { all, ROOT } from '../db.ts'
import { cookies, type Ctx } from '../http.ts'
import { depthOf, followed, hrefOf, picksOf, plateOf, problemsFor, sayOf, smallOf, STAGE, stagesOf, type Problem, type Stage } from '../library.ts'
import { unitName, unitOf } from '../people.ts'
import { html, icon, pager, raw } from '../render.ts'
import { page } from '../shell.ts'
import { agentWork, STILL } from './repo.ts'

const fields: Record<string, string> = { ma: '数学', cs: '计算机', ph: '物理与天文', ch: '化学与材料', li: '生命与健康', ea: '地球与环境', en: '工程与能源', so: '人文与社会' }
const needs: Record<string, string> = { P: '普通电脑', C: 'CPU 集群', G: 'GPU', I: '实验仪器' }
const tests: Record<string, string> = { S: '脚本自动检验', M: '仿真测试', H: '专用硬件实测', L: '线下实验', E: '专家复核' }
const cycles: Record<string, string> = { 1: '1 小时内', 2: '当天', 3: '2 至 3 天', 4: '4 至 7 天', 5: '一周以上' }
const guide = new Map(readFileSync(join(ROOT, 'seeds/guide.tsv'), 'utf8').trim().split('\n').map(line => {
  const [id, field, , equipment, checks, cycle, first] = line.split('\t')
  return [id, { field, need: [...equipment].map(x => needs[x]), check: [...checks].map(x => tests[x]), time: cycles[cycle], first }]
}))
// 平台整理的题目，整理时估过需要什么、怎样检验、核对一次多久，和第一步可以做什么
export const estimates = (id: string) => { const g = guide.get(id); return g ? { first: g.first, facts: [['算力与设备', g.need.join('、')], ['检验方式', g.check.join('、')], ['验证周期', g.time]] as [string, string][] } : undefined }

type Row = { p: Problem; stage: Stage; unit: string; field: string; need: string[]; check: string[]; time: string[]; first: string; words: string; label: string; next: string; said: string }
type Moves = { id: number; merged: number; adopted: string | null; tried: number; latest: string | null; first: string | null }
async function rowsOf(c: Ctx): Promise<Row[]> {
  const list = await problemsFor(c.user, "p.state IN ('open','closed','idea') ORDER BY CASE WHEN p.state='idea' THEN 1 ELSE 0 END, last DESC NULLS LAST, p.id")
  // 一个院系有一道拟案，院系属于哪个学科跟着它；人自己提的题目跟着院系走
  const home = new Map(list.flatMap(p => { const g = guide.get(p.id); return g ? [[p.unit, g.field] as const] : [] }))
  const mine = "b.repo_id = r.id AND b.name <> 'main' AND EXISTS (SELECT 1 FROM users u WHERE u.id = b.creator_id AND u.name <> ?)", took = 'i.repo_id = r.id AND i.head IS NOT NULL AND i.merged_sha IS NOT NULL'
  const [stages, moves] = await Promise.all([stagesOf(list), all<Moves>(`SELECT r.id, (SELECT COUNT(*) FROM issues i WHERE ${took}) AS merged, (SELECT i.title FROM issues i WHERE ${took} ORDER BY i.id DESC LIMIT 1) AS adopted,
      (SELECT COUNT(*) FROM branches b WHERE ${mine} AND NOT EXISTS (SELECT 1 FROM issues i WHERE ${took} AND i.head = b.name)) AS tried, (SELECT b.title FROM branches b WHERE ${mine} ORDER BY b.created_at DESC LIMIT 1) AS latest,
      (SELECT i.title FROM issues i WHERE i.repo_id = r.id AND i.head IS NULL AND i.state = 'open' AND ',' || i.labels || ',' NOT LIKE '%,question,%' ORDER BY i.number LIMIT 1) AS first
    FROM repos r WHERE r.id = ANY(string_to_array(?, ',')::bigint[])`, OPERATOR, OPERATOR, list.flatMap(p => p.repo_id ?? []).join() || '0')])
  const at = new Map(moves.map(m => [Number(m.id), m]))
  return list.map(p => {
    const g = guide.get(p.id), m = at.get(Number(p.repo_id)), stage = stages.get(p.id)!, unit = unitName(p.unit), said = new Map(picksOf(p.materials, p.verify)), own = (k: string, est?: string[]) => said.get(k)?.split('、') ?? est ?? []
    const field = g?.field ?? home.get(p.unit) ?? '', first = m?.first ?? g?.first ?? '', tried = Number(m?.tried ?? 0), merged = Number(m?.merged ?? 0)
    const [label, next] = stage === 'done' && m?.adopted ? ['已采用', m.adopted] : stage === 'work' && m?.latest ? ['最近在试', m.latest] : ['第一步', first]
    return { p, stage, unit, field, need: own('算力与设备', g?.need), check: own('检验方式', g?.check), time: own('验证周期', g && [g.time]), first, label, next,
      words: stage === 'done' && merged ? `${merged} 条有结果${tried ? `，${tried} 条在做` : ''}` : stage === 'work' && tried ? `${tried} 条解法在做` : STAGE[stage],
      said: [p.title, p.question, unit, unitOf(p.unit)?.short, p.field, fields[field], p.org_ok_at ? p.org_title : ''].join(' ').toLowerCase() }
  })
}

// 一组筛选：在地址里叫什么，在页面上叫什么，有哪几项，一道题占哪几项
const GROUPS: [string, string, Record<string, string>, (r: Row) => string[]][] = [
  ['field', '学科', fields, r => [r.field]],
  ['show', '进展', { open: '已经开放', fresh: STAGE.open, work: STAGE.work, done: STAGE.done, idea: STAGE.idea }, r => (r.stage === 'idea' ? ['idea'] : ['open', r.stage === 'open' ? 'fresh' : r.stage])],
  ['need', '需要什么', needs, r => r.need.map(x => code(needs, x))], ['check', '怎么检验', tests, r => r.check.map(x => code(tests, x))], ['time', '多久能验', cycles, r => r.time.map(x => code(cycles, x))]]
const code = (names: Record<string, string>, name: string) => Object.keys(names).find(k => names[k] === name) ?? ''
const SORT: Record<string, [string, (a: Row, b: Row) => number]> = { active: ['最近有进展', () => 0], new: ['最新', (a, b) => (b.p.opened_at ?? 0) - (a.p.opened_at ?? 0)], follow: ['关注最多', (a, b) => b.p.follows - a.p.follows] }
function pick(list: Row[], ask: URLSearchParams) {
  const want = GROUPS.map(([key, , values, of]) => ({ key, of, value: ask.get(key)! in values ? ask.get(key)! : '' })), words = (ask.get('q') ?? '').trim().slice(0, 60).toLowerCase().split(/\s+/).filter(Boolean)
  const found = list.filter(r => words.every(w => r.said.includes(w))), fits = (r: Row, but = '') => want.every(w => !w.value || w.key === but || w.of(r).includes(w.value))
  return { rows: found.filter(r => fits(r)).sort((SORT[ask.get('sort') ?? ''] ?? SORT.active)[1]), on: (key: string) => want.find(w => w.key === key)!.value, any: words.length > 0 || want.some(w => w.value),
    // 每一项旁边的数：别的几组照现在这样选，点它会剩下几道
    count: (key: string, value: string) => { const g = GROUPS.find(x => x[0] === key)!; return found.filter(r => fits(r, key) && (!value || g[3](r).includes(value))).length } }
}

const row = (c: Ctx, { p, stage, ...r }: Row, mine: boolean) => {
  const href = hrefOf(p), like = html`${icon('heart', '', 16)}<span>${p.follows || ''}</span>`, title = stage === 'idea' ? '想做，开放时告诉我' : '有了进展提醒我'
  return html`<article class="q" id="q-${p.id}" data-id="${p.id}" data-stage="${stage}">
    <a class="q-plate" href="${href}" tabindex="-1" aria-hidden="true"><img src="${smallOf(p)}" data-art="${plateOf(p)}" data-depth="${depthOf(p)}" width="144" height="144" alt="" loading="lazy" decoding="async"></a>
    <div class="q-main"><p class="q-from">${[r.unit, p.field].filter(Boolean).map(x => html`<span>${x}</span>`)}${p.state === 'closed' ? html`<span>已关闭</span>` : p.sees === 'campus' && stage !== 'idea' ? html`<span>校内</span>` : ''}</p>
      <h2><a href="${href}">${p.title}</a></h2><p class="q-line">${sayOf(p)}</p>
      <p class="q-facts">${[...r.need, ...(r.check.length ? r.check : [p.kind]), ...r.time].filter(Boolean).map(x => html`<span>${x}</span>`)}</p></div>
    <div class="q-side"><p class="q-state how-far" data-stage="${stage}">${r.words}</p>${r.next ? html`<p class="q-next"><small>${r.label}</small>${r.next}</p>` : ''}
      <div class="q-do">${stage === 'idea' ? html`<a class="quiet-act" href="/problems/new?idea=${p.id}">${icon('pencil', '', 15)}改成我的问题</a>` : html`<button type="button" class="quiet-act" data-copy="${agentWork({ c, at: href, title: p.title, p, repo: { owner: 'open', name: p.repo! } as Repo })}">${icon('copy', '', 15)}复制给智能体</button>`}
        ${c.user ? html`<form method="post" action="/problems/${p.id}/follow"><button class="quiet-act" name="on" value="${mine ? '0' : '1'}" aria-pressed="${String(mine)}" title="${title}" aria-label="${title}">${like}</button></form>` : html`<a class="quiet-act" href="/login?next=${encodeURIComponent(`${href}?remind=1`)}" title="${title}" aria-label="${title}">${like}</a>`}</div></div>
  </article>`
}

// ponytail: 所有题目一次查出来在内存里筛（125 道约 10 毫秒），一页最多 150 道；上了千再放进 SQL 分页
const PER = 150
export async function collection(c: Ctx) {
  const ask = c.url.searchParams, chosen = ask.get('v') ?? cookies(c.req).sm_library, v = chosen === 'b' || chosen === 'c' ? chosen : 'a'
  const list = await rowsOf(c), { rows, count, on, any } = pick(list, ask), mine = await followed(c.user)
  const to = (change: Record<string, string>) => { const q = new URLSearchParams(ask); if (!('p' in change)) q.delete('p'); for (const [k, x] of Object.entries(change)) x ? q.set(k, x) : q.delete(k); return `/problems${q.size ? `?${q}` : ''}` }
  const now = (yes: boolean) => (yes ? raw(' aria-current="true"') : ''), choice = (key: string, value: string, name: string) => { const yes = on(key) === value, n = count(key, value); return html`<a href="${to({ [key]: yes ? '' : value })}"${now(yes)}${n ? '' : raw(' class="nil"')} data-choice>${name}<span>${n}</span></a>` }
  const pages = Math.ceil(rows.length / PER) || 1, n = Math.min(pages, Math.max(1, Math.floor(Number(ask.get('p'))) || 1)), sort = ask.get('sort') ?? '', clear = to({ q: '', ...Object.fromEntries(GROUPS.map(g => [g[0], ''])) })
  // 图版的颜色就是进展，右上角这几张小图是它的图例
  const key = (['idea', 'open', 'work', 'done'] as Stage[]).flatMap(s => { const x = list.find(r => r.stage === s), k = s === 'open' ? 'fresh' : s; return x ? [html`<a href="${to({ show: on('show') === k ? '' : k })}"${now(on('show') === k)} data-choice><img src="${smallOf(x.p)}" width="28" height="28" alt="" data-stage="${s}"><b>${count('show', k)}</b>${STAGE[s]}</a>`] : [] })
  const plates = v === 'a' ? list.map(r => [r.p.id, r.stage === 'idea' ? 'open' : r.stage, smallOf(r.p), r.p.title, [r.unit, r.words].filter(Boolean).join('，'), hrefOf(r.p)]) : []
  await page(c, { title: '科学问题', nav: 'problems', desc: '来自清华各院系、还没有答案的研究问题。', scripts: ['collection/start.js'], body: html`<div class="collection v-${v}" data-v="${v}">${STILL}
    ${v === 'a' ? html`<canvas class="book-table" aria-hidden="true" data-plates="${JSON.stringify(plates)}"></canvas>` : ''}
    <header class="book-top"><div><h1>科学问题</h1><p>来自清华各院系、还没有答案的研究问题。挑一道自己做，也可以交给你的智能体。</p><p class="meta">拟案由平台从公开的研究整理，还没有得到院系或作者确认。</p><nav class="edition-links" aria-label="挑战赛征题"><a href="/challenge/questions">问题广场</a><a href="/challenge/">挑战赛征题</a></nav></div>
      <div class="book-ask"><div><form class="book-find" action="/problems" role="search">${icon('search', '', 17)}<input type="search" name="q" value="${ask.get('q') ?? ''}" maxlength="60" placeholder="搜题目、院系、方向" aria-label="搜题目、院系、方向" autocomplete="off">
        ${[...ask].filter(([k]) => k !== 'q' && k !== 'p').map(([k, x]) => html`<input type="hidden" name="${k}" value="${x}">`)}</form><a class="btn" href="/problems/new">${icon('plus', '', 15)}提出一个问题</a></div><p class="book-key" data-swap="key">${key}</p></div></header>
    <nav class="book-fields" aria-label="学科" data-swap="fields"><div>${choice('field', '', '全部')}${Object.entries(fields).map(([k, name]) => choice('field', k, name))}</div></nav>
    ${v === 'a' ? html`<section class="book-stage${rows.length > 24 ? '' : ' few'}"></section><div class="book-tip" hidden><b></b><span></span></div>` : ''}
    <div class="book-sheet"><div class="book-in">
      <aside class="book-rail" data-swap="rail" aria-label="筛选">${GROUPS.slice(1).map(([k, name, values]) => html`<details class="book-group"${v === 'a' ? raw(' open') : ''}><summary><span class="book-name">${name}</span>${on(k) ? html`<span class="book-now">${values[on(k)]}</span>` : ''}${icon('chevron-down', '', 14)}</summary><div>${Object.entries(values).map(([value, label]) => choice(k, value, label))}</div></details>`)}
        ${any ? html`<a class="book-clear" href="${clear}" data-choice>${icon('x', '', 13)}清除筛选</a>` : ''}</aside>
      <section class="book-list" data-swap="list" aria-label="题目"><header class="book-head"><p><b>${rows.length}</b> 道题</p><nav aria-label="排序">${Object.entries(SORT).map(([k, [name]]) => html`<a href="${to({ sort: k === 'active' ? '' : k })}"${now(k === (sort in SORT ? sort : 'active'))} data-choice>${name}</a>`)}</nav></header>
        ${rows.length ? rows.slice((n - 1) * PER, n * PER).map(r => row(c, r, mine.has(r.p.id))) : html`<p class="book-none">没有符合条件的题。<a class="link" href="${clear}">看全部 ${list.length} 道</a>，或者<a class="link" href="/problems/new">把你的问题提出来</a>。</p>`}${pager(n, pages, i => to({ p: String(i) }))}</section>
      ${v === 'b' ? html`<aside class="folio" aria-hidden="true"><div><canvas></canvas><img alt=""><div class="folio-say"></div></div></aside>` : ''}
    </div></div></div>` })
}
