// 征题站的服务端：一个进程、一个 SQLite 文件，只占一个路径前缀（/challenge），不依赖平台其余部分。
// 没有账号。交了题得到一条私人链接，凭它看和改；链接由题号和服务器密钥算出来，库里不存。
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { send as post, smtp } from '../src/mail.ts'
import { qr } from '../src/qr.ts'
import * as art from './art.ts'
import * as door from './door.ts'
import { env } from './mount.ts'
import * as share from './share.ts'
import * as sso from './sso.ts'
import * as board from './stats.ts'
import * as talk from './talk.ts'
import { campus, check, fields, isOut, labels, lacking, openUp, pics, plain, refuse, TALK, upload } from './page/form.js'
import { gifts, moments } from './page/gifts.js'

const here = import.meta.dirname
const standalone = !!process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
const BASE = env.BASE ?? '/challenge', PORT = Number(env.PORT || 4700), HOST = env.HOST || '127.0.0.1', SOCK = env.SOCK || ''   // 填了 SOCK 就听这个文件，不开端口；换版时蓝绿两份各听各的，见 run.sh
const ORIGIN = (env.ORIGIN || `http://${HOST}:${PORT}`).replace(/\/+$/, ''), HOME = ORIGIN + BASE + '/'
const ALSO = (env.ALSO || '').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean)   // 备用入口；信和二维码里写的始终是 ORIGIN
const DATA = resolve(env.DATA_DIR || join(here, '../data/launch')), DEV = env.DEV === '1'
const CLOSE = Date.parse(env.CLOSE_AT || '2027-01-13T00:00:00+08:00')
const CONTACT = env.CONTACT || '', NOTIFY = (env.NOTIFY_TO || '').split(',').map(x => x.trim()).filter(Boolean)
const NOTIFY_WAIT = Number(env.NOTIFY_WAIT ?? 12e4), NUDGE_WAIT = Number(env.NUDGE_WAIT ?? 9e5), REPLY_WAIT = Number(env.REPLY_WAIT ?? 6e5)
const HOPS = Number(env.TRUST_PROXY || 0)                                      // 前面有几层自己人的代理；从右往左数第几个地址是访客
const DESK = new Map((env.DESK_KEYS || '').split(',').map(x => x.trim().split(':')).filter(x => x.length === 2 && x[1].length >= 12) as [string, string][])
const NAME = door.contest, DAY = 864e5, day = (ms: number) => new Date(ms + 8 * 36e5).toISOString().slice(0, 10), clock = (ms: number) => new Date(ms + 8 * 36e5).toISOString().slice(0, 16).replace('T', ' ')

// 默认只收校内，见 door.ts
const OPEN = door.open
if (OPEN) openUp()

// ---- 库 ---------------------------------------------------------------------------
for (const d of ['backup', 'backup/files', 'backup/pics', 'files', 'pics', 'art', 'wall']) mkdirSync(join(DATA, d), { recursive: true, mode: 0o700 })
const file = (name: string) => join(DATA, name)
if (!existsSync(file('secret'))) writeFileSync(file('secret'), randomBytes(32).toString('hex'), { mode: 0o600 })
const SECRET = readFileSync(file('secret'), 'utf8').trim()
const db = new DatabaseSync(file('challenge.db'))
chmodSync(file('challenge.db'), 0o600)
db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'))
const has = new Set((db.prepare('PRAGMA table_info(entries)').all() as { name: string }[]).map(x => x.name))
for (const c of ['wall INTEGER', 'hung INTEGER', 'via INTEGER', 'given INTEGER', 'moments INTEGER', 'mark_by TEXT', 'mark_at INTEGER', 'mark_seen INTEGER', 'shut INTEGER', 'why TEXT', 'sso TEXT', 'open INTEGER', 'opened INTEGER', 'open_at INTEGER', 'open_why TEXT', 'open_sure INTEGER', "held TEXT NOT NULL DEFAULT ''"]) if (!has.has(c.split(' ')[0])) db.exec(`ALTER TABLE entries ADD COLUMN ${c}`)   // 旧库补列
db.exec('CREATE INDEX IF NOT EXISTS entries_via ON entries(via); CREATE INDEX IF NOT EXISTS entries_sso ON entries(sso)')
for (const c of ['who', 'kind']) if (!(db.prepare('PRAGMA table_info(events)').all() as { name: string }[]).some(x => x.name === c)) db.exec(`ALTER TABLE events ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`)
const prepared = new Map<string, ReturnType<typeof db.prepare>>()
const sql = (text: string) => prepared.get(text) ?? (prepared.set(text, db.prepare(text)), prepared.get(text)!)
const one = <T = any>(text: string, ...v: SQLInputValue[]) => sql(text).get(...v) as T | undefined
const all = <T = any>(text: string, ...v: SQLInputValue[]) => sql(text).all(...v) as T[]
const run = (text: string, ...v: SQLInputValue[]) => sql(text).run(...v)
// 发信、画图、备份，同一时刻只能有一个进程做：换版时新旧两个会同时开着，都做的话图画两遍、后画完的那个还会把图删掉。
// 锁是一份空库上一直不提交的独占事务，谁拿到谁做；进程一没，不管怎么没的，系统当场收回，另一个接着做
const turn = new DatabaseSync(file('turn')); let leading = false, leaving = false
function lead() {
  if (leading || leaving) return !leaving
  try { turn.exec('BEGIN EXCLUSIVE') } catch { return false }
  leading = true; run(`UPDATE art SET state = 'waiting' WHERE state = 'making'`); setImmediate(deliver)   // 接手：上一个没画完的重新排，该寄的马上寄
  return true
}
function together<T>(fn: () => T): T { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e } }

type Entry = { no: number; state: string; email: string; email_ok: number | null; version: number; u: string; src: string; made_at: number; at: number; mark: string; note: string; wall: number | null; hung: number | null; via: number | null; given: number | null; moments: number | null; mark_by: string | null; mark_at: number | null; mark_seen: number | null; shut: number | null; why: string | null; sso: string | null; open: number | null; opened: number | null; open_at: number | null; open_why: string | null; open_sure: number | null; held: string }
type Form = Record<string, any>
const mac = (text: string, n = 22) => createHmac('sha256', SECRET).update(text).digest('base64url').slice(0, n)
const same = (a: string, b: string) => { const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y) }
const keyOf = (no: number) => `${no}.${mac('entry ' + no)}`, proof = (no: number, email: string) => mac(`mail ${no} ${email}`, 16)
const entryBy = (key: string) => { const no = Number(/^(\d{1,9})\./.exec(key)?.[1]); return no && same(key, keyOf(no)) ? one<Entry>('SELECT * FROM entries WHERE no = ?', no) : undefined }
const formOf = (x: { no: number; version: number }): Form => JSON.parse(one<{ form: string }>('SELECT form FROM versions WHERE no = ? AND v = ?', x.no, x.version)!.form)
// 服务端自己记的。登录成没成、谁进了收件台，带上访客的短码，看板才数得出是几个人、把自己人分出去；带题号的几样不带，免得看得出哪串访问是谁
const asking = new AsyncLocalStorage<Ctx>()
function log(name: string, note = '') {
  const c = asking.getStore(), own = name === 'desk_login'
  if (c && (own || /^sso_(go|in|no|down)$/.test(name))) { settle(); run(`INSERT INTO events(at, sid, name, note, dev, who, kind) VALUES (?, 'server', ?, ?, ?, ?, ?)`, Date.now(), name, note, deviceOf(c.req.headers['user-agent']), whoOf(c), own ? 'own' : kindOf(c)) }      // 攒着的先写下去：他打开页面在先，登录在后
  else run(`INSERT INTO events(at, sid, name, note) VALUES (?, 'server', ?, ?)`, Date.now(), name, note)
}

