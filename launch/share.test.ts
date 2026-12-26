// 把清华身份带到 Shoal、把本人同意的题放给 Shoal：起一个站，照着对方的样子走一遍，再照着坏人的样子走一遍。node --test launch/share.test.ts
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

const port = 20000 + Math.floor(Math.random() * 20000), dir = mkdtempSync(join(tmpdir(), 'share-')), at = `http://127.0.0.1:${port}/challenge`, KEY = 'k'.repeat(40), SHOAL = 'https://shoal.test', BACK = SHOAL + '/login/shuimu/callback'
// 假的学校登录：票是谁的，由测试说了算
const tickets = new Map<string, object>(), WHO = { zjh: '2024012345', xm: '林知远', yhlb: 'X0011', dw: '土木工程系', yhzt: 0, email: 'lin24@mails.tsinghua.edu.cn', yhz: [{ yhzid: 'X0011', yhzmc: '博士研究生' }] }
const school = createServer((q, r) => { const m = /verifyticket\/[^/]+\/([^/]+)\//.exec(q.url!); r.writeHead(200, { 'content-type': 'application/json' }).end(m ? JSON.stringify(tickets.has(m[1]) ? { result: 'success', code: 0, object: tickets.get(m[1]) } : { result: 'error', code: 1026 }) : '登录页') })
let child: ChildProcess
const start = (extra = {}) => new Promise<void>((ok, no) => { child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { env: { PATH: process.env.PATH, HOME: process.env.HOME, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: dir, DESK_KEYS: '小明:desk-key-for-test', SSO_APP: 'AI4S_TEST', SSO_ID: `http://127.0.0.1:${port + 1}`, SSO_ON: '1', SHARE_SHOAL: KEY, SHARE_SHOAL_AT: SHOAL + ',https://dev.shoal.test', SHARE_ON: '1', SHOW: '1', SHOAL_LINK: '1', ...extra } }); let said = ''; child.stdout!.on('data', d => { said += d; if (/征题站/.test(said)) ok() }); child.stderr!.on('data', d => { said += d }); child.on('exit', () => no(Error(said))) })
const stop = () => new Promise<void>(ok => { child.removeAllListeners('exit'); child.on('exit', () => ok()); child.kill('SIGTERM') })
before(async () => { await new Promise<void>(r => school.listen(port + 1, '127.0.0.1', () => r())); await start() })
after(async () => { await stop(); school.close(); rmSync(dir, { recursive: true, force: true }) })

const get = (path: string, cookie = '') => fetch(path.startsWith('http') ? path : at + path, { redirect: 'manual', headers: { cookie } }), where = (r: Response) => r.headers.get('location') ?? ''
const jar = (r: Response, name: string) => r.headers.getSetCookie().find(x => x.startsWith(name + '='))?.split(';')[0] ?? ''
const post = (path: string, body: unknown, cookie = '', more: Record<string, string> = {}, method = 'POST') => fetch(at + path, { method, headers: { cookie, 'content-type': 'application/json', ...more }, body: JSON.stringify(body) })
const pkce = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') } }
const query = (challenge: string, more: Record<string, string> = {}) => new URLSearchParams({ client_id: 'shoal', redirect_uri: BACK, response_type: 'code', scope: 'campus', state: 'state-12345678', code_challenge: challenge, code_challenge_method: 'S256', ...more }).toString()
const swap = (code: string, verifier: string, more: Record<string, string> = {}) => fetch(at + '/api/share/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'shoal', client_secret: KEY, code, redirect_uri: BACK, code_verifier: verifier, ...more }) })
// 走一遍学校登录，拿到登录凭证；cookie 是出发时带着的
const login = async (cookie = '', who: object = WHO, go = '/sso/go') => { const r = await get(go, cookie), state = where(r).split('/').at(-1)!, t = 'ticket-' + randomBytes(6).toString('hex'); tickets.set(t, who); const back = await get(`/sso/back/${state}?ticket=${t}`, [cookie, jar(r, 'challenge_sso')].filter(Boolean).join('; ')); return { me: jar(back, 'challenge_me'), to: where(back) } }
const data = async (r: Response) => JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(await r.text())![1])
const codeOf = (to: string) => new URL(to).searchParams.get('code')!

test('没登录的：先去学校登录，回来看到说明卡，点了继续才走；勾了什么才给什么', async () => {
  const { verifier, challenge } = pkce(), q = query(challenge), r = await get('/share?' + q); assert.equal(r.status, 303); assert.match(where(r), /\/challenge\/sso\/go\?share=1$/)
  const { me, to } = await login(jar(r, 'challenge_share'), WHO, '/sso/go?share=1'); assert.equal(to, `${at}/share?${q}`, '登录回来还是这一张卡，不是首页')
  const card = await get('/share?' + q, me), d = await data(card); assert.equal(card.status, 200); assert.match(card.headers.get('content-security-policy')!, /frame-ancestors 'none'/); assert.match(card.headers.get('cache-control')!, /no-store/)
  assert.deepEqual(d.me, { name: '林知远', role: '研究生', department: '土木工程系', email: 'lin24@mails.tsinghua.edu.cn', questions: [], handed: false }); assert.equal(d.away, `${BACK}?error=access_denied&state=state-12345678`); assert.ok(!JSON.stringify(d).includes('2024012345'), '学号不进网页')
  const ok = await (await post('/api/share/ok', { q, what: ['department', 'zjh', '__proto__'] }, me)).json(); assert.match(ok.to, /^https:\/\/shoal\.test\/login\/shuimu\/callback\?code=[\w-]{43}&state=state-12345678$/)
  const v = await swap(codeOf(ok.to), verifier), { person, access_token } = await v.json(); assert.equal(v.status, 200); assert.match(v.headers.get('cache-control')!, /no-store/); assert.ok(access_token)
  assert.deepEqual(person, { sub: person.sub, campus: '清华大学', role: '研究生', name: '', department: '土木工程系', email: '', questions: [] }); assert.match(person.sub, /^thu_[\w-]{32}$/)
  assert.equal((await swap(codeOf(ok.to), verifier)).status, 400, '同一个 code 只有一次')
  // 第二次：不再问，点一下就走，还是同一个编号；换一次登录也一样
  const two = pkce(), direct = await get('/share?' + query(two.challenge), me); assert.equal(direct.status, 303); assert.match(where(direct), /^https:\/\/shoal\.test\/login\/shuimu\/callback\?code=/)
  assert.equal((await (await swap(codeOf(where(direct)), two.verifier)).json()).person.sub, person.sub)
  const other = pkce(), again = await login('', { ...WHO, zjh: '2024099999', xm: '王一' }), oq = query(other.challenge); assert.equal((await get('/share?' + oq, again.me)).status, 200, '另一个人要重新问')
  const o = await (await post('/api/share/ok', { q: oq, what: ['name'] }, again.me)).json(), p = (await (await swap(codeOf(o.to), other.verifier)).json()).person; assert.equal(p.name, '王一'); assert.notEqual(p.sub, person.sub)
  // 收回同意：下次重新问
  assert.equal((await post('/api/share', {}, me, {}, 'DELETE')).status, 200); assert.equal((await get('/share?' + query(pkce().challenge), me)).status, 200)
  const db = new DatabaseSync(join(dir, 'challenge.db'), { readOnly: true }), kept = db.prepare('SELECT what, off FROM shares').all() as any[]; db.close(); assert.ok(kept.some(x => x.what === 'department' && x.off > 0), '收回只记时间，提供过什么的记录还在'); assert.ok(!JSON.stringify(kept).includes('2024012345'))
})
test('坏人的走法：换不到身份，也骗不走人', async () => {
  const { me } = await login(), { verifier, challenge } = pkce(), q = query(challenge)
  // 对方是谁、回到哪里，没登记过的一律不理，更不跳过去
  for (const more of [{ client_id: 'evil' }, { redirect_uri: 'https://evil.test/login/shuimu/callback' }, { redirect_uri: BACK + '/../../x' }, { redirect_uri: BACK + '?x=1' }, { redirect_uri: 'https://shoal.test.evil.test/login/shuimu/callback' }] as Record<string, string>[]) { const r = await get('/share?' + query(challenge, more), me); assert.equal(r.status, 404, JSON.stringify(more)); assert.equal(where(r), ''); assert.equal((await post('/api/share/ok', { q: query(challenge, more), what: [] }, me)).status, 400) }
  for (const more of [{ response_type: 'token' }, { code_challenge_method: 'plain' }, { code_challenge: 'short' }] as Record<string, string>[]) assert.match(where(await get('/share?' + query(challenge, more), me)), /error=invalid_request/)
  const bad = where(await get('/share?' + query(challenge, { state: 'x' }), me)); assert.match(bad, /error=invalid_request/)
  assert.equal((await post('/api/share/ok', { q, what: [] })).status, 401, '没登录的点不了'); assert.equal((await post('/api/share/ok', { q, what: [] }, me, { origin: 'https://evil.test' })).status, 403, '别的网站替他点，不算')
  const give = async () => codeOf((await (await post('/api/share/ok', { q, what: [] }, me)).json()).to)
  assert.equal((await swap(await give(), verifier, { client_secret: 'x'.repeat(40) })).status, 401); assert.equal((await swap(await give(), verifier, { client_id: 'other' })).status, 401)
  assert.equal((await swap(await give(), 'wrong-verifier')).status, 400); assert.equal((await swap(await give(), verifier, { redirect_uri: 'https://dev.shoal.test/login/shuimu/callback' })).status, 400); assert.equal((await swap(await give(), verifier, { grant_type: 'refresh_token' })).status, 400); assert.equal((await swap('A'.repeat(43), verifier)).status, 400)
  const c = await give(); assert.equal((await swap(c, 'wrong')).status, 400); assert.equal((await swap(c, verifier)).status, 400, '猜错一次，这个 code 就作废')
})
test('登录没成：留在这张卡上说清楚，能再登录，也能不带身份过去；普通登录不会被带到这里', async () => {
  const q = query(pkce().challenge), r = await get('/share?' + q), ask = jar(r, 'challenge_share'), go = await get('/sso/go?share=1', ask), state = where(go).split('/').at(-1)!, no = await get(`/sso/back/${state}?ticket=nobody-has-it`, `${ask}; ${jar(go, 'challenge_sso')}`)
  assert.equal(where(no), `${at}/share?${q}&in=no`); const d = await data(await get(where(no))); assert.equal(d.me, null); assert.equal(d.how, 'no'); assert.match(d.away, /access_denied/)
  assert.match((await login(ask)).to, /\/challenge\/#in=ok$/, '从首页登录的，还回首页')
  assert.equal((await data(await get('/share?' + query(pkce().challenge, { intent: 'connect' }), (await login('', { ...WHO, zjh: '2024000777' })).me))).connect, true)
})
const FORM = { title: '桥在抖吗？', contact: '林知远', role: '研究生', department: '土木工程系', email: 'lin24@mails.tsinghua.edu.cn', phone: '13800000000' }, WHOLE = { problem: '风一大，桥面就抖。', domain: '结构监测', tried: '无', goal: '误差不到一成。', method: '和传感器读数比', open: '不公开姓名', naming: '不申请', archive: '不同意' }
let nth = 0
const send = async (more: object = {}, top: object = {}, cookie = '') => { const x = await (await post('/api/entry', { idem: `open-idem-${String(++nth).padStart(10, '0')}`, agree: true, open: true, form: { ...FORM, ...WHOLE, ...more }, ...top }, cookie)).json(); return { ...x, k: { 'x-key': x.key }, change: async (form: object, version: number) => (await post('/api/entry', { version, form: { ...FORM, ...WHOLE, ...form } }, '', { 'x-key': x.key }, 'PUT')).json(), see: async () => (await fetch(at + '/api/entry', { headers: { 'x-key': x.key } })).json() } }
const list = async () => (await (await get('/api/open.json')).json()).list as any[], has = async (no: number) => (await list()).find(x => x.no === no)
const desk = async () => jar(await post('/api/desk/login', { key: 'desk-key-for-test' }), 'challenge_desk')

test('登录过的，写完整就自动放到 Shoal；只有题面那几栏，没有人', async () => {
  const { me } = await login(), half = await send({ problem: '', method: '' }, {}, me); assert.equal(half.open, ''); assert.equal(await has(half.no), undefined, '没写完整的不放')
  const y = await half.change({}, 1); assert.equal(y.open, 'on', '补完整的那一刻就放'); const one = await has(half.no)
  assert.deepEqual({ ...one, opened: 0, changed: 0, url: '' }, { no: half.no, title: '桥在抖吗？', problem: WHOLE.problem, domain: WHOLE.domain, stuck: '', tried: WHOLE.tried, share: '', data: '', compute: '', goal: WHOLE.goal, verify: '', method: WHOLE.method, cycle: '', department: '土木工程系', role: '研究生', likes: 0, art: null, pics: [], url: '', opened: 0, changed: 0 })
  // 别处写的“原题在水木研智”点回来，看得到这道题；没有挂过题卡图的，不指向不存在的图；没公开的只有编号
  const card = async (url: string) => JSON.parse(/<script[^>]*id="site"[^>]*>(.*?)<\/script>/s.exec(await (await get(url)).text())![1]).card; const back = await card(one.url); assert.deepEqual([back.no, back.title, back.src], [half.no, '桥在抖吗？', undefined]); const shy = await send({}, { open: false }, me); assert.equal((await card(`${at}/q/${shy.share?.code ?? ''}`))?.title, undefined)
  const text = JSON.stringify(await list()); for (const secret of ['林知远', 'lin24', '13800000000', half.key, '2024012345']) assert.ok(!text.includes(secret), secret)
  await new Promise(r => setTimeout(r, 5)); await half.change({ goal: '误差不到半成。' }, 2); const two = await has(half.no); assert.equal(two.goal, '误差不到半成。'); assert.equal(two.opened, one.opened); assert.ok(two.changed > one.changed, '改了题面，对方看得出要更新')
  await half.change({ goal: '误差不到半成。', phone: '13900000000' }, 3); assert.equal((await has(half.no)).changed, two.changed, '改的是不公开的那几栏，不算')
  // 收回、再放、撤回
  assert.equal((await (await post('/api/open', {}, '', half.k, 'DELETE')).json()).open, ''); assert.equal(await has(half.no), undefined); assert.equal((await (await post('/api/open', {}, '', half.k)).json()).open, 'on'); assert.ok(await has(half.no))
  await post('/api/entry', {}, '', half.k, 'DELETE'); assert.equal(await has(half.no), undefined, '撤回的题不留')
})
test('不自动放的几种：没说过会公开的、点了先不公开的、没登录的、内容像是不该公开的', async () => {
  const { me } = await login()
  const old = await send({}, { open: undefined }, me), hold = await send({}, { open: false }, me); assert.equal(old.open, '', '旧页面没写明会公开，交来的不放'); assert.equal(hold.open, ''); await hold.change({ goal: '改一下。' }, 1); assert.equal((await hold.see()).open, '', '改题也不会变成公开')
  const who = await send(); assert.equal(who.open, 'login'); assert.equal(await has(who.no), undefined)
  // 登录以后记到自己名下，这时才放
  await post('/api/mine', { keys: [who.key] }, me); assert.equal((await who.see()).open, 'on')
  for (const [more, why] of [[{ problem: '这批数据涉密，风一大桥面就抖。' }, /不能公开/], [{ tried: '有问题打我电话 13912345678' }, /手机号/], [{ data: '写信到 someone@example.org 要' }, /联系方式/], [{ problem: '林知远组里一直在看这座桥。' }, /名字/], [{ data: '涉密，不便给出' }, /不能公开/]] as const) { const x = await send(more, {}, me); assert.equal(x.open, 'wait', JSON.stringify(more)); assert.match(x.openWhy, why); assert.equal(await has(x.no), undefined) }
  assert.equal((await send({ share: '还没有数据', data: 'https://doi.org/10.1038/s41586-021-03819-2 和 2026 年 12 月 1 日到 20 日的 13800 条记录' }, {}, me)).open, 'on', '平常的话不误伤')
  // 放出去以后改成不该公开的，马上收回来等人看
  const x = await send({}, {}, me); assert.equal(x.open, 'on'); assert.equal((await x.change({ tried: '微信号：lin_zhiyuan_24' }, 1)).open, 'wait'); assert.equal(await has(x.no), undefined)
})
test('收件台：筛出来的看过可以放；放出去的也能收回来，改过再看', async () => {
  const { me } = await login(), key = await desk(), mark = (no: number, body: object) => post('/api/desk/open', { no, ...body }, key), x = await send({ problem: '内部资料里说，桥面一直在抖。' }, {}, me); assert.equal(x.open, 'wait')
  assert.equal((await mark(x.no, { on: true })).status, 200); assert.ok(await has(x.no)); assert.equal((await mark(x.no, { on: false })).status, 422, '收回要写原因')
  await mark(x.no, { on: false, why: '先问一下数据能不能给。' }); const seen = await x.see(); assert.deepEqual([seen.open, seen.openWhy], ['no', '先问一下数据能不能给']); assert.equal(await has(x.no), undefined)
  const again = await x.change({ problem: '风一大，桥面就抖。' }, 1); assert.equal(again.open, 'wait', '收回过的改了，还要看一次'); assert.match(again.openWhy, /上次没有放出去/); await mark(x.no, { on: true }); assert.equal((await x.see()).open, 'on')
  const hold = await send({}, { open: false }, me); assert.equal((await mark(hold.no, { on: true })).status, 422, '本人不公开的，组委会也放不了')
})
test('由我来管这道题的仓库：勾了才说是哪几道，只有本人名下、已经公开的', async () => {
  const { me } = await login('', { ...WHO, zjh: '2024066666' }), out = await send({}, {}, me), kept = await send({}, { open: false }, me); await send()
  const one = pkce(), q = query(one.challenge), d = await data(await get('/share?' + q, me)); assert.deepEqual(d.me.questions, [out.no])
  const no = await (await post('/api/share/ok', { q, what: [] }, me)).json(); assert.deepEqual((await (await swap(codeOf(no.to), one.verifier)).json()).person.questions, [])
  const two = pkce(), q2 = query(two.challenge), yes = await (await post('/api/share/ok', { q: q2, what: ['questions'] }, me)).json(), person = (await (await swap(codeOf(yes.to), two.verifier)).json()).person; assert.deepEqual(person.questions, [out.no]); assert.ok(!person.questions.includes(kept.no)); assert.equal(person.name, '')
})
test('对方悄悄来问（prompt=none）：没登录、没同意过的直接带着原因回去，不打扰；同意过的照常', async () => {
  const quiet = (challenge = pkce().challenge) => '/share?' + query(challenge, { prompt: 'none' }), no = await get(quiet()); assert.equal(no.status, 303); assert.equal(where(no), `${BACK}?error=login_required&state=state-12345678`)
  const { me } = await login('', { ...WHO, zjh: '2024077777' }); assert.equal(where(await get(quiet(), me)), `${BACK}?error=consent_required&state=state-12345678`)
  await post('/api/share/ok', { q: query(pkce().challenge), what: ['department'] }, me); const one = pkce(), yes = where(await get(quiet(one.challenge), me)); assert.equal((await (await swap(codeOf(yes), one.verifier)).json()).person.department, '土木工程系')
})
test('先同意、后交题的人：题公开了补问一次仓库由谁管，上次勾的还在；答过就不再问', async () => {
  const { me } = await login('', { ...WHO, zjh: '2024088888' }), card = async () => { const r = await get('/share?' + query(pkce().challenge), me); return r.status === 200 ? data(r) : null }
  assert.equal((await card()).me.handed, false, '名下没有题的，不问这一句'); await post('/api/share/ok', { q: query(pkce().challenge), what: ['email'] }, me); assert.equal(await card(), null)
  const x = await send({}, {}, me), again = await card(); assert.deepEqual([again.me.questions, again.had], [[x.no], ['email']]); assert.match(where(await get('/share?' + query(pkce().challenge, { prompt: 'none' }), me)), /error=consent_required/, '有一句还没问过：悄悄来问的先请回去，换当面来')
  const p = pkce(), r = await (await post('/api/share/ok', { q: query(p.challenge), what: ['email', 'questions', 'offered'] }, me)).json(), who = (await (await swap(codeOf(r.to), p.verifier)).json()).person; assert.deepEqual([who.questions, who.email !== ''], [[x.no], true]); assert.equal(await card(), null)
  const y = await send({}, {}, me), two = pkce(), later = where(await get('/share?' + query(two.challenge), me)); assert.deepEqual((await (await swap(codeOf(later), two.verifier)).json()).person.questions, [x.no, y.no], '以后交的，不用再问也带得过去')
})
test('自动公开以前的筛子：换着写法的联系方式、编号、藏着的字都拦得下，平常的科研话不误伤；没发表的问本人一句', async () => {
  const { risky, doubt } = await import('./share.ts'), held = (problem: string) => risky({ problem, contact: '林知远' })
  for (const t of ['联系我 138 1234 5678', '电话138-1234-5678', '１３８１２３４５６７８', '+86 13812345678', '座机 010-62781234', '身份证 11010519491231002X', '我的学号是2024012345', '2024012345', '住院号 0012345 的病人', '病历号：A12345', '加微信 abc_12345', '微信号是linzy2024', 'QQ12345678', 'vx：linzy2024', 'lin @ mails.tsinghua.edu.cn', '涉 密 项目的数据', '涉\u200b密', '这是保密协议里的内容', '林 知 远提出', '一\u200b二\u200b三\u200b四']) assert.notEqual(held(t), '', t)
  for (const t of ['误差不超过 1 毫米，采样 2000 赫兹，共 40 段', '用 RTX4090 训练 3 天，batch 1024', '微信小程序里的步数能不能用', '2024 年到 2026 年的 12000 条记录', '参考 arXiv:2105.01601 和 doi 10.1038/s41598-020-12345-6', '投资学里的一个老问题', '在投资决策里怎么用', '温度 300 K，压强 101325 Pa', '基因 TP53 的 393 个氨基酸']) assert.equal(held(t), '', t)
  assert.ok(doubt({ problem: '目前还没有发表过' }) && doubt({ data: '数据不能公开' }) && !doubt({ problem: '在投资学里' }))
  const { me } = await login('', { ...WHO, zjh: '2024044444' }), x = await send({ email: 'sure24@mails.tsinghua.edu.cn', problem: '初步结果还没有发表，桥面一直在抖。' }, {}, me); assert.equal(x.open, 'ask'); assert.ok(!(await list()).some(y => y.no === x.no)); const sure = await (await post('/api/open?sure=1', {}, '', x.k)).json(); assert.equal(sure.open, 'on'); assert.ok((await list()).some(y => y.no === x.no)); assert.equal((await x.change({ problem: '初步结果还没有发表，改了一句。' }, x.version)).open, 'on', '说过可以就不再问')
})
test('已经公开的题，改得缺了一栏也照样过筛子：新写的字不能没人看就出去', async () => {
  const { me } = await login('', { ...WHO, zjh: '2024011111', xm: '陈渡' }), form = { title: '隔着一条江，能看清桥在抖吗？', contact: '陈渡', role: '研究生', department: '土木工程系', email: 'chen@mails.tsinghua.edu.cn', problem: '桥面在风里一直有毫米级的抖动。', domain: '结构监测', tried: '无', goal: '量出位移', method: '和传感器比', open: '不公开姓名', naming: '不申请', archive: '不同意' }
  const x = await (await post('/api/entry', { idem: 'share-idem-hole-000001', agree: true, open: true, form }, me)).json(); assert.equal(x.open, 'on'); const change = async (more: object, version: number) => (await post('/api/entry', { version, form: { ...form, ...more } }, me, { 'x-key': x.key }, 'PUT')).json(), shown = async () => (await (await get('/api/open.json')).json()).list.find((q: any) => q.no === x.no)
  const bad = await change({ goal: '', problem: '有兴趣打我电话 138 0013 8000' }, 1); assert.deepEqual([bad.open, bad.lacking], ['wait', ['检验方式']]); assert.equal(await shown(), undefined)
  const half = await change({ goal: '' }, 2); assert.equal(half.open, 'wait', '还缺着，先不放回去'); const back = await change({}, 3); assert.equal(back.open, 'on'); const plain = await change({ goal: '', problem: '桥面在风里一直在抖。' }, 4); assert.equal(plain.open, 'on', '没问题的，写到一半也不收走'); assert.equal((await shown()).problem, '桥面在风里一直在抖。')
})
test('公开清单里的图：看过的才在，收回就打不开', async () => {
  const { me } = await login('', { ...WHO, zjh: '2024055555' }), x = await send({ email: 'pic24@mails.tsinghua.edu.cn' }, {}, me), jpg = Buffer.concat([Buffer.from('ffd8ffe000104a4649460001', 'hex'), Buffer.alloc(900, 7)]), key = await desk(), v = await (await fetch(at + '/api/pic?field=problem&w=800&h=600', { method: 'POST', headers: x.k, body: jpg })).json() as any
  const out = async () => (await list()).find(y => y.no === x.no)?.pics; assert.deepEqual(await out(), []); await post('/api/desk/pics', { no: x.no, ids: [v.pics[0].id], ok: true }, key); const [p] = await out(); assert.deepEqual([p.field, p.w, p.h], ['problem', 800, 600]); const url = at + '/' + p.url.split('/challenge/')[1]; assert.equal((await fetch(url)).status, 200); assert.notEqual(p.url.split('/').at(-1), v.pics[0].src.split('/').at(-1), '公开的链接和本人的不是一条')
  await post('/api/open', {}, '', x.k, 'DELETE'); assert.equal((await fetch(url)).status, 404); assert.equal((await fetch(at + '/' + v.pics[0].src)).status, 200, '本人还看得到')
})
test('向校外放开：身份选校外人士、留常用邮箱就能交；公开要组委会看过，单位不放出去；没放开时交不了', async () => {
  const out = { role: '校外人士', department: '某某医院', email: 'someone@hospital.example', contact: '周医生' }; const shut = await send(out); assert.match(JSON.stringify(shut), /"role":"请选一项"/); assert.equal(shut.no, undefined)
  await stop(); await start({ OPEN: '1' })
  const key = await desk(), mark = (no: number, body: object) => post('/api/desk/open', { no, ...body }, key)
  const x = await send(out); assert.ok(x.no); assert.deepEqual([x.open, x.openWhy], ['wait', '校外人士交的题'], '不叫他登录'); assert.ok(!(await list()).some(y => y.no === x.no))
  const wrong = await send({ ...out, role: '研究生' }); assert.match(JSON.stringify(wrong), /改选「校外人士」/)
  assert.equal((await mark(x.no, { on: true })).status, 200); const up = (await list()).find(y => y.no === x.no)!; assert.deepEqual([up.role, up.department], ['校外人士', '']); assert.ok(!JSON.stringify(up).includes('周医生') && !JSON.stringify(up).includes('hospital.example'))
  await stop(); await start()
})
test('没配密钥：没有这几个地址，页面上也不提', async () => {
  // 只开了题目公开：题照样放、照样有清单，去 Shoal 是普通链接
  await stop(); await start({ SHARE_SHOAL: '', SHARE_ON: '' }); const mine = await login(), out = await send({}, {}, mine.me); assert.equal(out.open, 'on'); assert.ok(await has(out.no)); assert.match(await (await get('/', mine.me)).text(), /"shoal":\{"at":"https:\/\/shoal\.test","id":false,"on":false\}/)
  await stop(); await start({ SHARE_SHOAL: '', SHARE_ON: '', SHOAL_LINK: '' }); assert.equal((await send({}, {}, mine.me)).open, 'on', '没有 Shoal 的入口，公开展示照样算'); assert.match(await (await get('/', mine.me)).text(), /"show":true,"shoal":null/)
  await stop(); await start({ SHARE_SHOAL: '', SHOW: '' }); const { me } = await login('', { ...WHO, zjh: '2024000888' }); assert.equal((await get('/share?' + query(pkce().challenge), me)).status, 404); assert.equal((await get('/api/open.json')).status, 404); assert.equal((await swap('A'.repeat(43), 'x')).status, 401); assert.match(await (await get('/')).text(), /"shoal":null/); assert.equal((await send({}, {}, me)).open, '')
  await stop(); await start({ SHARE_ON: '' }); assert.match(await (await get('/')).text(), /"id":false/); assert.equal((await get('/share?' + query(pkce().challenge), me)).status, 200, '能从对方那边先试')
})
