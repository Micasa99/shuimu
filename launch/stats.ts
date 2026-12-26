// 数据看板的数（/desk/data）。在单独一条线程里算：自己开一条只读的连接，记着读到第几条，每次只读新来的。
// 收题的那条线程不等它；它坏了、撑满了，也只是看板暂时没有数。
// 一个人一天记成一份：几点打开过、从哪来、用什么设备、每一步第一次走到是几点。看板上的人数，都是把这些份数一遍数出来的。
import { DatabaseSync } from 'node:sqlite'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { lacking } from './page/form.js'

const HOUR = 36e5, DAY = 864e5, EAST = 288e5, midnight = (t: number) => Math.floor((t + EAST) / DAY) * DAY - EAST
/** range 看哪一段；own 自己人算不算；push 推文发出的时间，since 从什么时候开始算，没填是 0 */
export type Ask = { range: string; own: boolean; now: number; push: number; since: number }

// ---- 收题的那条线程这一边：问一句，等回话 ----
const KEEP = 2e4                                                               // 同一问二十秒内用同一份，几个人一起看也只算一次
let worker: Worker | null = null, nth = 0
const waiting = new Map<number, { ok: (v: object) => void; no: (e: Error) => void }>(), kept = new Map<string, { till: number; v: Promise<object> }>()
export function ask(path: string, q: Ask): Promise<object> {
  const key = JSON.stringify([path, { ...q, now: 0 }]), had = kept.get(key), t = Date.now()
  if (had && had.till > t) return had.v
  if (!worker) {
    const w = worker = new Worker(new URL(import.meta.url), { workerData: { board: true }, resourceLimits: { maxOldGenerationSizeMb: 768 } })
    const lost = (e: unknown) => { if (worker === w) worker = null; kept.clear(); for (const x of waiting.values()) x.no(Error('看板停了：' + e)); waiting.clear() }      // 下一次问，再起一条
    w.on('message', ({ id, v, bad }) => { const x = waiting.get(id); waiting.delete(id); if (bad) { kept.clear(); x?.no(Error(bad)) } else x?.ok(v) }); w.on('error', lost); w.on('exit', lost); w.unref()
  }
  const id = ++nth, v = new Promise<object>((ok, no) => waiting.set(id, { ok, no })); worker.postMessage({ id, path, q })
  for (const [k, x] of kept) if (x.till <= t) kept.delete(k)
  kept.set(key, { till: t + KEEP, v }); return v
}

// ---- 数的那条线程 ----
type Row = { id: number; at: number; sid: string; name: string; n: number | null; note: string; u: string; src: string; dev: string; who: string; kind: string }
type Person = { opens: number[]; views: number; did: Record<string, number>; kind: string; dev: string; u: string; s: string; ref: string; nth: number; gap: number; ready: number; far: number; stay: number; full: boolean }
type Odd = { at: number; name: string; n: number; note: string; dev: string; p?: Person }
const STEPS = ['scroll', 'write', 'sent', 'whole'], STAY = [0, 10, 30, 60, 180, 600], table = <T = number>(): Record<string, T> => Object.create(null)