// ---- 收、发 --------------------------------------------------------------------------
class Oops extends Error { status: number; more: object; constructor(status: number, message: string, more: object = {}) { super(message); this.status = status; this.more = more } }
const fail = (status: number, message: string, more?: object): never => { throw new Oops(status, message, more) }
type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; path: string; ip: string }
const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'SAMEORIGIN' }
function reply(c: Ctx, status: number, body: string | Buffer, type: string, more: Record<string, string> = {}) {
  let data = Buffer.from(body as string), extra = {}
  if (data.length > 1400 && /text|json|javascript|svg/.test(type) && /\bgzip\b/.test(String(c.req.headers['accept-encoding']))) { data = gzipSync(data); extra = { 'content-encoding': 'gzip', vary: 'accept-encoding' } }
  c.res.writeHead(status, { ...SAFE, 'content-type': type, 'cache-control': 'no-store', ...more, ...extra, 'content-length': data.length })
  c.res.end(c.req.method === 'HEAD' ? undefined : data)
}
const json = (c: Ctx, value: unknown, status = 200, more = {}) => reply(c, status, JSON.stringify(value), 'application/json; charset=utf-8', more)
async function body(c: Ctx, most: number) {
  const parts: Buffer[] = []
  let n = 0
  for await (const x of c.req) { if ((n += x.length) > most) fail(413, '内容太长了，删短一些再交。'); parts.push(x) }
  return Buffer.concat(parts)
}
const strange = (c: Ctx) => { const from = c.req.headers.origin; return !!from && from !== ORIGIN && !ALSO.includes(from) && !(DEV && from.replace(/^https?:\/\//, '') === c.req.headers.host) }      // 别的网站发来的
async function read(c: Ctx): Promise<any> {
  if (strange(c)) fail(403, '请在征题页里操作。')
  try { const v = JSON.parse((await body(c, 262144)).toString()); if (v && typeof v === 'object') return v } catch (e) { if (e instanceof Oops) throw e }
  return fail(400, '没有读懂这次请求，请刷新后再试。')
}
// ponytail: 次数记在内存里，重启清零。单进程够用；要开多个进程时挪到库里。
const hits = new Map<string, number[]>()
function limit(key: string, most: number, ms: number, say = '太快了，过一会儿再试。') {
  const now = Date.now(), list = (hits.get(key) ?? []).filter(t => now - t < ms)
  if (list.length >= most) fail(429, say)
  list.push(now); hits.set(key, list)
}
setInterval(() => { for (const [k, v] of hits) if (Date.now() - v.at(-1)! > DAY) hits.delete(k) }, 36e5).unref()

// ---- 收题 ----------------------------------------------------------------------------
const pause = () => (existsSync(file('pause.txt')) ? readFileSync(file('pause.txt'), 'utf8').trim() || '暂时收不了题，请过一会儿再来。写好的内容还在你这台设备上。' : '')
function mustOpen() { const why = pause(); if (why) fail(503, why); if (Date.now() >= CLOSE) fail(410, '征题已经截止。') }
const filesOf = (no: number) => all<{ id: number; name: string; size: number }>('SELECT id, name, size FROM files WHERE no = ? AND got = size ORDER BY id', no)
const view = (x: Entry, form = formOf(x)) => ({ open: !x.open ? '' : x.opened ? 'on' : x.held === LOGIN ? 'login' : x.held === share.DOUBT ? 'ask' : x.held ? 'wait' : x.open_why ? 'no' : '', openWhy: x.held || (x.open_why ?? ''), files: filesOf(x.no), pics: picsOf(x.no), art: artOf(x.no), no: x.no, key: keyOf(x.no), state: x.state, form, lacking: lacking(form), made: x.made_at, at: x.at, version: x.version, email: x.email, checked: !!x.email_ok, sso: !!x.sso, wall: x.hung ? 'up' : x.wall && !x.shut ? 'asked' : '', why: x.shut ? x.why : '', hall: !!x.opened && x.shut === null, share: shareOf(x), said: saidOf(x, form), agreed: !!x.open, openIn: stuckAt(x, form), openLogin: !!x.open && !x.opened && !x.sso && !x.email_ok && !isOut(form.role) })
// 没放出去是因为哪一栏：他自己删得掉的，页面直接带他过去
const stuckAt = (x: Entry, form: Form) => (x.open && !x.opened && x.held ? share.OPEN.find(k => share.risky({ [k]: form[k], contact: form.contact })) ?? '' : '')
function queue(no: number, to: string, subject: string, text: string, wait = 0) { run('INSERT INTO mail(no, to_addr, subject, body, next_at, made_at) VALUES (?, ?, ?, ?, ?, ?)', no, to, subject, text, Date.now() + wait, Date.now()); setTimeout(deliver, wait + 50).unref() }   // 晚响一点，免得早一毫秒醒来说“还没到点”
const linkOf = (no: number, email: string) => `${HOME}#k=${keyOf(no)}&m=${proof(no, email)}`
const sign = () => `\n\n${NAME}\n${HOME}${CONTACT ? `\n联系组委会：${CONTACT}` : ''}`
// 给出题人的信。留了名字、还没写完的，先等一刻钟：多半正在写。写完了只寄一封“收到了”；走开了才寄“接着写”。没寄出的那封跟着内容重写
function letters(x: Entry, form: Form, fresh: boolean) {
  const miss = lacking(form)
  if (run(`DELETE FROM mail WHERE no = ? AND sent_at IS NULL AND tries = 0 AND subject <> '你交过的题目' AND subject NOT LIKE '第 % 题有新回复：%' AND to_addr NOT IN (SELECT value FROM json_each(?))`, x.no, JSON.stringify(NOTIFY)).changes) fresh = true
  if (fresh) queue(x.no, x.email, `${miss.length ? '先记下了' : '收到你的题目'}：${form.title}`, `${form.contact}，你好：\n\n${miss.length ? `你的问题先记下了，编号 ${x.no}。` : `你的题目已经收到，编号 ${x.no}。`}\n\n${form.title}\n\n${miss.length ? `还差「${miss.join('」「')}」。点开下面的链接接着写，写清楚了，你的题卡当场就刻出来。` : `请点开下面的链接，确认这是你的${campus(x.email) ? '清华' : ''}邮箱。以后想修改，也从这里进。`}截止前可以随时改。\n\n${linkOf(x.no, x.email)}\n\n这条链接只属于你，能看到和修改全部内容，请不要转发。${sign()}`, miss.length ? NUDGE_WAIT : 0)
  // 抄送晚两分钟发：交完以后接着点的几项、连着改的几次，合成一封
  for (const to of NOTIFY) { run('DELETE FROM mail WHERE no = ? AND to_addr = ? AND sent_at IS NULL AND tries = 0', x.no, to); queue(x.no, to, `[征题 ${x.no}${x.version > 1 ? ` · 第 ${x.version} 版` : ''}] ${form.department} ${form.contact}：${form.title}`, `${plain(form)}\n\n收到时间 ${clock(x.at)}，来自 ${unitName(x.u) || '首页'}${x.src ? ` / ${x.src}` : ''}\n如有附件，在收件台里下载：${HOME}desk`, miss.length ? NUDGE_WAIT : NOTIFY_WAIT) }
}
async function create(c: Ctx) {
  const b = await read(c)
  mustOpen()
  const idem = String(b.idem ?? '')
  if (!/^[\w-]{16,64}$/.test(idem) || b.website) fail(400, '没有读懂这次请求，请刷新后再试。')
  const before = one<Entry>('SELECT * FROM entries WHERE idem = ?', idem)      // 断网重试、连点两下，都回到同一题
  if (before) return json(c, view(before))
  const { form, errors } = check(b.form)
  if (Object.keys(errors).length) fail(422, Object.values(errors)[0] as string, { errors })
  if (!b.agree) fail(422, '请先看过并同意信息使用说明。', { errors: { agree: '请先勾选' } })
  limit('new ' + c.ip, 1500, 36e5)                                             // 全校可能共用几个出口，代理没配好时更是所有人一个地址，所以放得很宽，只防脚本狂刷
  limit('new ' + form.email, 20, DAY, '这个邮箱今天交得太多了，明天再来，或者直接联系组委会。')
  const now = Date.now(), u = /^\d{3}$/.test(b.u) ? b.u : '', src = String(b.src ?? '').replace(/[^\w-]/g, '').slice(0, 20)
  const x = together(() => {
    const no = Number(run('INSERT INTO entries(idem, email, u, src, via, sso, made_at, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', idem, form.email, u, src, byCard(b.via)?.no ?? null, meOf(c)?.id ?? null, now, now).lastInsertRowid)
    run('INSERT INTO versions(no, v, at, form) VALUES (?, 1, ?, ?)', no, now, JSON.stringify(form))
    if (b.open === true && share.show()) { run('UPDATE entries SET open = ? WHERE no = ?', now, no); release(no, form) }
    const x = one<Entry>('SELECT * FROM entries WHERE no = ?', no)!
    letters(x, form, true)
    return x
  })
  if (b.art) wantArt(x.no, form)
  json(c, view(x, form), 201)
}
const mine = (c: Ctx) => entryBy(String(c.req.headers['x-key'] ?? '')) ?? fail(404, '这条链接不对，或者题目已经撤回。')
async function change(c: Ctx) {
  const b = await read(c), x = mine(c)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  mustOpen()
  const { form, errors } = check(b.form)
  if (Object.keys(errors).length) fail(422, Object.values(errors)[0] as string, { errors })
  if (b.version !== x.version) fail(409, '这道题在别处改过了。', { now: view(x) })
  if (JSON.stringify(form) === JSON.stringify(formOf(x))) return json(c, view(x, form))
  if (x.version >= 300) fail(429, '改得太多次了，请联系组委会。')
  const now = Date.now(), moved = form.email !== x.email
  const y = together(() => {
    run('INSERT INTO versions(no, v, at, form) VALUES (?, ?, ?, ?)', x.no, x.version + 1, now, JSON.stringify(form))
    run(`UPDATE entries SET version = version + 1, at = ?, email = ?, email_ok = ${moved ? 'NULL' : 'email_ok'} WHERE no = ?`, now, form.email, x.no)
    if (form.title !== formOf(x).title || lacking(form).length) run('UPDATE entries SET hung = NULL WHERE no = ?', x.no)   // 题目改了，画廊里先取下来，组委会重新看过再挂
    release(x.no, form, share.OPEN.some(k => String(form[k] ?? '') !== String(formOf(x)[k] ?? '')))
    const y = one<Entry>('SELECT * FROM entries WHERE no = ?', x.no)!
    letters(y, form, moved || (!!lacking(formOf(x)).length && !lacking(form).length)); saidMail(x.no)
    return y
  })
  if (b.art) wantArt(y.no, form)
  json(c, view(y, form))
}
// 撤回就把写过的内容和联系方式从库里删掉，只留题号和时间
function withdraw(c: Ctx) {
  const x = mine(c), had = all<{ id: number }>('SELECT id FROM files WHERE no = ?', x.no), drawn = all<{ id: number }>('SELECT id FROM art WHERE no = ?', x.no), shots = picsIn(x.no)
  if (x.state === 'in') together(() => {
    run('DELETE FROM files WHERE no = ?', x.no); run('DELETE FROM pics WHERE no = ?', x.no); run('DELETE FROM art WHERE no = ?', x.no); run('DELETE FROM likes WHERE no = ?', x.no)
    run(`UPDATE entries SET state = 'out', email = '', email_ok = NULL, sso = NULL, note = '', wall = NULL, hung = NULL, shut = NULL, why = NULL, open = NULL, opened = NULL, open_at = NULL, open_why = NULL, held = '', at = ? WHERE no = ?`, Date.now(), x.no)
    run(`UPDATE versions SET form = '{}' WHERE no = ?`, x.no)
    run('DELETE FROM mail WHERE no = ? AND sent_at IS NULL', x.no); run(`UPDATE mail SET to_addr = '', subject = '', body = '' WHERE no = ?`, x.no)
    run('DELETE FROM replies WHERE no = ?', x.no)
    for (const to of NOTIFY) queue(x.no, to, `[征题 ${x.no}] 已由出题人撤回`, `题号 ${x.no} 已撤回，库里的内容已删除。请同时删掉邮箱里这一题的抄送。`)
  })
  for (const f of had) rmSync(pieces(f.id), { force: true })
  for (const a of drawn) rmSync(plate(a.id), { force: true })
  for (const p of shots) rmSync(picFile(p.id), { force: true })
  rmSync(hangFile(x.no), { force: true }); did(x.no)
  json(c, { ok: true })
}

// ---- 点赞：题卡上的码扫进来、画廊、排行榜，三处都能点。一台设备对一道题只算一个，登录了就按人算，换设备也还是一个；再点一下就收回 ----
const cardOf = (no: number) => `${no}-${mac('card ' + no, 6)}`
const byCard = (code: unknown) => { const m = /^(\d{1,9})-([\w-]{6})$/.exec(String(code ?? '')); return m && same(m[2], mac('card ' + m[1], 6)) ? one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in'`, Number(m[1])) : undefined }
const likesOf = (no: number) => one<{ n: number }>('SELECT COUNT(*) AS n FROM likes WHERE no = ?', no)!.n
// 给组委会发纪念品时看的：这些赞里几个是登录的人点的；没登录的来自几处网络（换一天算另一处），点得最多的一处有几个。一处点出一二十个，就该问一句
const crowdOf = (no: number) => one<{ known: number; nets: number; most: number }>(`SELECT (SELECT COUNT(*) FROM likes WHERE no = ?1 AND who LIKE 's:%') AS known, COUNT(*) AS nets, COALESCE(MAX(k), 0) AS most FROM (SELECT COUNT(*) AS k FROM likes WHERE no = ?1 AND who NOT LIKE 's:%' GROUP BY substr(net, 1, 8))`, no)!
// 访客从哪儿来。IPv6 一户拿到的是一整段地址，换着用也算同一处
function place(ip: string) {
  if (!ip.includes(':') || ip.includes('.')) return ip
  const [a, b] = ip.split('::'), head = a.split(':'), tail = b ? b.split(':') : []
  return [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].slice(0, 4).join(':')
}
const shareOf = (x: Entry) => ({ code: cardOf(x.no), likes: likesOf(x.no), brought: one<{ n: number }>(`SELECT COUNT(*) AS n FROM entries WHERE via = ? AND state = 'in'`, x.no)!.n, given: x.given ?? 0, moments: !!x.moments })
async function like(c: Ctx) {
  const b = await read(c), code = String(b.c ?? ''), unit = units.some(u => u[0] === code), x = unit ? undefined : byCard(code), id = String(b.id ?? ''), now = Date.now()
  if (!(unit || x) || !/^[0-9a-f]{32}$/.test(id)) return fail(404, '没有找到这张题卡，可能已经撤回了。')
  limit('like ' + c.ip, 3000, DAY, '今天点得太多了，明天再来。')
  // 真题记在 likes，拟题示例记在 unit_likes，规矩一样
  const [table, col, key] = unit ? ['unit_likes', 'n', code] : ['likes', 'no', x!.no], me = meOf(c), device = mac('like ' + id, 16), who = me ? 's:' + mac('like sso ' + me.id, 16) : device
  const count = (more = '', ...v: SQLInputValue[]) => one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ? ${more}`, key, ...v)!.n
  if (b.on === false) run(`DELETE FROM ${table} WHERE ${col} = ? AND who IN (?, ?)`, key, who, device)
  else {
    // 设备号、学工号和网络都只存算过的短码，认不出人。没登录的，同一个网络、同一种手机一天最多算二十个，同一个网络三十个，比送 T 恤的那一档少，一台电脑刷不出来；一间宿舍、一个实验室够用。满了照实说，登录了就不受这个限
    const net = mac(`net ${day(now)} ${place(c.ip)}`, 8), kind = net + mac('ua ' + c.req.headers['user-agent'], 4), full = `这个网络上今天给它点得太多了，换个网络${sso.shown() ? '，或者登录以后' : ''}再点。`
    if (me) run(`DELETE FROM ${table} WHERE ${col} = ? AND who = ?`, key, device)       // 登录前在这台设备上点过的，换成本人的，不算两个
    else if (count(`AND net = ? AND who <> ?`, kind, who) >= 20 || count(`AND substr(net, 1, 8) = ? AND who <> ? AND who NOT LIKE 's:%'`, net, who) >= 30) fail(429, full)
    run(`INSERT OR IGNORE INTO ${table}(${col}, who, net, at) VALUES (?, ?, ?, ?)`, key, who, kind, now)
  }
  json(c, { likes: count() })
}

// ---- 画廊：首页晾着的题卡。本人点了“挂出去”、组委会看过，两样都有才出现；只有题目、卡面和院系，没有名字 ----
// 哪些题能摆出来（画廊、排行榜、问题广场、扫码看到的题面）：同意公开展示、已经放出去的；或者本人点了“挂出去”、组委会看过的，那种只有题目、卡面和院系。
// 换规矩只改这两行，两行说的是同一件事。卡面的图另算：点过“挂出去”、看过的才有，没有就用月亮
// 首页的画廊和榜，组委会说了算（HALL）：公开了的直接在；点过“不挂”“拿下来”的（shut 有数）就不在，问题广场里还有。出题人再点一次，shut 记成 0，等组委会重新看过才回来
const SHOWN = `state = 'in' AND (opened IS NOT NULL OR (wall IS NOT NULL AND hung IS NOT NULL))`, shown = (x: Entry) => x.state === 'in' && !!(x.opened || (x.wall && x.hung))
const HALL = `state = 'in' AND ((opened IS NOT NULL AND shut IS NULL) OR (wall IS NOT NULL AND hung IS NOT NULL))`
const faceOf = (x: Entry) => (x.wall && x.hung && existsSync(hangFile(x.no)) ? hangLink(x.no) : ''), fromOf = (f: Form) => (isOut(f.role) ? f.role : f.department) as string
const hangFile = (no: number) => file(`wall/${no}.jpg`), hangLink = (no: number) => `wall/${no}.${mac('wall ' + no, 16)}`
async function hang(c: Ctx) {
  const x = mine(c)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  if (c.req.method === 'DELETE') { run('UPDATE entries SET wall = NULL, hung = NULL, shut = CASE WHEN shut IS NULL THEN NULL ELSE 0 END, why = NULL WHERE no = ?', x.no); rmSync(hangFile(x.no), { force: true }) }
  else {
    if (lacking(formOf(x)).length) fail(422, '题目写完整、题卡刻好，就能挂了。')
    // 卡面的小图由页面画好送来，所以要人看过才挂
    const b = await body(c, 260e3)
    if (b.subarray(0, 3).toString('hex') !== 'ffd8ff') fail(422, '卡面没有传好，请再点一次。')
    writeFileSync(hangFile(x.no), b, { mode: 0o600 }); run('UPDATE entries SET wall = ?, hung = NULL, shut = CASE WHEN shut IS NULL THEN NULL ELSE 0 END, why = NULL WHERE no = ?', Date.now(), x.no)
  }
  json(c, view(one<Entry>('SELECT * FROM entries WHERE no = ?', x.no)!))
}
// 收得多了才报数，刚开始冷清时不报。写完整的有几道，要把每一份都读一遍，半分钟数一次
let whole = { at: 0, n: 0 }
const unitLikes = () => Object.fromEntries(all<{ n: string; k: number }>('SELECT n, COUNT(*) AS k FROM unit_likes GROUP BY n').map(x => [x.n, x.k]))
function gallery(c: Ctx) {
  // 页面开着时每隔一会儿来问一次赞数，只给数
  if (c.url.searchParams.has('likes')) return json(c, { list: Object.fromEntries(all<{ no: number; k: number }>(`SELECT no, COUNT(*) AS k FROM likes WHERE no IN (SELECT no FROM entries WHERE ${HALL}) GROUP BY no`).map(x => [x.no, x.k])), units: unitLikes() }, 200, { 'cache-control': 'no-cache' })
  if (Date.now() - whole.at > 3e4) whole = { at: Date.now(), n: all<{ form: string }>(`SELECT v.form FROM entries e JOIN versions v ON v.no = e.no AND v.v = e.version WHERE e.state = 'in'`).filter(x => !lacking(JSON.parse(x.form)).length).length }
  const up = all<Entry & { likes: number }>(`SELECT *, (SELECT COUNT(*) FROM likes l WHERE l.no = entries.no) AS likes FROM entries WHERE ${HALL} ORDER BY likes DESC, hung DESC LIMIT 300`)
  json(c, { n: whole.n >= 20 ? whole.n : 0, list: up.map(x => { const f = formOf(x); return { no: x.no, title: f.title, from: fromOf(f), src: faceOf(x), code: cardOf(x.no), likes: x.likes, at: x.opened ?? x.hung } }), units: unitLikes() }, 200, { 'cache-control': 'no-cache' })                 // 不让浏览器存着：刚点完赞一刷新，数会少一个
}
// 问题广场的清单和一道题的正文。正文只给同意公开展示、已经放出去的，栏目就是同意里写明的那几栏（share.OPEN），没有姓名和联系方式；拟题示例的正文在页面的 ideas.js 里
const publicOf = (x: Entry, f = formOf(x)) => ({ no: x.no, title: f.title, from: fromOf(f), src: faceOf(x), code: cardOf(x.no), likes: likesOf(x.no), at: x.opened ?? x.hung, ...(x.opened ? { told: true, ...Object.fromEntries(share.OPEN.filter(k => !['title', 'department'].includes(k) && f[k]?.length).map(k => [k, f[k]])), pics: picsOut(x.no) } : {}) })
function questions(c: Ctx) {
  const no = Number(c.url.searchParams.get('no'))
  if (no) { const x = one<Entry>('SELECT * FROM entries WHERE no = ?', no); return x && shown(x) ? json(c, publicOf(x), 200, { 'cache-control': 'no-cache' }) : fail(404, '没有这道题，或者还没有公开。') }
  const list = all<Entry>(`SELECT * FROM entries WHERE ${SHOWN} ORDER BY coalesce(opened, hung) DESC LIMIT 1000`).map(x => { const { problem, tried, data, goal, method, pics: shots = [], ...p } = publicOf(x) as Form; return { ...p, pic: (shots.find((s: Pic) => s.field === 'problem') ?? shots[0])?.src ?? '', say: String(problem ?? '').replace(/([\u3000-\uffef])\s*\n\s*/g, '$1').slice(0, 160) } })
  json(c, { list, units: unitLikes() }, 200, { 'cache-control': 'no-cache' })
}
function hangPicture(c: Ctx, no: number, key: string, desk: boolean) {
  const x = one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in' AND wall IS NOT NULL`, no)
  if (!x || !same(key, mac('wall ' + no, 16)) || (!x.hung && !desk) || !existsSync(hangFile(no))) return missing(c)
  reply(c, 200, readFileSync(hangFile(no)), 'image/jpeg', { 'cache-control': x.hung ? 'public, max-age=300' : 'no-store' })
}
async function confirmMail(c: Ctx) {
  const b = await read(c), x = mine(c)
  if (x.state === 'in' && same(String(b.m ?? ''), proof(x.no, x.email)) && !x.email_ok) { run('UPDATE entries SET email_ok = ? WHERE no = ?', Date.now(), x.no); x.email_ok = Date.now(); release(x.no, formOf(x), !x.opened) }
  json(c, view(x))
}
async function find(c: Ctx) {
  const email = String((await read(c)).email ?? '').trim().toLowerCase()
  if (!campus(email) && !(OPEN && /^\S+@\S+\.\w+$/.test(email))) fail(422, OPEN ? '邮箱好像没写完整' : '请用清华邮箱，结尾是 tsinghua.edu.cn')
  if (!smtp()) fail(503, `现在还发不了邮件${CONTACT ? `，请联系 ${CONTACT}` : ''}。`)
  limit('find ' + email, 3, 36e5, '刚发过，先去邮箱里找找。'); limit('find ' + c.ip, 200, 36e5)
  const list = all<Entry>(`SELECT * FROM entries WHERE email = ? AND state = 'in' ORDER BY no`, email)
  if (list.length) queue(list[0].no, email, '你交过的题目', `你用这个邮箱交过 ${list.length} 道题：\n\n${list.map(x => `${x.no}　${formOf(x).title}\n${linkOf(x.no, email)}`).join('\n\n')}\n\n链接只属于你，请不要转发。${sign()}`)
  json(c, { ok: true })                                                        // 有没有交过都这样答，不泄露谁交了题
}

// ---- 附件：每次一小块，断了从已收到的地方接着传 ----------------------------------------------
type Upload = { id: number; no: number; name: string; size: number; got: number }
const pieces = (id: number) => file('files/' + id)
async function fileStart(c: Ctx) {
  const b = await read(c), x = mine(c), name = String(b.name ?? '').replace(/[\x00-\x1f/\\]/g, ' ').trim().slice(-120), size = Number(b.size)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  mustOpen()
  const why = Number.isSafeInteger(size) && size >= 0 ? refuse(name, size) : '没有读懂这个文件'
  if (why) fail(422, why)
  run('DELETE FROM files WHERE no = ? AND got = 0 AND at < ?', x.no, Date.now() - 3e5)      // 一块都没传上来的空壳，不占份数和大小
  const half = one<Upload>('SELECT * FROM files WHERE no = ? AND name = ? AND size = ? AND got < size', x.no, name, size)
  if (half) return json(c, { id: half.id, got: half.got })
  const has = one<{ n: number; sum: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS sum FROM files WHERE no = ?', x.no)!
  if (has.n >= upload.most) fail(422, `每道题最多 ${upload.most} 份附件。`)
  if (has.sum + size > upload.all) fail(422, `一道题的附件加起来最多 ${upload.all / 1024 ** 2} MB，更大的请写上链接。`)
  const disk = statfsSync(DATA)
  if (disk.bavail * disk.bsize < 2e9 + size) { console.error('disk is nearly full, upload refused'); fail(503, '现在存不下附件，题目已经收好，附件请先写成链接。') }
  json(c, { id: Number(run('INSERT INTO files(no, name, size, at) VALUES (?, ?, ?, ?)', x.no, name, size, Date.now()).lastInsertRowid), got: 0 }, 201)
}
async function filePiece(c: Ctx) {
  const x = mine(c), data = await body(c, upload.piece + 1024), f = one<Upload>('SELECT * FROM files WHERE id = ? AND no = ?', Number(c.url.searchParams.get('id')), x.no)
  if (!f) return fail(404, '没有这份附件。')
  if (Number(c.url.searchParams.get('at')) !== f.got) return json(c, { got: f.got })          // 上一块其实收到了，只是回话丢了
  if (!data.length || f.got + data.length > f.size) fail(422, '这份附件和开始时说的大小对不上。')
  // 盘上可能多出一截上次没记下的，按库里的数截齐再接
  if (f.got === 0) writeFileSync(pieces(f.id), data, { mode: 0o600 }); else { if (statSync(pieces(f.id)).size !== f.got) truncateSync(pieces(f.id), f.got); appendFileSync(pieces(f.id), data) }
  const got = f.got + data.length
  run('UPDATE files SET got = ?, sha = ? WHERE id = ?', got, got === f.size ? createHash('sha256').update(readFileSync(pieces(f.id))).digest('hex') : '', f.id)
  if (got === f.size) run('UPDATE entries SET at = ? WHERE no = ?', Date.now(), x.no)
  json(c, { got })
}
function fileDrop(c: Ctx) {
  const x = mine(c), id = Number(c.url.searchParams.get('id'))
  if (run('DELETE FROM files WHERE id = ? AND no = ?', id, x.no).changes) rmSync(pieces(id), { force: true })
  json(c, view(x))
}

// ---- 写在各栏里的图：页面先压小、重画一遍去掉拍摄信息，一张一个请求。图不像字能先筛一遍，所以题面照常公开，图要组委会看过才跟着出来；
// 没看过的只有本人和组委会看得到。两种链接：本人和收件台用的一直有效，公开的那种要题在公开、图看过了才打得开 ----
type Pic = { id: number; no: number; field: string; w: number; h: number; size: number; say: string; ok: number | null; at: number }
const picFile = (id: number) => file('pics/' + id), picSum = (id: number, out: boolean) => mac(`pic ${out ? 'out ' : ''}${id}`, 16), picsIn = (no: number) => all<Pic>('SELECT * FROM pics WHERE no = ? ORDER BY id', no)
const picOf = (p: Pic, out: boolean) => ({ field: p.field, src: `pic/${p.id}.${picSum(p.id, out)}`, w: p.w, h: p.h, say: p.say }), picsOf = (no: number) => picsIn(no).map(p => ({ id: p.id, ok: !!p.ok, ...picOf(p, false) })), picsOut = (no: number) => picsIn(no).filter(p => p.ok).map(p => picOf(p, true))
const reopen = (no: number) => run('UPDATE entries SET open_at = ? WHERE no = ? AND opened IS NOT NULL', Date.now(), no)      // 取公开清单的地方看这个时间，知道题面变了
async function picAdd(c: Ctx) {
  const x = mine(c), q = c.url.searchParams, field = q.get('field') ?? '', w = Number(q.get('w')), h = Number(q.get('h')); limit('pic ' + c.ip, 1200, 36e5)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  mustOpen()
  if (!pics.fields.includes(field) || ![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 8000)) fail(422, '没有读懂这张图，请再选一次。')
  if (picsIn(x.no).length >= pics.most) fail(422, `每道题最多放 ${pics.most} 张图。`)
  const disk = statfsSync(DATA); if (disk.bavail * disk.bsize < 2e9) { console.error('disk is nearly full, picture refused'); fail(503, '现在存不下图，文字已经收好，图请过一会儿再加。') }
  const b = await body(c, pics.each + 1e5); if (!art.typeOf(b)) fail(422, '请换成 JPG 或 PNG 的图。')
  const id = Number(run('INSERT INTO pics(no, field, w, h, size, at) VALUES (?, ?, ?, ?, ?, ?)', x.no, field, w, h, b.length, Date.now()).lastInsertRowid)
  try { writeFileSync(picFile(id), b, { mode: 0o600 }) } catch (e) { run('DELETE FROM pics WHERE id = ?', id); throw e }
  run('UPDATE entries SET at = ? WHERE no = ?', Date.now(), x.no); json(c, { pics: picsOf(x.no) }, 201)
}
async function picEdit(c: Ctx) {
  const x = mine(c), p = one<Pic>('SELECT * FROM pics WHERE id = ? AND no = ?', Number(c.url.searchParams.get('id')), x.no) ?? fail(404, '没有这张图。'); mustOpen()
  if (c.req.method === 'DELETE') { run('DELETE FROM pics WHERE id = ?', p.id); rmSync(picFile(p.id), { force: true }) }
  else {
    const say = String((await read(c)).say ?? '').replace(/[\x00-\x1f]+/g, ' ').trim().slice(0, 120)
    // 图说也会公开：看出像联系方式、还不能公开的，这张图重新等组委会看
    run('UPDATE pics SET say = ?, ok = CASE WHEN ? THEN NULL ELSE ok END WHERE id = ?', say, share.risky({ title: say, contact: formOf(x).contact }) ? 1 : 0, p.id)
  }
  if (p.ok) reopen(x.no); json(c, { pics: picsOf(x.no) })
}
function picShow(c: Ctx, id: number, sum: string) {
  const p = one<Pic>('SELECT * FROM pics WHERE id = ?', id), own = same(sum, picSum(id, false))
  if (!p || !(own || (same(sum, picSum(id, true)) && p.ok && one('SELECT 1 FROM entries WHERE no = ? AND opened IS NOT NULL', p.no))) || !existsSync(picFile(id))) return missing(c)
  const b = readFileSync(picFile(id)); reply(c, 200, b, art.typeOf(b) || 'application/octet-stream', { 'cache-control': own ? 'private, max-age=86400' : 'public, max-age=600' })
}
async function picsSeen(c: Ctx, who: string) {
  const b = await read(c), no = Number(b.no), ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Number.isSafeInteger).slice(0, 50)      // 只放看到的那几张，后来加的还要再看
  if (!one(`SELECT 1 FROM entries WHERE no = ? AND state = 'in'`, no)) fail(404, '这道题已经撤回了')
  for (const id of ids) run('UPDATE pics SET ok = ? WHERE id = ? AND no = ?', b.ok ? Date.now() : null, id, no)
  if (who !== HELPER) did(no, '看图'); reopen(no); log('desk_pics', `${who} ${no} ${b.ok ? '放' : '收'} ${ids.length}`); json(c, { pics: picsOf(no) })
}

// ---- 配图：进库排队，一次画几张；重启、断网都接得上，画不成就还是月亮 ----------------------------
type Art = { id: number; no: number; title: string; domain: string; state: string; tries: number; error: string; made_at: number; next_at: number }
const plate = (id: number) => file('art/' + id), artLink = (id: number) => `art/${id}.${mac('art ' + id, 16)}`
// making 是马上就画得出来，页面等着它刻；later 是对方没空，或者前面排得太长：题卡先用月亮刻完，画好了再换上
const artOf = (no: number) => {
  const a = one<Art>(`SELECT * FROM art WHERE no = ? ORDER BY id DESC LIMIT 1`, no), was = one<Art>(`SELECT * FROM art WHERE no = ? AND state = 'ready' ORDER BY id DESC LIMIT 1`, no), open = !!a && ['waiting', 'making'].includes(a.state)
  const ahead = open ? one<{ n: number }>(`SELECT COUNT(*) AS n FROM art WHERE state IN ('waiting', 'making') AND id < ?`, a!.id)!.n : 0, making = open && !jam && ahead * usual() / art.lanes < 12e4
  return { on: art.on(), making, later: open && !making, ...(making ? { ago: a!.state === 'making' ? Date.now() - a!.next_at : 0, usual: usual() } : {}), src: a?.state !== 'off' && was ? artLink(was.id) : '', left: Math.max(0, 3 - drawnFor(no)) }
}
// 画过几张。题目留空的那种是出题人自己的图，不占次数
const drawnFor = (no: number) => one<{ n: number }>(`SELECT COUNT(*) AS n FROM art WHERE no = ? AND title <> ''`, no)!.n
// 平常要画多久：最近二十张的中位数，从真的开始画算起。页面照它估进度，不编数
const usual = () => { const t = all<{ n: number }>(`SELECT done_at - next_at AS n FROM art WHERE state = 'ready' AND title <> '' ORDER BY id DESC LIMIT 20`).map(x => x.n).sort((a, b) => a - b); return t[t.length >> 1] || 6e4 }
const artToday = () => one<{ n: number }>('SELECT COALESCE(SUM(tries), 0) AS n FROM art WHERE made_at > ?', Date.now() - DAY)!.n
function wantArt(no: number, form: Form, most = 3) {
  if (lacking(form).length || !art.on() || artToday() >= art.daily || one(`SELECT 1 FROM art WHERE no = ? AND state IN ('waiting', 'making')`, no) || drawnFor(no) >= most) return false
  run('INSERT INTO art(no, title, domain, next_at, made_at) VALUES (?, ?, ?, ?, ?)', no, form.title, form.domain ?? '', Date.now(), Date.now()); setImmediate(paint)
  return true
}
let painting = 0, jam = 0, rest = 0
async function paint() {
  while (lead() && art.on() && painting < art.lanes && Date.now() >= rest) {
    const a = one<Art>(`UPDATE art SET state = 'making', tries = tries + 1, next_at = ? WHERE id = (SELECT id FROM art WHERE state = 'waiting' AND next_at <= ? ORDER BY id LIMIT 1) RETURNING *`, Date.now(), Date.now())
    if (!a) return
    painting++
    art.draw(a.title, a.domain).then(b => {
      writeFileSync(plate(a.id) + '.tmp', b, { mode: 0o600 }); renameSync(plate(a.id) + '.tmp', plate(a.id))
      if (!run(`UPDATE art SET state = 'ready', done_at = ?, error = '' WHERE id = ? AND state = 'making'`, Date.now(), a.id).changes) rmSync(plate(a.id), { force: true })   // 画着的时候题撤回了
      if (jam) console.log('art: 又画得出来了'); jam = 0
    }).catch(e => {
      const why = String(e.message).slice(0, 300)
      // 对方没空：这次不算，整条队歇一歇再来，从十五秒起翻倍，最多五分钟；等了三天还没画成才放弃
      if (e.busy && Date.now() - a.made_at < 3 * DAY) {
        const ms = Math.min(3e5, art.pause * 2 ** jam); rest = Date.now() + ms; setTimeout(paint, ms + 20).unref(); if (!jam++) console.error('art: 对方没空，先排着', why)
        return void run(`UPDATE art SET state = 'waiting', tries = tries - 1, error = ? WHERE id = ? AND state = 'making'`, why, a.id)
      }
      run(`UPDATE art SET state = ?, next_at = ?, error = ? WHERE id = ? AND state = 'making'`, a.tries >= art.TRIES || e.final || e.busy ? 'failed' : 'waiting', Date.now() + 2e4 * 3 ** (a.tries - 1), why, a.id); console.error('art', a.id, why)
    }).finally(() => { painting--; paint() })
  }
}
lead(); setInterval(paint, 3e3).unref()
// 出题人拿自己的图做题卡：页面上裁成方的送来，换一次就顶掉上一张
async function ownArt(c: Ctx) {
  const x = mine(c); limit('pic ' + c.ip, 1200, 36e5)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  mustOpen(); const b = await body(c, 1e6); if (!art.typeOf(b)) fail(422, '请换成 JPG 或 PNG 的图。')
  for (const a of all<{ id: number }>(`SELECT id FROM art WHERE no = ? AND title = ''`, x.no)) { run('DELETE FROM art WHERE id = ?', a.id); rmSync(plate(a.id), { force: true }) }
  const now = Date.now(), id = Number(run(`INSERT INTO art(no, title, domain, state, next_at, made_at, done_at) VALUES (?, '', '', 'ready', ?, ?, ?)`, x.no, now, now, now).lastInsertRowid)
  try { writeFileSync(plate(id), b, { mode: 0o600 }) } catch (e) { run('DELETE FROM art WHERE id = ?', id); throw e }
  json(c, view(x))
}
async function again(c: Ctx) {
  if (c.url.searchParams.has('own')) return ownArt(c)
  await read(c); const x = mine(c)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  if (!wantArt(x.no, formOf(x))) fail(422, '现在画不了，过一会儿再试。每道题最多画三次。')
  json(c, view(x))
}
function artFile(c: Ctx, id: number, sum: string) {
  if (!same(sum, mac('art ' + id, 16)) || !existsSync(plate(id))) return missing(c)
  const b = readFileSync(plate(id)); reply(c, 200, b, art.typeOf(b) || 'application/octet-stream', { 'cache-control': 'private, max-age=86400' })
}

// ---- 信 ------------------------------------------------------------------------------
let sending = false
async function deliver() {
  if (sending || !smtp() || !lead()) return
  sending = true
  try {
    while (lead()) {
      const m = one(`SELECT * FROM mail WHERE sent_at IS NULL AND tries < 8 AND next_at <= ? ORDER BY next_at, id LIMIT 1`, Date.now())
      if (!m) break
      try { await post(m.to_addr, m.subject, m.body); run(`UPDATE mail SET sent_at = ?, error = '' WHERE id = ?`, Date.now(), m.id) }
      catch (e) { run('UPDATE mail SET tries = tries + 1, next_at = ?, error = ? WHERE id = ?', Date.now() + 3e4 * 2 ** m.tries, String((e as Error).message).slice(0, 300), m.id); console.error('mail', m.id, (e as Error).message) }
    }
  } finally { sending = false }
}
setInterval(deliver, 15e3).unref()

// ---- 埋点：不记姓名、邮箱、题目内容和地址，只记走到哪一步 ----------------------------------
const deviceOf = (ua = '') => (/MicroMessenger/i.test(ua) ? 'wx-' : '') + (/iPhone|iPad/i.test(ua) ? 'ios' : /Android|HarmonyOS|OpenHarmony/i.test(ua) ? 'android' : 'pc')
let counted = one<{ n: number }>('SELECT COUNT(*) AS n FROM events')!.n, noticed = false
// 当天来了几个人：盐、访客地址、机型一起算成短码。盐每天换一把，旧的不留，隔天认不出是同一个人；地址不存。微信的 UA 里带着在用什么网，去掉，免得切一下网就变
let salt = ['', '']
function whoOf(c: Ctx) {
  const today = day(Date.now())
  if (salt[0] !== today) {
    const kept = existsSync(file('salt')) ? readFileSync(file('salt'), 'utf8').split(' ') : []
    salt = [today, kept[0] === today ? kept[1] : randomBytes(32).toString('hex')]; try { writeFileSync(file('salt'), salt.join(' '), { mode: 0o600 }) } catch (e) { console.error('salt', e) }      // 当天重启过，还接得上
  }
  return createHmac('sha256', salt[1]).update(`${c.ip} ${String(c.req.headers['user-agent']).replace(/ (NetType|Language)\/\S+/g, '')}`).digest('base64url').slice(0, 10)
}
// 机器人和自己人照记，看板默认不算。进过收件台的设备留一个记号 cookie，不带身份
const OURS = 'challenge_ours', isOurs = (c: Ctx) => new RegExp(`(?:^|; *)${OURS}=1`).test(c.req.headers.cookie ?? ''), ours = `${OURS}=1; Path=${BASE}/; HttpOnly; SameSite=Lax; Max-Age=31536000${ORIGIN.startsWith('https:') ? '; Secure' : ''}`
const kindOf = (c: Ctx, auto = false) => (auto || /headless|phantom|puppeteer|playwright|lighthouse|spider|crawl|slurp|\bbot\b|bot\/|python|curl|wget|java\/|go-http/i.test(c.req.headers['user-agent'] ?? '') ? 'bot' : isOurs(c) ? 'own' : '')
// 攒一秒写一次：每写一次要等一回盘，一窝蜂来的时候一条一条写，交题的人就得等着
const pile: SQLInputValue[][] = []
function settle() { const list = pile.splice(0); if (list.length) try { together(() => { for (const v of list) run('INSERT INTO events(at, sid, name, n, note, u, src, dev, rel, who, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', ...v) }) } catch (e) { console.error('events', e) } }
setInterval(settle, 1000).unref()                                              // 停下来之前那一次在 backup() 里
async function events(c: Ctx) {
  if (counted > 3e6) { if (!noticed) { noticed = true; console.error('events: 记满三百万条，不再记了，收题不受影响') } return void c.res.writeHead(204, SAFE).end() }   // 有人狂刷时，先保住磁盘
  limit('e ' + c.ip, 3e4, 6e4)
  const b = await read(c), sid = String(b.sid ?? '').slice(0, 24), list = Array.isArray(b.list) ? b.list.slice(0, 40) : [], now = Date.now()
  counted += list.length
  // desk_、sso_ 开头的只有服务端自己记，页面送来的不收
  if (/^[\w-]{8,24}$/.test(sid)) {
    const rest = [String(b.u ?? '').slice(0, 3), String(b.src ?? '').replace(/[^\w-]/g, '').slice(0, 20), deviceOf(c.req.headers['user-agent']), String(b.rel ?? '').slice(0, 8), whoOf(c), kindOf(c, b.auto === true)]
    for (const x of list) if (Array.isArray(x) && /^(?!desk_|sso_)[a-z_]{2,20}$/.test(x[0])) pile.push([now, sid, x[0], Number.isFinite(x[1]) ? Math.round(x[1]) : null, String(x[2] ?? '').slice(0, 200), ...rest])
  }
  c.res.writeHead(204, SAFE).end()
}

// ---- 清华统一身份认证（sso.ts）。登不登录都能交；登录了，这道题记在本人名下，换设备也找得到 ----------------
// 同校别的网站（*.tsinghua.edu.cn）也能往这个域名塞 cookie：塞一个他自己的登录，别人交的题就记到他名下。__Host- 开头的浏览器只收本域名自己写的，条件是 Secure、路径是 /
const ONLY = ORIGIN.startsWith('https:') ? '__Host-' : ''
const cookieOf = (c: Ctx, name: string) => { try { return decodeURIComponent(new RegExp(`(?:^|; *)${ONLY}${name}=([^;]+)`).exec(c.req.headers.cookie ?? '')?.[1] ?? '') } catch { return '' } }
const setCookie = (name: string, v: string, age: number) => `${ONLY}${name}=${encodeURIComponent(v)}; Path=${ONLY ? '/' : BASE + '/'}; HttpOnly; SameSite=Lax; Max-Age=${age}${ONLY && '; Secure'}`
function meOf(c: Ctx): sso.Me | null {
  if (!sso.on()) return null
  const [body = '', sum = ''] = cookieOf(c, 'challenge_me').split('.')
  if (!body || !same(sum, mac('me ' + body)) || one('SELECT 1 FROM outs WHERE sig = ?', sum)) return null
  const { until, ...me } = JSON.parse(Buffer.from(body, 'base64url').toString())
  return until > Date.now() ? me : null
}
// 退出的那一份登录记下来：cookie 就算早先被人抄走，也不能再用
function signedOut(c: Ctx) { if (meOf(c)) { run('DELETE FROM outs WHERE until < ?', Date.now()); run('INSERT OR IGNORE INTO outs VALUES (?, ?)', cookieOf(c, 'challenge_me').split('.')[1], Date.now() + DAY / 2) } }
const away = (c: Ctx, to: string, cookies: string[]) => { c.res.writeHead(303, { ...SAFE, location: to, 'cache-control': 'no-store', 'set-cookie': cookies }).end() }
// 从哪一页来的回哪一页去，后面带上怎么样了：ok 登录好了，no 没登录成，ip 两边看到的网络地址不一样，down 对方连不上。回去以后做什么，page/me.js 自己记着
const cameFrom = (u = '', s = '') => [/^\d{3}$/.test(u) ? u : '', /^[\w-]{1,20}$/.test(s) ? s : '']
const ssoHome = ([u, s]: string[], how: string) => `${HOME}${u}${s && `?s=${s}`}#in=${how}`
async function ssoGo(c: Ctx) {
  limit('sso ' + c.ip, 2e4, 36e5)                                              // 放得很宽：万一全校都从一个地址来，也不能把人挡在登录外面
  const q = c.url.searchParams, from = cameFrom(q.get('u') ?? '', q.get('s') ?? ''), state = randomBytes(18).toString('base64url'), to = q.get('share') === '1' ? 'share' : ''
  if (!await sso.up()) { log('sso_down'); return away(c, to ? shareHome(c, 'down') : ssoHome(from, 'down'), []) }
  log('sso_go')
  away(c, sso.go(state, `${BASE}/sso/back`), [setCookie('challenge_sso', [state, ...from, to].join('|'), 1800)])
}
async function ssoBack(c: Ctx, sent = '') {
  limit('sso ' + c.ip, 2e4, 36e5)
  const [state = '', u, s, to] = cookieOf(c, 'challenge_sso').split('|'), from = cameFrom(u, s), over = setCookie('challenge_sso', '', 0), home = (how: string) => (to === 'share' ? shareHome(c, how) : ssoHome(from, how))
  let me: sso.Me | null = null, why = ''
  // 直接接的，随机号在回来的路径里，票要拿去学校换；借的那一种，都在封条里
  if (!sso.own) me = sso.open(c.url.searchParams.get('p') ?? '', state)
  else if (!state || !same(sent, state)) why = '不是这次登录的'
  else try { me = await sso.redeem(c.url.searchParams.get('ticket') ?? '', c.ip) } catch (e) { why = String((e as Error).message).slice(0, 80) }
  log(me ? 'sso_in' : 'sso_no', why)
  if (!me) return away(c, home(why.startsWith('1028') ? 'ip' : 'no'), [over])
  const body = Buffer.from(JSON.stringify({ ...me, until: Date.now() + DAY / 2 })).toString('base64url')
  away(c, home('ok'), [over, setCookie('challenge_me', `${body}.${mac('me ' + body)}`, 43200)])
}
// ---- 带着清华身份去 Shoal（share.ts）。对方把人送到 /share；没登录的先去学校登录，要去哪里记在 cookie 里 ----
const subOf = (me: sso.Me, client: string) => 'thu_' + mac(`share ${client} ${me.id}`, 32)
const personOf = (me: sso.Me, client: string, what: string[]): share.Person => ({ sub: subOf(me, client), campus: '清华大学', role: me.role ?? '', name: what.includes('name') ? me.name : '', department: (what.includes('department') && me.department) || '', email: (what.includes('email') && me.email) || '', questions: what.includes('questions') ? outOf(me) : [] })
const outOf = (me: sso.Me) => all<{ no: number }>(`SELECT no FROM entries WHERE sso = ? AND state = 'in' AND opened IS NOT NULL ORDER BY no LIMIT 50`, me.id).map(x => x.no)
const handed = (me: sso.Me) => !!one(`SELECT 1 FROM entries WHERE sso = ? AND state = 'in' LIMIT 1`, me.id)      // 名下有没有题；有，才问仓库由不由他管
const agreed = (me: sso.Me, client: string) => one<{ what: string }>('SELECT what FROM shares WHERE who = ? AND client = ? AND off IS NULL ORDER BY at DESC LIMIT 1', subOf(me, client), client)?.what.split(' ')
const shareHome = (c: Ctx, how: string) => `${HOME}share?${cookieOf(c, 'challenge_share')}${how === 'ok' ? '' : `&in=${how}`}`
function shareAsk(c: Ctx) {
  limit('share ' + c.ip, 2e4, 36e5)
  const q = c.url.searchParams, ask = share.asked(q), me = meOf(c), how = q.get('in') ?? ''
  if (!ask || !sso.on()) return missing(c)
  if (ask.bad) return away(c, share.back(ask, { error: ask.bad }), [])
  const was = me && agreed(me, ask.client)
  // 上次来的时候名下还没有题，没问过仓库由不由他管；现在有公开的了，补问这一句
  const again = !!me && !!was && !was.includes('offered') && outOf(me).length > 0
  if (ask.silent && (!was || again)) return away(c, share.back(ask, { error: me ? 'consent_required' : 'login_required' }), [])
  if (!me && !how) return away(c, `${BASE}/sso/go?share=1`, [setCookie('challenge_share', c.url.search.slice(1, 1500), 1800)])
  if (me && was && !again) return away(c, share.back(ask, { code: share.issue(ask, personOf(me, ask.client, was)) }), [setCookie('challenge_share', '', 0)])
  if (DEV) load()
  const at = new URL(ask.redirect).origin, data = { base: BASE + '/', q: c.url.search.slice(1), me: me && { name: me.name, role: me.role, department: me.department, email: me.email, questions: outOf(me), handed: handed(me) }, had: again ? was : null, how, connect: ask.connect, away: share.back(ask, { error: 'access_denied' }), login: `${at}/login?next=${encodeURIComponent('/login/shuimu?next=/collections/shuimu')}`, about: at + '/about/privacy' }
  reply(c, 200, card.replaceAll('{{rel}}', `${BASE}/${rel}`).replace('{{data}}', JSON.stringify(data).replace(/</g, '\\u003c')), TYPES.html, { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'content-security-policy': POLICY.replace("frame-ancestors 'self'", "frame-ancestors 'none'") })
}
async function shareOk(c: Ctx) {
  const b = await read(c), ask = share.asked(new URLSearchParams(String(b.q ?? '').slice(0, 1500))), me = meOf(c)
  if (!ask || ask.bad) return fail(400, '这一次的请求不对，请回到 Shoal 重新点一次。')
  if (!me) return fail(401, '登录过期了，请再登录一次。')
  const what = share.EXTRA.filter(k => Array.isArray(b.what) && b.what.includes(k) && (k === 'questions' || me[k]))
  run('INSERT OR REPLACE INTO shares(who, client, what, at) VALUES (?, ?, ?, ?)', subOf(me, ask.client), ask.client, [...what, ...(handed(me) ? ['offered'] : [])].join(' '), Date.now())
  log('share_ok', what.join(' ')); json(c, { to: share.back(ask, { code: share.issue(ask, personOf(me, ask.client, what)) }) })
}
async function shareToken(c: Ctx) {
  limit('share token', 3000, 6e4)
  const r = share.redeem(new URLSearchParams((await body(c, 8192)).toString())); log(r.status === 200 ? 'share_in' : 'share_no', r.status === 200 ? '' : (r.body as any).error); json(c, r.body, r.status)
}
// 以后不再带过去：下次再去会重新问。已经在 Shoal 的那一份，要在 Shoal 的设置里断开
async function shareStop(c: Ctx) { await read(c); const me = meOf(c) ?? fail(401, '请先登录。'); run('UPDATE shares SET off = ? WHERE who = ? AND off IS NULL', Date.now(), subOf(me, 'shoal')); log('share_stop'); json(c, { ok: true }) }

// ---- 写完整的题自动公开展示：本站的榜和 Shoal 的专栏（每道题一个仓库）都从这里取。交题时勾的那一个同意里写明了；点过「先不公开」的不放 ----
// open 本人同意的时间；opened 放出去的时间；open_at 题面最后改动；held 为什么先留着；open_why 组委会没有放的原因
function release(no: number, form: Form, changed = true) {
  const x = one<Entry>('SELECT * FROM entries WHERE no = ?', no)!, now = Date.now()
  if (!share.show() || !x.open || (x.opened ? !changed : lacking(form).length)) return      // 已经公开的，改得缺了一栏也照样过一遍，不然新写的字没人看就出去了
  // 组委会收回过的，改了也要再看一次；没登录的不知道是谁交的，也不自动放。校外人士没有清华账号可登录，由组委会看过再放；点过确认信只说明邮箱是他的，不算看过
  const why = x.open_why ? '上次没有放出去，改过了' : share.risky(form) || (!x.open_sure && share.doubt(form) ? share.DOUBT : '') || (x.sso ? '' : isOut(form.role) ? '校外人士交的题' : x.email_ok ? '' : LOGIN)
  run('UPDATE entries SET opened = ?, open_at = ?, held = ? WHERE no = ?', why ? null : x.opened ?? now, now, why, no); if (why ? x.opened : !x.opened) log(why ? 'open_held' : 'open_out', why)
}
const LOGIN = '还没有登录'
function openSet(c: Ctx) {
  const x = mine(c), on = c.req.method === 'POST'
  if (!share.show() || x.state !== 'in') return fail(404, '这道题已经撤回。')
  if (on) { run('UPDATE entries SET open = ?, open_sure = CASE WHEN ? THEN ? ELSE open_sure END WHERE no = ?', Date.now(), c.url.searchParams.has('sure') ? 1 : 0, Date.now(), x.no); release(x.no, formOf(x)); log('open_ask') }
  else { run(`UPDATE entries SET open = NULL, opened = NULL, held = '' WHERE no = ?`, x.no); log('open_stop') }
  json(c, view(one<Entry>('SELECT * FROM entries WHERE no = ?', x.no)!))
}
function openList(c: Ctx) {
  if (!share.show()) return missing(c)
  const up = all<Entry>(`SELECT * FROM entries WHERE state = 'in' AND open IS NOT NULL AND opened IS NOT NULL ORDER BY opened DESC LIMIT 2000`), say = (v: unknown) => [v ?? ''].flat().join('、')
  json(c, { at: Date.now(), close: CLOSE, list: up.map(x => { const f = formOf(x); return { no: x.no, ...Object.fromEntries(share.OPEN.map(k => [k, k === 'department' && isOut(f.role) ? '' : say(f[k])])), likes: likesOf(x.no), art: x.hung && x.wall ? HOME + hangLink(x.no) : null, pics: picsOut(x.no).map(({ src, ...p }) => ({ ...p, url: HOME + src })), url: `${HOME}q/${cardOf(x.no)}`, opened: x.opened, changed: x.open_at ?? x.opened } }) }, 200, { 'cache-control': 'public, max-age=60' })
}

// 他名下的题。以前没登录时交的，拿着私人链接（这台设备上记着）就能记到名下：same 只记姓名一样的，登录好了自动做这一下；不带就是本人点了“也记到我名下”；drop 是取消。
// 没有链接的动不了，已经记在别人名下的也不动
const ofMe = (me: sso.Me) => all<Entry>(`SELECT * FROM entries WHERE sso = ? AND state = 'in' ORDER BY no`, me.id).map(x => view(x))
async function claim(c: Ctx) {
  const b = await read(c), me = meOf(c) ?? fail(401, '登录过期了，请重新登录。'), took: number[] = []
  for (const key of Array.isArray(b.keys) ? b.keys.slice(0, 200) : []) {
    const x = entryBy(String(key))
    if (x?.state !== 'in' || x.sso !== (b.drop ? me.id : null) || (b.same && formOf(x).contact !== me.name)) continue
    run('UPDATE entries SET sso = ? WHERE no = ?', b.drop ? null : me.id, x.no); if (!b.drop) release(x.no, formOf(x), !x.opened); took.push(x.no)
  }
  if (took.length) log(b.drop ? 'sso_drop' : 'sso_claim', took.join())
  json(c, { took, list: ofMe(me) })
}

// ---- 组委会的收件台 -------------------------------------------------------------------
const COOKIE = 'challenge_desk'
const isStaff = (c: Ctx) => { try { return !!staff(c) } catch { return false } }
// 两条路进来：口令，或者用清华登录过、学工号在 DESK_SSO 里。名单每次都查，删掉的人、退出了的登录，下一个请求就进不来
const STAFF = new Set((env.DESK_SSO || '').split(/[\s,，、]+/).filter(Boolean)), inDesk = (me: sso.Me | null) => !!me && STAFF.has(me.id), came = new Set<string>()
function staff(c: Ctx): string {
  if (byDuty(c)) return HELPER
  const v = decodeURIComponent(new RegExp(`(?:^|; *)${COOKIE}=([^;]+)`).exec(c.req.headers.cookie ?? '')?.[1] ?? ''), [name, until, sum] = v.split('|')
  const byKey = !!name && DESK.has(name) && Number(until) >= Date.now() && same(sum ?? '', mac(`desk ${name} ${until} ${DESK.get(name)}`)), me = byKey ? null : meOf(c)
  if (!byKey && !inDesk(me)) fail(401, '请先登录。', { sso: sso.shown() && STAFF.size > 0 })
  if (c.req.method !== 'GET' && (!['same-origin', undefined].includes(c.req.headers['sec-fetch-site'] as string) || strange(c))) fail(403, '请在收件台里操作。')
  if (!isOurs(c)) c.res.setHeader('set-cookie', ours)
  if (me) { const sum = cookieOf(c, 'challenge_me').split('.')[1]; if (!came.has(sum)) { came.add(sum); log('desk_login', `${me.name} 清华登录`) } }      // 一次登录记一条
  return me?.name ?? name
}
async function login(c: Ctx) {
  const key = String((await read(c)).key ?? '').trim()
  limit('desk ' + c.ip, 30, 9e5); limit('desk', 200, 9e5)
  const name = [...DESK].find(([, k]) => same(k, key))?.[0]
  if (!name) { log('desk_refused'); return fail(403, '口令不对。') }
  const until = Date.now() + DAY / 2
  log('desk_login', name)
  c.res.setHeader('set-cookie', [`${COOKIE}=${encodeURIComponent(`${name}|${until}|${mac(`desk ${name} ${until} ${DESK.get(name)}`)}`)}; Path=${BASE}/; HttpOnly; SameSite=Strict; Max-Age=43200${ORIGIN.startsWith('https:') ? '; Secure' : ''}`, ours])
  json(c, { name })
}
const rows = () => all<Entry & { form: string }>(`SELECT e.*, v.form FROM entries e JOIN versions v ON v.no = e.no AND v.v = e.version WHERE e.state = 'in' ORDER BY e.no DESC`).map(({ form, ...x }) => ({ ...x, idem: undefined, replies: saidIn(x.no), form: JSON.parse(form) as Form }))
const unitName = (u: string) => units.find(x => x[0] === u)?.[1] ?? ''
// 标过以后，出题人又动了哪几栏；新传的附件也算。拿标的人当时看到的那一份比，不拿点下去的那一刻比：清单可能是几分钟前取的
function since(x: Entry, now: Form) {
  const was = x.mark && x.mark_seen && one<{ form: string }>('SELECT form FROM versions WHERE no = ? AND at <= ? ORDER BY v DESC LIMIT 1', x.no, x.mark_seen)
  if (!was) return []
  const then: Form = JSON.parse(was.form), moved = fields.filter(f => String(then[f.key] ?? '') !== String(now[f.key] ?? '')).map(f => labels[f.key as keyof typeof labels])
  if (one('SELECT 1 FROM files WHERE no = ? AND got = size AND at > ?', x.no, x.mark_seen)) moved.push('附件' as any)
  if (one('SELECT 1 FROM pics WHERE no = ? AND at > ?', x.no, x.mark_seen)) moved.push('图' as any)
  return moved
}
const nudged = (no: number) => one<{ at: number | null }>(`SELECT MAX(at) AS at FROM events WHERE name = 'desk_nudge' AND n = ?`, no)!.at
// 几道、谁交的、哪个院系，收件台自己从清单里数；这里只给清单里没有的。来了多少人、走到哪一步在数据那一页（stats.ts），几十万条记录不在这条线程上数
function stats() {
  return {
    out: one(`SELECT COUNT(*) AS n FROM entries WHERE state = 'out'`).n,
    errors: all(`SELECT note, dev, COUNT(DISTINCT sid) AS n, MAX(at) AS at FROM events WHERE name = 'error' AND at > ? GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 12`, Date.now() - DAY),
    fails: one(`SELECT COUNT(DISTINCT sid) AS n FROM events WHERE name = 'fail' AND note = '' AND at > ?`, Date.now() - DAY).n,
    // 登录通不通：一天内送去几次、回来几次、没登录成几次、对方连不上几次。送去的比回来的多很多，就是卡在那边了
    sso: sso.on() ? Object.fromEntries(['go', 'in', 'no', 'down'].map(k => [k, one(`SELECT COUNT(*) AS n FROM events WHERE name = ? AND at > ?`, 'sso_' + k, Date.now() - DAY).n]).concat([['why', one(`SELECT note FROM events WHERE name = 'sso_no' AND note <> '' AND at > ? ORDER BY id DESC LIMIT 1`, Date.now() - DAY)?.note ?? '']])) : null,
    mail: { on: !!smtp(), waiting: one('SELECT COUNT(*) AS n FROM mail WHERE sent_at IS NULL').n, failing: all('SELECT no, tries, error FROM mail WHERE sent_at IS NULL AND tries > 0 ORDER BY id DESC LIMIT 5') },
    art: { on: art.on(), today: artToday(), daily: art.daily, waiting: one(`SELECT COUNT(*) AS n FROM art WHERE state IN ('waiting', 'making')`).n, error: one(`SELECT error FROM art WHERE state = 'waiting' AND error <> '' ORDER BY id DESC LIMIT 1`)?.error ?? '' },
    close: CLOSE, pause: pause(), group: existsSync(file('group.img')), wx: existsSync(file('contact.img'))
  }
}
// 两份表。全部：组委会自己留底。评委表：写完整的题，只有题目、研究内容和附件名；没选公开的不出现姓名，附件名里带着的也抹掉
type Row = ReturnType<typeof rows>[number]
function sheet(c: Ctx, name: string, head: string[], lines: unknown[][]) {
  const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replaceAll('"', '""')}"` }   // 表格软件会把 = 开头的当公式
  reply(c, 200, '\ufeff' + [head, ...lines].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n', 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="challenge-${day(Date.now())}.csv"; filename*=UTF-8''${encodeURIComponent(`征题-${name}-${day(Date.now())}.csv`)}` })
}
const told = (x: Row, k: string) => [x.form[k] ?? ''].flat().join('、')
const everything = (c: Ctx) => sheet(c, '全部', ['题号', '首次提交', '最近修改', '第几版', '还差', '邮箱已确认', '登录的人学工号', '标记', '谁标的', '什么时候标的', '备注', '没挂出来的原因', '从哪个院系的链接来', '渠道', '附件', '网站的赞', '带来的题', '纪念品发到', '朋友圈那份', ...fields.map(f => labels[f.key as keyof typeof labels])],
  rows().reverse().map(x => [x.no, clock(x.made_at), clock(x.at), x.version, lacking(x.form).join('、'), x.email_ok ? '是' : '否', x.sso, x.mark, x.mark_by, x.mark_at && clock(x.mark_at), x.note, x.why, unitName(x.u), x.src, [...filesOf(x.no).map(f => f.name), ...(picsIn(x.no).length ? [`题面里的图 ${picsIn(x.no).length} 张`] : [])].join('、'), shareOf(x).likes, shareOf(x).brought, x.given, x.moments && '已发', ...fields.map(f => told(x, f.key))]))
function judges(c: Ctx) {
  const only = c.url.searchParams.get('no')?.split(',').map(Number), named = (x: Row) => x.form.open === '公开姓名'
  sheet(c, '评委表', ['题号', '题目名称', ...TALK.map(f => labels[f.key as keyof typeof labels]), '附件', '出题人'], rows().reverse().filter(x => !lacking(x.form).length && (!only || only.includes(x.no)))
    .map(x => [x.no, x.form.title, ...TALK.map(f => told(x, f.key)), [...filesOf(x.no).map(f => (named(x) ? f.name : f.name.replaceAll(x.form.contact, '×'))), ...(picsIn(x.no).length ? [`题面里的图 ${picsIn(x.no).length} 张，在问题广场那一页看`] : [])].join('、'), named(x) ? x.form.contact : '']))
}
// 标记和备注各存各的：只改备注，不动是谁、什么时候标的
async function mark(c: Ctx, who: string) {
  const b = await read(c), no = Number(b.no), now = Date.now()
  if (!one(`SELECT 1 FROM entries WHERE no = ? AND state = 'in'`, no)) fail(404, '没有这道题，或者已经撤回。')
  if (typeof b.note === 'string') { run('UPDATE entries SET note = ? WHERE no = ?', b.note.slice(0, 1000), no); log('desk_note', `${who} ${no}`) }
  if (typeof b.mark === 'string') { const m = b.mark.slice(0, 12); run('UPDATE entries SET mark = ?, mark_by = ?, mark_at = ?, mark_seen = ? WHERE no = ?', m, m ? who : null, m ? now : null, m ? Math.min(Number(b.seen) || now, now) : null, no); log('desk_mark', `${who} ${no} ${m}`); if (m) did(no) }
  const x = one<Entry>('SELECT * FROM entries WHERE no = ?', no)!
  json(c, { mark: x.mark, mark_by: x.mark_by, mark_at: x.mark_at, note: x.note, changed: since(x, formOf(x)) })
}
// 还差哪几块、到哪天以前。收件台里复制出去的那段话、值守程序写在他自己那一页的提醒，用的是同一句
const urge = (form: Form) => { const last = new Date(CLOSE - 1 + 8 * 36e5); return `还差「${lacking(form).join('」「')}」，每块一两句话，有的点选就行。写完整了，题卡当场就刻出来。${last.getUTCMonth() + 1} 月 ${last.getUTCDate()} 日以前` }
// 写了一半的，给组委会一段能直接发给本人的话，里面有他接着写的私人链接。谁取过、什么时候取的，记在 events 里
async function nudge(c: Ctx, who: string) {
  const x = one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in'`, Number((await read(c)).no)) ?? fail(404, '没有这道题，或者已经撤回。'), form = formOf(x), miss = lacking(form)
  if (!miss.length) fail(422, '这道题已经写完整了。')
  mustOpen()
  run(`INSERT INTO events(at, sid, name, n, note) VALUES (?, 'server', 'desk_nudge', ?, ?)`, Date.now(), x.no, `${who} ${x.no}`)
  const [name, you] = form.role === '教师' ? [form.contact + '老师', '您'] : [form.contact, '你']      // 这段话由组委会的同学自己发出去，对老师用“您”
  json(c, { nudged: nudged(x.no), said: `${name}，${you}好！${you}在${NAME}交的这道题，我们先记下了：\n\n${form.title}\n\n${urge(form)}，从这里接着写：\n${HOME}#k=${keyOf(x.no)}\n\n这条链接只属于${you}，能看到和修改全部内容，请不要转发。` })
}
// 数据看板：数在 stats.ts 里算，不占这条线程。推文什么时候发的、从什么时候开始算，组委会自己填，大家看到的是同一份
const setting = (k: string) => Number(one<{ v: string }>('SELECT v FROM settings WHERE k = ?', k)?.v ?? 0)
async function numbers(c: Ctx, who: string) {
  const q = c.url.searchParams, push = setting('push'), since = setting('since')
  const now = (DEV && Date.parse(env.NOW ?? '')) || Date.now()                 // NOW 只给本机演示用：把看板的钟停在那一刻
  const v = await board.ask(file('challenge.db'), { range: q.get('range') ?? 'today', own: q.has('own'), push, since, now }).catch(e => { console.error('stats', e); return fail(503, '这会儿数不出来，过一分钟再看。收题不受影响。') })
  json(c, { who, push, since, ...v })
}
async function setTimes(c: Ctx, who: string) {
  const b = await read(c)
  for (const k of ['push', 'since']) if (k in b) {
    const at = Number(b[k] ?? 0); if (!Number.isSafeInteger(at) || at < 0 || at > 4e12) fail(422, '时间没有读懂。')
    run('INSERT INTO settings(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(at)); log('desk_set', `${who} ${k} ${at ? clock(at) : '清空'}`)
  }
  json(c, { push: setting('push'), since: setting('since') })
}
const picture = (b: Buffer) => (b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : b.subarray(0, 4).toString('hex') === '89504e47' ? 'image/png' : '')
// 群码一般七天就过期。主办方只在清华云盘的共享文件夹里换图（GROUP_FROM），这里每半小时去看一眼，那边新了就跟着换；收件台里手动放的，云盘没有更新的就一直用
const CLOUD = /^(https?:\/\/[^/]+)\/d\/([0-9a-f]{20})\/?$/.exec(env.GROUP_FROM ?? '')
async function follow([, at, id]: string[]) {
  const get = (path: string) => fetch(at + path, { signal: AbortSignal.timeout(8000) }), { dirent_list: all = [] } = await (await get(`/api/v2.1/share-links/${id}/dirents/?path=/`)).json() as { dirent_list?: { file_path?: string; size: number; last_modified: string }[] }
  const [f] = all.filter(x => /\.(jpe?g|png)$/i.test(x.file_path ?? '') && x.size < 1e6).sort((a, b) => Date.parse(b.last_modified) - Date.parse(a.last_modified)), now = file('group.img')
  if (!f || (existsSync(now) && statSync(now).mtimeMs >= Date.parse(f.last_modified))) return
  const b = Buffer.from(await (await get(`/d/${id}/files/?p=${encodeURIComponent(f.file_path!)}&dl=1`)).arrayBuffer()); if (!picture(b)) throw Error('拿到的不是图片')
  writeFileSync(file('group.tmp'), b); renameSync(file('group.tmp'), now); log('group_new', f.last_modified)
}
if (CLOUD) { const look = () => void follow(CLOUD).catch(e => console.error('群二维码没跟上：', e.message)); look(); setInterval(look, 18e5).unref() }
// 组委会自己放的两张码：群二维码、联系用的微信码（?to=contact）。都会过期，所以在收件台里换，不用发版
async function group(c: Ctx, who: string) {
  const to = c.url.searchParams.get('to') === 'contact' ? 'contact' : 'group', b = c.req.method === 'DELETE' ? null : await body(c, 1e6)
  if (b && !picture(b)) fail(422, '请传 JPG 或 PNG 图片。')
  if (b) { writeFileSync(file(to + '.tmp'), b); renameSync(file(to + '.tmp'), file(to + '.img')) } else rmSync(file(to + '.img'), { force: true })
  log('desk_' + to, who); json(c, { ok: true })
}

// ---- 组委会的回复：收件台里的人写，值守程序（duty/）也写。出题人打开自己的题就看得到，没看过的首页上有提示 ----
type Said = { id: number; at: number; who: string; text: string; kind: string; seen: number | null }
const saidIn = (no: number) => all<Said>('SELECT id, at, who, text, kind, seen FROM replies WHERE no = ? ORDER BY id', no)
// 那一刻会公开的那几栏，和现在这一份一样不一样
const asWas = (no: number, form: Form, at: number | null) => { const v = one<{ form: string }>('SELECT form FROM versions WHERE no = ? AND at <= ? ORDER BY v DESC LIMIT 1', no, at ?? 0), was: Form = v ? JSON.parse(v.form) : {}; return share.OPEN.every(k => String(was[k] ?? '') === String(form[k] ?? '')) }
/** 现在还作数的：「没有公开、请删掉什么」这种话，他改过了、放出去了，就不再摆在那里 */
const alive = (x: Entry, form: Form) => saidIn(x.no).filter(r => !r.kind || (!x.opened && (r.kind === 'ask' ? x.held === share.DOUBT : x.held !== LOGIN && asWas(x.no, form, r.at))))
const saidOf = (x: Entry, form: Form) => alive(x, form).map(r => ({ at: r.at, by: r.who === HELPER ? 'AI 助手' : '组委会', text: r.text, fresh: !r.seen, ...(r.kind ? { state: true } : {}) }))      // 出题人看到的不带收件台里那个人的名字；state 说的是现在怎么样，页面最上面那一句已经说了，不再摆一遍
// 他不一定会回到这一页来，所以也寄一封信。等十分钟：这中间他看过了、话撤掉了、又添了一条，都重新算；没寄过、没看过的几条合成一封
function saidMail(no: number) {
  const x = one<Entry>('SELECT * FROM entries WHERE no = ?', no)!, form = formOf(x), head = `第 ${no} 题有新回复：`
  run('DELETE FROM mail WHERE no = ? AND sent_at IS NULL AND tries = 0 AND subject LIKE ?', no, head + '%')
  const told = one<{ at: number | null }>('SELECT MAX(made_at) AS at FROM mail WHERE no = ? AND subject LIKE ?', no, head + '%')!.at ?? 0, news = x.state === 'in' ? alive(x, form).filter(r => !r.seen && r.at > told) : []
  if (news.length) queue(no, x.email, head + form.title, `${form.contact}，你好：\n\n你交的第 ${no} 题《${form.title}》有新回复。\n\n${news.map(r => `${r.who === HELPER ? 'AI 助手' : '组委会'}：\n${r.text}`).join('\n\n')}\n\n点开下面的链接，看题、接着改：\n${linkOf(no, x.email)}\n\n这条链接只属于你，能看到和修改全部内容，请不要转发。${sign()}`, REPLY_WAIT)
}
async function answer(c: Ctx, who: string) {
  const b = await read(c), x = one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in'`, Number(b.no)) ?? fail(404, '没有这道题，或者已经撤回。'), seen = Number(b.seen)
  if (b.drop && who !== HELPER) { run('DELETE FROM replies WHERE id = ? AND no = ?', Number(b.drop), x.no); saidMail(x.no); log('desk_reply', `${who} ${x.no} 撤`); return json(c, { replies: saidIn(x.no) }) }
  const text = String(b.text ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000)
  if (!text) fail(422, '先写一句再发。')
  // 程序想着怎么回的时候，已经有人回了（或者另一处也开着一份程序），它就不抢
  if (who === HELPER) { still(x.no, seen); if (one('SELECT 1 FROM replies WHERE no = ? AND at > ?', x.no, seen)) fail(409, '已经有人回过了。') }
  else if (seen && x.at > seen) fail(409, '出题人刚改过，看过新的再回。')
  if (saidIn(x.no).at(-1)?.text !== text) { run('INSERT INTO replies(no, at, who, text, kind) VALUES (?, ?, ?, ?, ?)', x.no, Date.now(), who, text, who === HELPER && ['held', 'ask'].includes(b.kind) ? b.kind : ''); saidMail(x.no); log('desk_reply', `${who} ${x.no}`) }      // 连点两下只算一条
  if (who !== HELPER) did(x.no, '读了回一条')
  json(c, { replies: saidIn(x.no) })
}
// 出题人这边：首页拿着这台设备上的几道题来问，哪几道有没看过的（POST）；看到了，说一声看到哪一条（PUT）
async function heard(c: Ctx) {
  const b = await read(c)
  if (c.req.method === 'PUT') { const { no } = mine(c); run('UPDATE replies SET seen = ? WHERE no = ? AND seen IS NULL AND at <= ?', Date.now(), no, Number(b.at) || 0); saidMail(no); return json(c, { ok: true }) }
  // stuck：没看过的只有「没有公开、怎么改」这种话
  const fresh = ((Array.isArray(b.keys) ? b.keys.slice(0, 200) : []) as unknown[]).flatMap(k => { const x = entryBy(String(k)), l = x?.state === 'in' ? alive(x, formOf(x)).filter(r => !r.seen) : []; return l.length ? [{ no: x!.no, stuck: l.every(r => r.kind) }] : [] })
  json(c, { news: fresh.map(x => x.no), stuck: fresh.filter(x => x.stuck).map(x => x.no) })
}

// ---- 值守程序的钥匙 DUTY_KEY，24 位以上，不填就没有这回事。只开得了 MAY 里这七样，外加看一眼等着挂的卡面；它做的事记成「小助手」 ----
const HELPER = '小助手', DUTY = (env.DUTY_KEY ?? '').trim(), MAY = ['GET /api/desk/list', 'GET /api/desk/data', 'POST /api/desk/open', 'POST /api/desk/pics', 'POST /api/desk/hang', 'POST /api/desk/reply', 'POST /api/desk/todo']
if (DUTY && DUTY.length < 24) console.error('DUTY_KEY 要 24 位以上，现在当作没填')
function byDuty(c: Ctx) {
  const key = /^Bearer (.+)$/.exec(c.req.headers.authorization ?? '')?.[1]
  if (DUTY.length < 24 || !key) return false
  if (!same(key, DUTY)) { limit('duty ' + c.ip, 30, 9e5); log('desk_refused', 'duty'); fail(403, '钥匙不对。') }
  if (!MAY.includes(`${c.req.method} ${c.path}`) && !(c.req.method === 'GET' && c.path.startsWith('/wall/'))) fail(403, '这把钥匙开不了这里。')
  return true
}
// 它看一道题要花些时间：这中间出题人改过、组委会的人定过，这一次就不算，下一轮重新看
const RULED = `SELECT at, note FROM events WHERE name = 'desk_open' AND at > ? AND (note LIKE ? OR note LIKE ?)`, ruled = (no: number) => [`% ${no} on`, `% ${no} off`]
function still(no: number, seen: number) {
  if (!(seen > 0) || one('SELECT 1 FROM entries WHERE no = ? AND max(at, coalesce(open, 0)) > ?', no, seen) || one(`${RULED} AND note NOT LIKE ?`, seen, ...ruled(no), HELPER + ' %')) fail(409, '这道题刚有人动过。')
}
// 题里的图，它自己缩小、重新编码过再看；看的是哪一份，放出去的就换成哪一份：原图里要是藏着缩小、放大才看得出的东西，也就跟着没了
async function picKept(c: Ctx, who: string) {
  const q = c.url.searchParams, [w, h] = ['w', 'h'].map(k => Number(q.get(k))), b = await body(c, pics.each + 1e5), p = one<Pic>(`SELECT p.* FROM pics p JOIN entries e ON e.no = p.no WHERE p.id = ? AND e.state = 'in'`, Number(q.get('id'))) ?? fail(404, '没有这张图，或者题目已经撤回。')
  if (!art.typeOf(b) || ![w, h].every(n => Number.isInteger(n) && n > 0 && n <= 8000) || share.risky({ title: p.say })) fail(422, '这张图不能就这样放。')
  writeFileSync(picFile(p.id) + '.tmp', b, { mode: 0o600 }); renameSync(picFile(p.id) + '.tmp', picFile(p.id)); run('UPDATE pics SET ok = ?, w = ?, h = ?, size = ? WHERE id = ?', Date.now(), w, h, b.length, p.id)
  reopen(p.no); log('desk_pics', `${who} ${p.no} 放 1`); json(c, { pics: picsOf(p.no) })
}
// 要人做的事：它每一轮把整张单子交过来，哪一道、做什么、为什么，收件台照着排「等你处理」。原因里会有题面的话，所以只放在这里，不写进飞书；一小时没来，当它没在跑，收件台照旧
type Todo = { at: number; list: Record<number, { todo: string[]; why: string }> }
const todos = (): Todo | null => { const v = one<{ v: string }>(`SELECT v FROM settings WHERE k = 'todo'`)?.v, t: Todo | null = v ? JSON.parse(v) : null; return t && Date.now() - t.at < 36e5 ? t : null }
const keepTodos = (t: Todo) => run(`INSERT INTO settings(k, v) VALUES ('todo', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, JSON.stringify(t))
async function todoSet(c: Ctx) {
  const { list } = await read(c); if (!Array.isArray(list)) return fail(422, '没有读懂这张单子。')
  keepTodos({ at: Date.now(), list: Object.fromEntries(list.slice(0, 5000).filter(x => Number.isSafeInteger(x?.no) && Array.isArray(x.todo)).map(x => [x.no, { todo: x.todo.slice(0, 5).map((t: unknown) => String(t).slice(0, 30)), why: String(x.why ?? '').slice(0, 400) }])) }); json(c, { ok: true })
}
/** 人做完一样，单子上当场划掉，不用等它下一轮；不说是哪一样的，全划掉 */
function did(no: number, ...what: string[]) { const t = todos(), x = t?.list[no]; if (!t || !x) return; x.todo = x.todo.filter(k => what.length > 0 && !what.includes(k)); if (!x.todo.length) delete t.list[no]; keepTodos(t) }
const wholes = new Map<number, number>()                                       // 哪一刻写完整的，找过一次就不会变
function wholeAt(no: number) { if (!wholes.has(no)) { const v = all<{ at: number; form: string }>('SELECT at, form FROM versions WHERE no = ? ORDER BY v', no).find(v => !lacking(JSON.parse(v.form)).length); if (v) wholes.set(no, v.at) } return wholes.get(no) ?? null }
// 给它的清单照着名单挑，不是从全部里去掉几样：以后表里多了新的栏，也不会跟着漏出去。没有姓名、邮箱、电话、代交人、学工号、指导教师和附件名；校外人士的单位也不给。
// 没同意公开的、还没写完的，题面一个字也不给，院系和组委会的人写给他的话也不给：它用不着，也就漏不出去
const BARE = ['title', ...TALK.map(f => f.key), 'role']
function dutyList(c: Ctx) {
  const { mail, ...s } = stats(), same = (x: Row, at: number | null) => asWas(x.no, x.form, at)
  json(c, { who: HELPER, now: Date.now(), stats: { ...s, mail: { ...mail, failing: mail.failing.length } }, out: all(`SELECT no, made_at AS made, at FROM entries WHERE state = 'out'`), list: rows().map(x => {
    const v = view(x, x.form) as Form, e = one<{ at: number; note: string }>(`${RULED} ORDER BY id DESC LIMIT 1`, 0, ...ruled(x.no)), told = v.open === 'on' || (!!v.open && !v.lacking.length)
    return { no: x.no, made: x.made_at, at: x.at, whole: wholeAt(x.no), form: told ? Object.fromEntries(BARE.filter(k => x.form[k]?.length).map(k => [k, x.form[k]])) : {}, from: told ? fromOf(x.form) : '', lacking: v.lacking, files: v.files.length, pics: v.pics, likes: v.share.likes,
      // mark 组委会标的，looked 标的时候看的就是现在这一份；picsShut 有人把图收回过，以后图都等人定
      mark: x.mark, looked: !!x.mark && same(x, x.mark_seen), picsShut: !!one(`SELECT 1 FROM events WHERE name = 'desk_pics' AND note LIKE ? AND note NOT LIKE ?`, `% ${x.no} 收 %`, HELPER + ' %'),
      // hang 本人点了「挂出去」、还没有人定过的卡面；urge 写了一半的，提醒他的那句话
      hang: x.wall && !x.hung && x.shut === null ? hangLink(x.no) : '', urge: v.lacking.length ? `这道题先记下了。${urge(x.form)}都能接着写。` : '',
      // agreed 本人同意公开；open 现在怎么样，和出题人自己看到的一样；risk 按规则筛出来的，riskIn 在哪一栏；sure 问过他能不能公开，他说可以；ruled 最近一次放或者收，是人定的还是它定的；same 那时候的题面和现在是不是同一份
      agreed: !!x.open, open: v.open, openWhy: v.openWhy, opened: x.opened, sure: !!x.open_sure, risk: told ? share.risky(x.form) : '', riskIn: labels[(told ? share.OPEN : []).find(k => share.risky({ [k]: x.form[k], contact: x.form.contact })) as keyof typeof labels] ?? '', ruled: e ? { at: e.at, on: e.note.endsWith(' on'), by: e.note.startsWith(HELPER + ' ') ? HELPER : '组委会', same: same(x, e.at) } : null,
      said: x.replies.map(r => ({ at: r.at, by: r.who === HELPER ? HELPER : '组委会', text: r.who === HELPER ? r.text : '', seen: r.seen, same: same(x, r.at) })), page: `${HOME}questions/${x.no}`, desk: `${HOME}desk#${x.no}` }
  }) })
}