export function open(path: string) {
  const db = new DatabaseSync(path, { readOnly: true }), next = db.prepare('SELECT id, at, sid, name, n, note, u, src, dev, who, kind FROM events WHERE id > ? ORDER BY id LIMIT 20000')
  const people: Person[] = [], odd: Odd[] = [], bySid = new Map<string, Person>(), byWho = new Map<string, Person>(), staff = new Set<string>(); let last = 0, today = 0
  // 同一次打开（sid）、当天同一个短码（who），都算同一个人：开着页面从 Wi-Fi 换到流量也认得出。12 月 25 日以前的只有 sid，一次打开算一个人
  function take(r: Row) {
    const d = midnight(r.at), server = r.sid === 'server'; if (d > today) { today = d; bySid.clear(); byWho.clear(); staff.clear() }
    if (server && !r.who) return
    if (r.kind === 'own' && r.who) staff.add(r.who)
    let p = (server ? undefined : bySid.get(r.sid)) ?? byWho.get(r.who)
    if (!p && !server) people.push(p = { opens: [], views: 0, did: {}, kind: '', dev: r.dev, u: '', s: '', ref: '', nth: 1, gap: 0, ready: 0, far: 0, stay: 0, full: false })
    // 页面送来的数和字谁都能编：只认见过的几种，别的收进最近的一档
    const did = (k: string) => { if (p) p.did[k] ??= r.at }, known = (l: string[]) => l.includes(r.note) && did(`${r.name}_${r.note}`), whole = (most: number) => Math.min(most, Math.max(0, r.n ?? 0)), strange = () => { if (odd.length > 2e5) odd.splice(0, 1e5); odd.push({ at: r.at, name: r.name, n: r.n ?? 0, note: r.note, dev: r.dev, p }) }
    if (p) {
      if (r.who) byWho.set(r.who, p)
      if (r.kind === 'bot') p.kind = 'bot'; else if (!p.kind && staff.has(r.who)) p.kind = 'own'      // 当天有一次是自己人，这一天都算自己人
      if (!server) { bySid.set(r.sid, p); p.u ||= r.u; p.s ||= r.src; p.full ||= !!r.who; if (/^(view|plaza)$/.test(r.name) ? ++p.views > 1 || !p.opens.length : !p.opens.length) p.opens.push(r.at) }     // 半夜开着页面跨过零点的，第二天也算他在，只是不算又打开一次
    }
    switch (r.name) {
      case 'from': p!.ref ||= r.note; break
      case 'again': p!.nth = Math.max(p!.nth, whole(99)); p!.gap = Math.min(99, Math.max(1, Math.round(Number(r.note)) || 1)); break
      case 'ready': p!.ready ||= whole(12e4); break
      case 'stay': p!.stay = Math.max(p!.stay, STAY.findLast(k => k <= (r.n ?? 0)) ?? 0); break
      case 'scene': p!.far = Math.max(p!.far, 1); did('scroll'); break
      case 'seen': p!.far = Math.max(p!.far, 1 + whole(4)); did('scroll'); break
      case 'hang': case 'like': if (r.n) did(r.name); break
      case 'copy': if (r.note !== 'mine') did('share'); break
      case 'card': case 'poster': did('share'); break
      case 'hold': known(['group', 'gzh']); break
      case 'nav': known(['path', 'wall', 'board', 'faq', 'questions']); break
      case 'write': case 'sent': case 'whole': case 'meet': case 'group': case 'word': case 'word_get': case 'plaza': case 'shoal': case 'gift': case 'sso_go': case 'sso_in': did(r.name); break
      case 'sso_no': case 'sso_down': case 'error': case 'fail': case 'no_answer': strange()
    }
  }
  function fold() { for (let rows: Row[]; (rows = next.all(last) as Row[]).length;) { for (const r of rows) take(r); last = rows.at(-1)!.id } }

  // 从哪来。微信转发时自己加的记号最准，其次是我们发出去的链接上的 ?s=，再次是对方网站的域名；都没有，就只知道是不是在微信里点开的
  const FROM = new Map(Object.entries({ groupmessage: 'group', singlemessage: 'share', timeline: 'moments', link: 'mail' })), SRC = new Map(Object.entries({ w: 'article', p: 'poster', g: 'share', c: 'share', h: 'share', q: 'group', t: 'moments', m: 'mail' }))
  const srcOf = (p: Person) => FROM.get(p.ref) ?? SRC.get(p.s) ?? (p.ref === 'mp.weixin.qq.com' ? 'article' : p.ref ? 'web' : p.u ? 'poster' : p.dev.startsWith('wx-') ? 'wechat' : 'direct')
  const bump = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n }
  const mid = (l: number[], at: number) => l[Math.min(l.length - 1, Math.floor(l.length * at))]
  const counts = (p: Person | undefined, own: boolean) => p?.kind !== 'bot' && (own || p?.kind !== 'own')

  /** 这一段时间里的人，从头到尾数一遍 */
  function tally(a: number, b: number, own: boolean) {
    const t = { people: 0, opens: 0, fresh: 0, own: 0, bot: 0, full: 0, steps: [0, 0, 0, 0, 0], src: table<number[]>(), dev: table<number[]>(), hosts: table(), units: table(), seen: [0, 0, 0, 0, 0, 0], stay: table(), did: table(), gaps: table(), sentBack: 0, ready: table<number[]>() }
    for (const p of people) {
      let n = 0; for (const o of p.opens) if (o >= a && o < b) n++
      if (!n) continue
      if (p.kind === 'bot') { t.bot++; continue }
      if (p.kind === 'own' && !own) { t.own++; continue }
      const on = (k: string) => p.did[k] >= a && p.did[k] < b, deep = STEPS.findLastIndex(on) + 1, src = srcOf(p)
      t.people++; t.opens += n - (p.opens.length > p.views && p.opens[0] >= a && p.opens[0] < b ? 1 : 0); if (p.nth < 2) t.fresh++; else { bump(t.gaps, String(p.gap)); if (deep > 2) t.sentBack++ }
      for (const l of [t.steps, t.src[src] ??= [0, 0, 0, 0, 0], t.dev[p.dev] ??= [0, 0, 0, 0, 0]]) for (let i = 0; i <= deep; i++) l[i]++
      if (src === 'web') bump(t.hosts, p.ref)
      if (p.u) bump(t.units, p.u)
      // 看到了哪一段、待了多久。老版本的页面没记这两样，不算进来
      if (p.full) { t.full++; for (let i = 0; i <= p.far; i++) t.seen[i]++; bump(t.stay, String(p.stay)) }
      for (const k in p.did) if (on(k)) bump(t.did, k)
      if (p.ready) (t.ready[p.dev] ??= []).push(p.ready)
    }
    // 先按人去重再数：一个人连着报五次错，算一个
    const bad: Record<string, { name: string; n: number; note: string; dev: string; people: Set<unknown>; times: number; at: number }> = {}
    for (const x of odd) if (x.at >= a && x.at < b && counts(x.p, own)) { const k = [x.name, x.n, x.note, x.name === 'error' ? x.dev : ''].join('|'), y = bad[k] ??= { name: x.name, n: x.n, note: x.note, dev: x.dev, people: new Set(), times: 0, at: 0 }; y.people.add(x.p ?? x); y.times++; y.at = x.at }
    // 交题没成的人：点了提交没成（fail），或者中途保存时没有答话（no_answer）
    const failed = new Set(odd.filter(x => x.at >= a && x.at < b && counts(x.p, own) && (x.name === 'fail' ? !x.note : x.name === 'no_answer' && / entry$/.test(x.note))).map(x => x.p ?? x)).size
    const ready = Object.fromEntries(Object.entries(t.ready).map(([k, l]) => { l.sort((x, y) => x - y); return [k, [l.length, mid(l, .5), mid(l, .9)]] }))
    return { ...t, hosts: Object.fromEntries(Object.entries(t.hosts).sort((x, y) => y[1] - x[1]).slice(0, 12)), ready, failed, bad: Object.values(bad).map(x => ({ ...x, people: x.people.size })).sort((x, y) => y.people - x.people).slice(0, 60) }
  }
  /** 从 from 起每 step 一格，这一段里第一次打开落在哪一格 */
  function bars(a: number, b: number, own: boolean, from: number, step: number, n: number) {
    const l = Array<number>(n).fill(0)
    for (const p of people) if (counts(p, own)) { const t = p.opens.find(o => o >= a && o < b); if (t !== undefined) { const i = Math.floor((t - from) / step); if (i >= 0 && i < n) l[i]++ } }
    return l
  }
  // 交上来的题，收件台里有几道就是几道；撤回的不在内
  type Q = { no: number; made: number; mark: string; wall: number | null; hung: number | null; opened?: number | null; form: Record<string, any>; whole: boolean }
  const load = () => (db.prepare(`SELECT e.*, v.form FROM entries e JOIN versions v ON v.no = e.no AND v.v = e.version WHERE e.state = 'in' ORDER BY e.no`).all() as any[]).map((x): Q => { const form = JSON.parse(x.form); return { ...x, made: x.made_at, form, whole: !lacking(form).length } })
  const wholeAt = new Map<number, number>()                                     // 哪一刻写完整的，找过一次就不会变
  const since_ = (no: number, now: number) => { if (!wholeAt.has(no)) wholeAt.set(no, (db.prepare('SELECT at, form FROM versions WHERE no = ? ORDER BY v').all(no) as { at: number; form: string }[]).find(v => !lacking(JSON.parse(v.form)).length)?.at ?? now); return wholeAt.get(no)! }
  // 一段里交上来的
  function asked(all: Q[], a: number, b: number) {
    const here = all.filter(x => x.made >= a && x.made < b), roles = table(), fields = table(), n = (f: (x: Q) => unknown) => here.filter(f).length
    for (const x of here) { bump(roles, x.form.role); for (const w of new Set<string>(String(x.form.domain ?? '').split(/[、，,;；/|\s]+/).filter(Boolean))) bump(fields, w) }
    return { n: here.length, whole: n(x => x.whole), hung: n(x => x.hung), opened: n(x => x.opened), made: here.map(x => x.made), roles, fields: Object.entries(fields).sort((x, y) => y[1] - x[1]).slice(0, 40) }
  }
  // 不管看哪一段都一样的：每天几道、每个院系一共几道、还没看过的等了多久
  function desk(all: Q[], now: number) {
    const days = table<[number, number]>(), depts = table()
    for (const x of all) { (days[midnight(x.made)] ??= [0, 0])[x.whole ? 0 : 1]++; bump(depts, x.form.department) }
    return { n: all.length, days, depts, waiting: all.filter(x => x.whole && !x.mark).map(x => [x.no, since_(x.no, now)]).sort((x, y) => x[1] - y[1]) }
  }

  return function board({ range, own, now, push, since }: Ask) {
    fold(); since = Math.min(since, now)
    const d0 = midnight(now), first = people.find(p => counts(p, own) && p.opens[0] >= since)?.opens[0] ?? 0, start = Math.max(since, first || now), all = load()
    const [a0, b] = ({ yesterday: [d0 - DAY, d0], week: [Math.max(d0 - 6 * DAY, start), now], push: [Math.min(push || now, now), now], all: [start, now] } as Record<string, number[]>)[range] ?? [d0, now], a = Math.max(a0, since)
    // 和前一段比。推文那一项比的是发出前同样长的一段；那时候站还没开，就不比
    const back = ({ week: 7 * DAY, push: b - a, all: 0 } as Record<string, number>)[range] ?? DAY, was = back && (range === 'push' ? a - back >= start : b - back > start) ? [Math.max(a0 - back, since), b - back] : null
    // 图：一天出头以内按小时一格，再长按天。推文那一项从发出以前画起，看得出是从哪一刻涨起来的
    const long = range === 'week' || (/push|all/.test(range) && b - a > 1.25 * DAY), step = long ? DAY : HOUR, grid = (t: number) => (long ? midnight(t) : Math.floor(t / HOUR) * HOUR)
    const from = grid(range === 'push' ? Math.max(a - (long ? 3 * DAY : Math.min(Math.max(b - a, 3 * HOUR), 12 * HOUR)), Math.min(start, a)) : a0), n = /today|yesterday/.test(range) ? 24 : Math.floor((b - 1 - from) / step) + 1
    const chart = { from, step, now: bars(a, b, own, from, step, n), before: range === 'push' ? bars(from, a, own, from, step, n) : null, was: was && range !== 'push' ? bars(was[0], from - back + n * step, own, from - back, step, n) : null }
    // 一天里几点来的人多：长的那几段才画，一行一天，一格一小时
    const d1 = midnight(a), hours = long ? { from: d1, n: bars(a, b, own, d1, HOUR, (Math.floor((b - 1 - d1) / DAY) + 1) * 24) } : null
    // 推文发出前那一天平均每小时多少人：发出很久以后，前面没有同样长的一段可比，就比这个
    const lead0 = Math.max(a - DAY, start), lead = range === 'push' && lead0 < a ? { n: bars(lead0, a, own, lead0, a - lead0, 1)[0], ms: a - lead0 } : null
    return { at: now, range, lead, win: [a, b], was, start, first, fullFrom: people.find(p => p.full)?.opens[0] ?? 0, chart, hours, now: tally(a, b, own), before: was && tally(was[0], was[1], own), alert: tally(now - DAY, now, false), q: asked(all, a, b), qBefore: was && asked(all, was[0], was[1]), desk: desk(all, now) }
  }
}

if (workerData?.board) {
  const boards = new Map<string, ReturnType<typeof open>>()
  parentPort!.on('message', ({ id, path, q }) => { try { if (!boards.has(path)) boards.set(path, open(path)); parentPort!.postMessage({ id, v: boards.get(path)!(q) }) } catch (e) { parentPort!.postMessage({ id, bad: String((e as Error).stack) }) } })
}