// ---- 页面和素材 ------------------------------------------------------------------------
const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2', json: 'application/json' }
// 借用平台里现成的几个文件；打包时它们已经抄进 page/，就用 page/ 里的
const borrowed: Record<string, string> = { 'depth.js': 'challenge/depth.js', 'questions.js': 'challenge/questions.js', 'tokens.css': 'challenge/tokens.css', 'word.js': 'writing/word.js', 'a/favicon.svg': 'challenge/assets/favicon.svg' }
type Asset = { path: string; type: string; stamp: string; packed?: { br: Buffer; gz: Buffer } }
const assets = new Map<string, Asset>()
let rel = '', shell = '', desk = '', plaza = '', card = ''
function load() {
  assets.clear()
  const put = (name: string, path: string) => { const s = statSync(path); assets.set(name, { path, type: TYPES[name.split('.').pop()!] ?? 'application/octet-stream', stamp: `${name} ${s.size} ${Math.round(s.mtimeMs)}` }) }
  for (const [name, from] of Object.entries(borrowed)) if (existsSync(join(here, '../public', from))) put(name, join(here, '../public', from))
  for (const d of ['', 'a', 'f']) for (const n of readdirSync(join(here, 'page', d), { withFileTypes: true })) if (n.isFile() && !n.name.startsWith('.')) put(d ? `${d}/${n.name}` : n.name, join(here, 'page', d, n.name))
  rel = createHash('sha256').update([...assets.values()].map(x => x.stamp).sort().join('\n')).digest('hex').slice(0, 8)
  shell = readFileSync(join(here, 'page/index.html'), 'utf8'); desk = readFileSync(join(here, 'page/desk.html'), 'utf8'); plaza = readFileSync(join(here, 'page/plaza.html'), 'utf8'); card = readFileSync(join(here, 'page/share.html'), 'utf8')
}
load()
const units: [string, string, string][] = (await import(pathToFileURL(assets.get('questions.js')!.path).href)).units
const POLICY = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
const esc = (s: string) => s.replace(/[&<>"]/g, x => `&#${x.charCodeAt(0)};`)
// 问题广场：/questions 是清单，只有大家交来的；/questions/12 是其中一道。/questions/e007 是拟题示例的那一页，从首页点开，不在广场里。页面只有一份，标题按这道题写，转发出去认得出是哪道
function square(c: Ctx, key = '') {
  const unit = key[0] === 'e' ? units.find(x => x[0] === key.slice(1)) : undefined, x = /^\d+$/.test(key) ? one<Entry>('SELECT * FROM entries WHERE no = ?', Number(key)) : undefined, real = x && shown(x) ? formOf(x) : undefined
  if (key && !unit && !real) return missing(c)
  page(c, '', undefined, { key, title: unit ? `${unit[2]} · ${unit[1]}` : real ? `${real.title} · ${fromOf(real)}` : '问题广场' })
}
function page(c: Ctx, n = '', card?: Entry, at?: { key: string; title: string }) {
  if (DEV) load()
  const unit = units.find(x => x[0] === n) ?? null, asked = card && formOf(card), from = asked && fromOf(asked), up = !!card && shown(card)      // 露出来的题面，要么组委会看过题卡，要么本人同意公开展示、筛过了
  const me = meOf(c)
  const site = { base: BASE + '/', embedded: !standalone, rel, show: share.show(), shoal: share.link() ? { at: share.shoal, id: share.shown(), on: share.shown() && !!me && !!agreed(me, 'shoal') } : null, sso: sso.shown(), called: sso.called, me: me && { contact: me.name, role: me.role, department: me.department, email: me.email }, home: HOME, close: CLOSE, pause: pause(), mail: !!smtp(), open: OPEN, other: door.other, contest: NAME, art: art.on() && artToday() < art.daily, ai: talk.on(), helper: DUTY.length >= 24, contact: CONTACT, wx: existsSync(file('contact.img')), group: existsSync(file('group.img')), ...(at ? { key: at.key } : {}), groupLink: /^https:\/\/[^\s"<>]+$/.test(env.GROUP_LINK ?? '') ? env.GROUP_LINK : '', unit, gifts: env.GIFTS !== '0', gift: env.GIFT_NOTE || '', card: card && { no: card.no, code: cardOf(card.no), from, likes: likesOf(card.no), ...(up ? { title: asked!.title, src: faceOf(card) || undefined } : {}) } }
  const words: Record<string, string> = {
    contest: NAME, may: door.whoMay, platform: standalone ? BASE + '/' : '/', rel: `${BASE}/${rel}`, home: HOME, base: BASE + '/', title: esc(at ? `${at.title}${!at.key ? '' : at.key[0] === 'e' ? ' · 拟题示例' : ' · 问题广场'}` : up ? `${from}有人问：${asked!.title}` : unit ? `${unit[1]}的老师和同学，你最想解决哪个科学问题？` : door.ask),
    site: JSON.stringify(inDesk(me) ? { ...site, me: { ...site.me, desk: true } } : site).replace(/</g, '\\u003c')
  }
  reply(c, 200, (at ? plaza : shell).replace(/\{\{(\w+)\}\}/g, (_, k) => words[k] ?? ''), TYPES.html, { 'cache-control': me ? 'private, no-store' : 'no-cache', 'content-security-policy': POLICY })
}
function asset(c: Ctx, at: string, name: string) {
  const x = assets.get(name)
  if (!x || name.endsWith('.html')) return missing(c)
  const cache = at === rel ? 'public, max-age=31536000, immutable' : 'no-cache'   // 换版以后，还开着旧页的人照样取得到
  if (!/text|javascript|svg|json/.test(x.type)) return reply(c, 200, readFileSync(x.path), x.type, { 'cache-control': cache })
  const raw = readFileSync(x.path), want = String(c.req.headers['accept-encoding'])
  if (DEV) return reply(c, 200, raw, x.type, { 'cache-control': cache })
  x.packed ??= { br: brotliCompressSync(raw), gz: gzipSync(raw, { level: 9 }) }
  const [data, how] = /\bbr\b/.test(want) ? [x.packed.br, 'br'] : /\bgzip\b/.test(want) ? [x.packed.gz, 'gzip'] : [raw, '']
  c.res.writeHead(200, { ...SAFE, 'content-type': x.type, 'cache-control': cache, vary: 'accept-encoding', ...(how ? { 'content-encoding': how } : {}), 'content-length': data.length })
  c.res.end(c.req.method === 'HEAD' ? undefined : data)
}
const missing = (c: Ctx) => reply(c, 404, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>没有这一页</title><body style="font:16px/1.8 system-ui;padding:20vh 24px;text-align:center"><p>没有这一页。</p><p><a href="${BASE}/">去征题页</a></p>`, TYPES.html)
function code(c: Ctx, n: string, src: string) {
  const { size, rows } = qr(HOME + n + (src ? `?s=${src}` : ''))
  const d = rows.flatMap((r, y) => [...r].flatMap((x, i) => (x === '1' || x === '#' || x === '█' ? [`M${i} ${y}h1v1h-1z`] : []))).join('')
  reply(c, 200, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 ${size + 8} ${size + 8}" width="1000" height="1000" shape-rendering="crispEdges"><path fill="#fff" d="M-4-4h${size + 8}v${size + 8}h-${size + 8}z"/><path d="${d}"/></svg>`, TYPES.svg, { 'cache-control': 'max-age=3600' })
}
function health(c: Ctx) {
  const disk = statfsSync(DATA), free = disk.bavail * disk.bsize / 1e9
  writeFileSync(file('beat'), String(Date.now()))
  const last = one<{ at: number | null; n: number }>(`SELECT MAX(at) AS at, COUNT(*) AS n FROM entries WHERE state = 'in'`)!
  const stuck = one<{ n: number }>('SELECT COUNT(*) AS n FROM mail WHERE sent_at IS NULL AND made_at < ?', Date.now() - 6e5)!.n
  const ok = free > .5
  // 题数和积压只给带口令的探针看
  json(c, { ok, ...(SOCK ? { on: basename(SOCK, '.sock') } : {}), ...(env.WATCH_KEY && same(String(c.req.headers['x-watch'] ?? ''), env.WATCH_KEY) ? { you: c.ip, entries: last.n, last: last.at, stuck: smtp() ? stuck : 0, mail: !!smtp(), free: +free.toFixed(1), pause: pause(), backup: Math.max(0, ...readdirSync(file('backup')).filter(f => f.endsWith('.db')).map(f => statSync(file('backup/' + f)).mtimeMs)) } : {}) }, ok ? 200 : 503)
}

// ---- 路由 -----------------------------------------------------------------------------
async function route(c: Ctx) {
  const m = c.req.method === 'HEAD' ? 'GET' : c.req.method, p = c.path, at = `${m} ${p}`
  if (at === 'GET /healthz') return health(c)
  if (at === 'GET /' || at === 'GET /atlas') return page(c, /^\d{3}$/.test(c.url.searchParams.get('u') ?? '') ? c.url.searchParams.get('u')! : '')
  if (m === 'GET' && /^\/\d{3}$/.test(p)) return page(c, p.slice(1))
  if (m === 'GET' && p.startsWith('/q/')) return page(c, '', byCard(p.slice(3)))   // 题卡上的码。题撤回了，就是普通的首页
  if (at === 'POST /api/like') return like(c)
  const asked = m === 'GET' && /^\/questions(?:\/(e\d{3}|[1-9]\d{0,8})?)?$/.exec(p)
  if (asked) return square(c, asked[1] ?? '')
  if (at === 'GET /api/questions') return questions(c)
  if (sso.on() && at === 'GET /sso/go') return ssoGo(c)
  if (sso.on() && m === 'GET' && /^\/sso\/back(\/[\w-]{24})?$/.test(p)) return ssoBack(c, p.slice(10))
  if (at === 'POST /api/sso/out') signedOut(c)
  if (at === 'POST /api/sso/out') { await read(c); return json(c, { ok: true }, 200, { 'set-cookie': setCookie('challenge_me', '', 0) }) }
  if (at === 'GET /share') return shareAsk(c)
  if (at === 'POST /api/share/ok') return shareOk(c)
  if (at === 'POST /api/share/token') return shareToken(c)
  if (at === 'DELETE /api/share') return shareStop(c)
  if (at === 'GET /api/open.json') return openList(c)
  if (at === 'POST /api/open' || at === 'DELETE /api/open') return openSet(c)
  if (at === 'GET /api/mine') return json(c, ofMe(meOf(c) ?? fail(401, '请先登录。')))
  if (at === 'POST /api/mine') return claim(c)
  if (at === 'GET /share.jpg') return asset(c, '', 'a/share.jpg')                 // 转发出去时的配图，网址要固定
  const hit = m === 'GET' && /^\/([0-9a-f]{8})\/([\w./-]+)$/.exec(p)
  if (hit) return asset(c, hit[1], hit[2])
  if (at === 'POST /api/entry') return create(c)
  if (at === 'GET /api/entry') { const x = mine(c); return x.state === 'in' ? json(c, view(x)) : fail(404, '这道题已经撤回。') }
  if (at === 'PUT /api/entry') return change(c)
  if (at === 'DELETE /api/entry') return withdraw(c)
  if (at === 'POST /api/pic') return picAdd(c)
  if (at === 'PUT /api/pic' || at === 'DELETE /api/pic') return picEdit(c)
  if (at === 'POST /api/file') return fileStart(c)
  if (at === 'PUT /api/file') return filePiece(c)
  if (at === 'DELETE /api/file') return fileDrop(c)
  if (at === 'POST /api/art') return again(c)
  if (at === 'POST /api/talk') return talkOver(c)
  if (at === 'GET /api/wall') return gallery(c)
  if (at === 'POST /api/wall' || at === 'DELETE /api/wall') return hang(c)
  if (at === 'GET /api/wall/mine') { const x = mine(c); return x.state === 'in' && x.wall && existsSync(hangFile(x.no)) ? reply(c, 200, readFileSync(hangFile(x.no)), 'image/jpeg') : missing(c) }
  const card = m === 'GET' && /^\/wall\/(\d{1,9})\.([\w-]{16})$/.exec(p)
  if (card) return hangPicture(c, Number(card[1]), card[2], isStaff(c))
  const shot = m === 'GET' && /^\/pic\/(\d{1,9})\.([\w-]{16})$/.exec(p)
  if (shot) return picShow(c, Number(shot[1]), shot[2])
  const pic = m === 'GET' && /^\/art\/(\d{1,9})\.([\w-]{16})$/.exec(p)
  if (pic) return artFile(c, Number(pic[1]), pic[2])
  if (at === 'POST /api/confirm') return confirmMail(c)
  if (at === 'POST /api/find') return find(c)
  if (at === 'POST /api/e') return events(c)
  const q = m === 'GET' && /^\/qr(?:\/(\d{3}|q\/\d{1,9}-[\w-]{6}))?\.svg$/.exec(p)
  if (q) return code(c, q[1] ?? '', (c.url.searchParams.get('s') ?? '').replace(/[^\w-]/g, '').slice(0, 20))
  if (at === 'GET /group' || at === 'GET /contact') { const f = file(at.slice(5) + '.img'); if (!existsSync(f)) return missing(c); const b = readFileSync(f); return reply(c, 200, b, picture(b) || 'image/jpeg', { 'cache-control': 'no-cache' }) }
  if (at === 'GET /desk') { if (DEV) load(); return reply(c, 200, desk.replaceAll('{{rel}}', `${BASE}/${rel}`), TYPES.html, { 'content-security-policy': POLICY, 'x-robots-tag': 'noindex' }) }
  if (at === 'GET /desk/data') return reply(c, 200, readFileSync(join(here, 'page/data.html'), 'utf8').replaceAll('{{rel}}', `${BASE}/${rel}`), TYPES.html, { 'content-security-policy': POLICY, 'x-robots-tag': 'noindex' })
  if (at === 'POST /api/desk/login') return login(c)
  if (at === 'POST /api/said' || at === 'PUT /api/said') return heard(c)
  if (at === 'POST /api/desk/reply') return answer(c, staff(c))
  if (at === 'POST /api/desk/todo') return byDuty(c) ? todoSet(c) : missing(c)
  if (at === 'GET /api/desk/list' && byDuty(c)) return dutyList(c)
  if (at === 'POST /api/desk/pics' && c.url.searchParams.has('id')) return picKept(c, staff(c))
  if (p.startsWith('/api/desk/')) {
    const who = staff(c)
    if (at === 'GET /api/desk/list') { const t = todos(); return json(c, { who, now: Date.now(), duty: !!t, stats: stats(), list: rows().map(x => ({ ...x, todo: t?.list[x.no]?.todo ?? [], doubt: t?.list[x.no]?.why ?? '', from: unitName(x.u), lacking: lacking(x.form), files: filesOf(x.no), pics: picsOf(x.no), art: artOf(x.no), hang: x.wall ? hangLink(x.no) : '', share: { ...shareOf(x), ...crowdOf(x.no) }, changed: since(x, x.form), nudged: nudged(x.no) })) }) }
    if (at === 'GET /api/desk/versions') return json(c, all('SELECT v, at, form FROM versions WHERE no = ? ORDER BY v DESC', Number(c.url.searchParams.get('no'))).map(x => ({ ...x, form: JSON.parse(x.form) })))
    if (at === 'GET /api/desk/file') {
      const f = one<Upload>('SELECT * FROM files WHERE id = ? AND got = size', Number(c.url.searchParams.get('id'))) ?? fail(404, '没有这份附件。')
      log('desk_file', `${who} ${f.no} ${f.id}`)
      return reply(c, 200, readFileSync(pieces(f.id)), 'application/octet-stream', { 'content-disposition': `attachment; filename="file-${f.no}-${f.id}"; filename*=UTF-8''${encodeURIComponent(`${f.no}-${f.name}`)}` })
    }
    if (at === 'POST /api/desk/mark') return mark(c, who)
    if (at === 'GET /api/desk/data') return numbers(c, who)
    if (at === 'POST /api/desk/settings') return setTimes(c, who)
    if (at === 'POST /api/desk/pics') return picsSeen(c, who)
    if (at === 'POST /api/desk/nudge') return nudge(c, who)
    if (at === 'POST /api/desk/hang') {                                         // 挂出来；不挂、拿下来都要写一句原因，出题人看得到。本人没点过“挂出去”的挂不了
      const b = await read(c), no = Number(b.no), now = Date.now(), why = b.on ? null : String(b.why ?? '').trim().replace(/[。.]+$/, '').slice(0, 100)
      if (why === '') fail(422, '写一句原因，出题人要看的。')
      if (b.on && b.seen && one('SELECT 1 FROM entries WHERE no = ? AND max(at, wall) > ?', no, Number(b.seen))) fail(409, '出题人刚改过，看过新的再挂。')      // 学校域名上露出来的，得是组委会真看过的那一份
      if (who === HELPER && (!b.on || !b.seen || one('SELECT 1 FROM entries WHERE no = ? AND shut IS NOT NULL', no))) fail(409, '这张要由人来定。')
      if (!run(`UPDATE entries SET hung = ?, shut = ?, why = ? WHERE no = ? AND state = 'in' AND wall IS NOT NULL`, b.on ? now : null, b.on ? null : now, why, no).changes) fail(422, '出题人没有同意挂出来，或者已经撤回。')
      if (who !== HELPER) did(no, '看卡面'); log('desk_hang', `${who} ${no} ${b.on ? 'on' : 'off'}`); return json(c, { hung: b.on ? now : null, shut: b.on ? null : now, why })
    }
    if (at === 'POST /api/desk/open') {                                         // 放到 Shoal 的专栏；不放、收回要写一句原因。本人没点过同意的放不了
      const b = await read(c), no = Number(b.no), now = Date.now(), why = b.on ? null : String(b.why ?? '').trim().replace(/[。.]+$/, '').slice(0, 100)
      if (why === '') fail(422, '写一句原因，出题人要看的。')
      if (b.on && b.seen && one('SELECT 1 FROM entries WHERE no = ? AND max(at, open) > ?', no, Number(b.seen))) fail(409, '出题人刚改过，看过新的再放。')
      if (who === HELPER) still(no, Number(b.seen))
      if (!run(`UPDATE entries SET opened = ?, open_at = coalesce(open_at, ?), open_why = ?, held = '' WHERE no = ? AND state = 'in' AND open IS NOT NULL`, b.on ? now : null, now, why, no).changes) fail(422, '出题人没有同意放出去，或者已经撤回。')
      if (who !== HELPER) did(no, '看能不能公开', '看要不要收回'); log('desk_open', `${who} ${no} ${b.on ? 'on' : 'off'}`); return json(c, { opened: b.on ? now : null, open_why: why })
    }
    if (at === 'POST /api/desk/gift') {                                         // 纪念品发到哪一档了；发错了可以退回
      const b = await read(c), x = one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in'`, Number(b.no)), to = Number(b.at)
      if (x && moments && typeof b.moments === 'boolean') { run('UPDATE entries SET moments = ? WHERE no = ?', b.moments ? Date.now() : null, x.no); log('desk_gift', `${who} ${x.no} moments ${b.moments}`); return json(c, { moments: b.moments }) }   // 朋友圈的赞：看过截图，发了点一下
      if (!x || !(to === 0 || gifts.some(g => g.at === to))) return fail(404, '没有这道题，或者没有这一档。')
      if (to > likesOf(x.no)) fail(422, '赞还不够这一档。')
      run('UPDATE entries SET given = ? WHERE no = ?', to, x.no); log('desk_gift', `${who} ${x.no} ${to}`); return json(c, { given: to })
    }
    if (at === 'POST /api/desk/art') {                                          // 重画一张，或者撤下、恢复
      const b = await read(c), x = one<Entry>(`SELECT * FROM entries WHERE no = ? AND state = 'in'`, Number(b.no)) ?? fail(404, '没有这道题。')
      if (b.do === 'again') { if (!wantArt(x.no, formOf(x), 99)) fail(422, art.on() ? '已经在画，或者今天的张数用完了。' : '还没有接图像服务。') }
      else run(`UPDATE art SET state = ? WHERE id = (SELECT id FROM art WHERE no = ? AND state IN ('ready', 'off') ORDER BY id DESC LIMIT 1)`, b.do === 'off' ? 'off' : 'ready', x.no)
      log('desk_art', `${who} ${x.no} ${b.do === 'again' ? 'again' : b.do === 'off' ? 'off' : 'on'}`)
      return json(c, artOf(x.no))
    }
    if (at === 'POST /api/desk/group' || at === 'DELETE /api/desk/group') return group(c, who)
    if (at === 'GET /api/desk/export.csv' || at === 'GET /api/desk/judges.csv') { log('desk_export', `${who} ${p.slice(10, -4)}`); return p.endsWith('judges.csv') ? judges(c) : everything(c) }
  }
  missing(c)
}
// ---- 帮着把题说清楚：问一句、答一句，见 talk.ts。只有交过题、拿着链接的人能用 ----
let talking = 0
async function talkOver(c: Ctx) {
  const x = mine(c), b = await read(c)
  if (x.state !== 'in') fail(404, '这道题已经撤回。')
  if (!talk.on()) fail(404, '这个帮手没有开。')
  if (Date.now() >= CLOSE) fail(410, '征题已经截止了。')
  if (talking >= talk.lanes) fail(429, '现在用的人多，等几秒再点一次。')
  limit('talk ' + x.no, 60, DAY, '今天问得够多了，剩下的自己写几句就行。'); limit('talk', talk.daily, DAY, '今天帮忙的次数用完了，明天再来，或者自己写几句。')
  const form = check(b.form).form, said = (Array.isArray(b.said) ? b.said : []).slice(-talk.TURNS).map((t: any) => ({ ask: String(t?.ask ?? '').slice(0, 200), say: String(t?.say ?? '').slice(0, 2000) }))
  if (!form.title) fail(422, '先写一句问题。')
  const gone = new AbortController(), send = (v: object) => { if (!c.res.destroyed) c.res.write(JSON.stringify(v) + '\n') }, t = performance.now()
  talking++; c.res.on('close', () => gone.abort())
  c.res.writeHead(200, { ...SAFE, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
  try { const v = await talk.ask(NAME, { ...form, contact: formOf(x).contact ?? '' }, said, Array.isArray(b.own) ? b.own.map(String).slice(0, 20) : [], v => { if (v.ask !== '') send(v) }, gone.signal); send(v); log('talk', `${x.no} ${said.length + 1} ${Math.round(performance.now() - t)}ms ${Object.keys(v.fields).join()}${v.done ? ' done' : ''}`) }
  catch (e) { if (!gone.signal.aborted) { log('talk_fail', `${x.no} ${String((e as Error).message).slice(0, 200)}`); send({ say: '它这会儿没答上来，再点一次，或者自己写几句。' }) } }
  finally { talking--; c.res.end() }
}
const ipOf = (req: IncomingMessage) => (HOPS ? String(req.headers['x-forwarded-for'] ?? '').split(',').map(x => x.trim()).filter(Boolean).at(-HOPS) : '') || req.socket.remoteAddress || ''
export async function handle(req: IncomingMessage, res: ServerResponse) {
  const t = performance.now(), c = { req, res, ip: ipOf(req) } as Ctx
  try {
    c.url = new URL(req.url!, 'http://x')
    if (c.url.pathname === BASE) return void res.writeHead(301, { location: BASE + '/' + c.url.search }).end()
    if (!c.url.pathname.startsWith(BASE + '/')) return missing(c)
    c.path = c.url.pathname.slice(BASE.length)
    await asking.run(c, () => route(c))
  } catch (e) {
    if (!(e instanceof Oops)) console.error(new Date().toISOString(), req.method, c.path, e)
    // 内容还没收完就答话，入口那边正写到一半会断，访客看到的就成了“正在更新”。先收完再答
    if (!req.complete && !req.destroyed) await new Promise<void>(ok => { req.on('end', ok).on('close', ok).on('error', () => ok()).resume(); setTimeout(ok, 5000).unref() })
    if (res.headersSent) res.destroy()
    else json(c, { say: e instanceof Oops ? e.message : '出了点问题，写好的内容还在你这台设备上，请稍后再试。', ...(e instanceof Oops ? e.more : {}) }, e instanceof Oops ? e.status : 500)
  } finally {
    // 一行一个请求。不记查询串、题目内容和完整地址；地址只留当天有效的短码，用来看是不是同一处在刷
    if (standalone && !/^\/[0-9a-f]{8}\//.test(c.path ?? '') && c.path !== '/healthz') console.log([new Date().toISOString(), req.method, c.path, res.statusCode, Math.round(performance.now() - t) + 'ms', mac(day(Date.now()) + c.ip, 6), deviceOf(req.headers['user-agent'])].join(' '))
  }
}

// ---- 备份：有新内容就每十分钟留一份，两天以前的只留每天第一份，两周以前的清掉：撤回的题在备份里也留不过两周，页面上就是这么说的。最近三份总留着 ----
// 来访的记录占了库的绝大部分（一百万条约一百 MB），十分钟一份留两天，盘就满了，写的时候交题的人也得等。所以每天头一份是整库，其余的不带来访，只带题、信和收件台的操作
let copied = 0, fullDay = ''
function slim(to: string) {
  run('ATTACH ? AS copy', to)
  try {
    together(() => {
      db.exec('PRAGMA defer_foreign_keys = ON')
      for (const t of db.prepare(`SELECT name, sql FROM main.sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`).all() as { name: string; sql: string }[]) { db.exec(t.sql.replace(/^CREATE TABLE /, 'CREATE TABLE copy.')); db.exec(`INSERT INTO copy.${t.name} SELECT * FROM main.${t.name}${t.name === 'events' ? ` WHERE name BETWEEN 'desk_' AND 'desk_~'` : ''}`) }
      db.exec('DELETE FROM copy.sqlite_sequence; INSERT INTO copy.sqlite_sequence SELECT * FROM main.sqlite_sequence')
    })
  } finally { db.exec('DETACH copy') }
}
if (env.BACKUP_WAIT) setInterval(backup, Number(env.BACKUP_WAIT)).unref()        // 测试用
function backup() {
  settle()
  const last = one<{ at: number | null }>('SELECT MAX(at) AS at FROM entries')!.at ?? 0
  if (last <= copied) return
  const to = file(`backup/challenge-${clock(Date.now()).replace(/[-: ]/g, '')}.db`)
  const part = file('backup/part')                                             // 写完整了才改名：同一分钟里后一份盖掉前一份，写到一半的不会被当成备份
  rmSync(part, { force: true }); const today = day(Date.now()), full = () => { rmSync(part, { force: true }); run('VACUUM INTO ?', part); fullDay = today }
  if (fullDay !== today) full(); else try { slim(part) } catch (e) { console.error('backup', e); full() }      // 小的那种留不成，就还留整库
  chmodSync(part, 0o600); renameSync(part, to)
  // 附件和算私人链接的口令也跟着留一份，恢复时和库配得上；撤回的题，附件的副本一起删掉
  for (const d of ['files/', 'pics/']) {
    const kept = 'backup/' + d
    for (const f of readdirSync(file(d))) if (!existsSync(file(kept + f)) || statSync(file(kept + f)).size !== statSync(file(d + f)).size) { copyFileSync(file(d + f), file(kept + f)); chmodSync(file(kept + f), 0o600) }
    for (const f of readdirSync(file(kept))) if (!existsSync(file(d + f))) rmSync(file(kept + f))
  }
  if (!existsSync(file('backup/secret'))) { copyFileSync(file('secret'), file('backup/secret')); chmodSync(file('backup/secret'), 0o600) }
  copied = last
}
function tidy() {
  const seen = new Set<string>()
  for (const f of readdirSync(file('backup')).filter(f => f.endsWith('.db')).sort().slice(0, -3)) { const d = f.slice(10, 18), age = Date.now() - statSync(file('backup/' + f)).mtimeMs; if (age > 14 * DAY || (age > 2 * DAY && seen.has(d))) rmSync(file('backup/' + f)); seen.add(d) }
}
setInterval(() => { try { if (lead()) { backup(); tidy() } } catch (e) { console.error('backup', e) } }, 6e5).unref()

smtp()                                                                         // 邮箱写错了，启动时就说
function shutdown() {
  leaving = true
  try { settle(); if (leading) backup() } catch {}
  turn.close()
  db.close()
}
if (!standalone) process.once('exit', shutdown)
else {
  const server = createServer(handle)
  server.requestTimeout = 3e4; server.headersTimeout = 15e3; server.keepAliveTimeout = 75e3
  if (SOCK) rmSync(SOCK, { force: true })                                        // 上次被强行停掉时留下的
  server.listen(SOCK ? { path: SOCK, backlog: 4096 } : { port: PORT, host: HOST }, () => console.log(`征题站 ${HOME}　本机 ${SOCK || `http://${HOST}:${PORT}${BASE}/`}　版本 ${rel}　数据 ${DATA}　邮件${smtp() ? '已接通' : '没有配置'}　清华登录${sso.state()}　${share.state()}　收件台 ${DESK.size} 人　截止 ${clock(CLOSE)}`))
  // SIGTERM 是当场停，最多等 8 秒。USR2 是被新版换下来的：访客已经都在新版那边，把手上的请求答完、图画完、信发完再走
  for (const s of ['SIGTERM', 'SIGINT', 'SIGUSR2'] as const) process.on(s, () => {
    leaving = true
    server.close(function bye() {
      if (s === 'SIGUSR2' && (painting || sending)) return void setTimeout(bye, 100)
      shutdown(); process.exit(0)
    })
    server.closeIdleConnections(); if (s !== 'SIGUSR2') setTimeout(() => process.exit(0), 8000).unref()
  })
}
