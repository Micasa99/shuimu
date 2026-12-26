// 统一认证的检查：起一个站，再拿真的那份 aicosmos/route.ts 对着一个假的 AICosmos 走一遍。node --test launch/sso.test.ts
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

const KEY = '0f'.repeat(32), port = 20000 + Math.floor(Math.random() * 20000), dir = mkdtempSync(join(tmpdir(), 'sso-')), at = `http://127.0.0.1:${port}/challenge`, AT = `http://127.0.0.1:${port + 1}`
process.env.SSO_KEY = process.env.SHUIMU_SSO_KEY = KEY; process.env.PORT = String(port + 1)
// 直接接的那一种，设置是装进来时读的，另装一份
const own = async (): Promise<typeof import('./sso.ts')> => { Object.assign(process.env, { SSO_APP: 'AI4S_TEST', SSO_ID: `http://127.0.0.1:${port + 2}` }); const m = await import('./sso.ts?own' as './sso.ts'); delete process.env.SSO_APP; delete process.env.SSO_ID; return m }
const { open, seal } = await import('./sso.ts'), { GET } = await import('./aicosmos/route.ts')
let child: ChildProcess, said = '', user: object | null = { name: '林知远', student_number: '0020240001', id_card: '不该带走' }, down = false
// 假的 AICosmos：start 送去登录，session 说现在是谁。只有带着它自己的域名和 cookie 来问，才答
const other = createServer((q, r) => {
  if (down) return void r.writeHead(502).end()
  if (q.url!.startsWith('/api/auth/tsinghua/start')) return void r.writeHead(307, { location: 'https://id.tsinghua.edu.cn/' }).end()
  const ok = user && q.headers.host === 'ai4edu.tsinghua.edu.cn' && /who=lin/.test(q.headers.cookie ?? ''); r.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { access_token: 'never-leaves', tsinghua_user: user } : {}))
})
const start = (extra = {}) => new Promise<void>((ok, no) => { child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATA_DIR: dir, SSO_KEY: KEY, SSO_ON: '1', SSO_AT: AT, DESK_KEYS: '测试:desk-key-for-test', ...extra } }); child.stdout!.on('data', d => { if (/征题站/.test(String(d))) { said = String(d); ok() } }); child.stderr!.on('data', d => no(Error(String(d)))) })
const stop = () => new Promise<void>(ok => { child.on('exit', () => ok()); child.kill('SIGTERM') })
before(async () => { await new Promise<void>(r => other.listen(port + 1, '127.0.0.1', () => r())); await start() })
after(async () => { await stop(); other.close(); rmSync(dir, { recursive: true, force: true }) })
const get = (path: string, cookie = '') => fetch(at + path, { redirect: 'manual', headers: { cookie } })
const jar = (r: Response, name: string) => r.headers.getSetCookie().find(x => x.startsWith(name + '='))?.split(';')[0] ?? '', where = (r: Response) => r.headers.get('location')!
const go = async (q = '?u=007&s=p') => { const r = await get('/sso/go' + q), to = new URL(where(r)); return { to, cookie: jar(r, 'challenge_sso'), state: new URL(to.searchParams.get('returnTo')!, to).searchParams.get('state')! } }
const hand = (state: string, headers: Record<string, string>) => GET(new Request(`http://localhost:2025/auth/tsinghua/handoff?state=${state}`, { headers: { host: 'ai4edu.tsinghua.edu.cn', ...headers } }))
const send = (cookie: string, n: number, contact = '林知远') => fetch(at + '/api/entry', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ idem: 'sso-idem-00000000' + n, agree: true, form: { title: '桥在抖吗？', contact, role: '研究生', department: '土木工程系', email: 'lin@mails.tsinghua.edu.cn' } }) }).then(r => r.json())

test('走完一圈：交的题记在本人名下，换一台设备登录找得回来', async () => {
  const { to, cookie, state } = await go()
  assert.equal(to.origin + to.pathname, AT + '/api/auth/tsinghua/start'); assert.match(to.searchParams.get('returnTo')!, /^\/auth\/tsinghua\/handoff\?state=/)
  const pre = await hand(state, { cookie: 'who=lin', rsc: '1' }); assert.equal(pre.status, 200); assert.equal(pre.headers.get('location'), null)
  const back = new URL(where(await hand(state, { cookie: 'who=lin' }))); assert.equal(back.origin + back.pathname, 'https://ai4science.tsinghua.edu.cn/challenge/sso/back')
  const sealed = back.searchParams.get('p')!; assert.ok(!/0020240001|never-leaves/.test(Buffer.from(sealed, 'base64url').toString('latin1')), '网址里看不出学号')
  assert.deepEqual(open(sealed, state), { id: '0020240001', name: '林知远', role: '', department: '', email: '' }, '对方只有姓名和学号，别的就空着')
  const r = await get('/sso/back' + back.search, cookie), me = jar(r, 'challenge_me'); assert.equal(r.status, 303); assert.match(where(r), /\/challenge\/007\?s=p#in=ok$/); assert.ok(me)
  const page = await get('/', me); assert.match(await page.text(), /"me":\{"contact":"林知远","role":"","department":"","email":""\}/); assert.match(page.headers.get('cache-control')!, /private/)
  const x = await send(me, 1); assert.equal(x.sso, true); assert.equal((await send('', 2)).sso, false)
  const mine = await (await get('/api/mine', me)).json(); assert.deepEqual(mine.map((y: any) => y.no), [x.no])
  const desk = jar(await fetch(at + '/api/desk/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"key":"desk-key-for-test"}' }), 'challenge_desk'); assert.match(await (await get('/api/desk/export.csv', desk)).text(), /"0020240001"/, '开头的 0 还在'); assert.deepEqual((await (await get('/api/desk/list', desk)).json()).stats.sso, { go: 1, in: 1, no: 0, down: 0, why: '' })
  await fetch(at + '/api/entry', { method: 'DELETE', headers: { 'x-key': x.key, 'content-type': 'application/json' }, body: '{}' }); assert.deepEqual(await (await get('/api/mine', me)).json(), [], '撤回以后不再挂在名下')
  const odd = await go('?u=<b>&s=a|b'); assert.match(where(await get('/sso/back?p=' + seal({ id: '2024000001', name: '某' }, odd.state), odd.cookie)), /\/challenge\/#in=ok$/, '乱写的来路不带回去')
  const out = await fetch(at + '/api/sso/out', { method: 'POST', headers: { cookie: me, 'content-type': 'application/json' }, body: '{}' }); assert.match(out.headers.get('set-cookie')!, /^challenge_me=;.*Max-Age=0/)
})
test('院系、邮箱、身份：对方有就带回来，认不准的空着，不猜', async () => {
  const back = async (more: object) => { user = { name: ' 林知远 ', student_number: 2024000001, ...more }; const { state } = await go(), r = await hand(state, { cookie: 'who=lin' }); return open(new URL(where(r)).searchParams.get('p')!, state)! }
  assert.deepEqual(await back({ dw: '清华大学 土木工程系', mail: 'Lin24@Mails.Tsinghua.edu.cn', user_type: '博士研究生', phone: '138', access: 'x' }), { id: '2024000001', name: '林知远', role: '研究生', department: '土木工程系', email: 'lin24@mails.tsinghua.edu.cn' })
  for (const [kind, role] of [['博士后', '博士后'], ['本科生', '本科生'], ['硕士', '研究生'], ['教授', '教师'], ['教职工', '教师'], ['X0011', ''], ['合同制人员', '']]) assert.equal((await back({ category: kind })).role, role, kind)
  assert.equal((await back({ email: 'lin@gmail.com' })).email, '', '不是清华邮箱的不替他填'); assert.equal((await back({ department: 7, email: null })).department, '')
  user = { name: '', student_number: '2024000001' }; const { state } = await go(); assert.equal(open(new URL(where(await hand(state, { cookie: 'who=lin' }))).searchParams.get('p')!, state), null, '没有姓名的不算登录成')
  user = { name: '林知远', student_number: '0020240001' }
})
test('假的、别人的、过期的、没登录的都不算；cookie 改一个字就作废', async () => {
  const { cookie, state } = await go(), me = { id: '2024000001', name: '某某' }, good = seal(me, state)
  const no = async (p: string, c = cookie) => { const r = await get('/sso/back?p=' + p, c); assert.match(where(r), /#in=no$/); assert.equal(jar(r, 'challenge_me'), '') }
  await no(''); await no('x'); await no(good.slice(0, -2) + 'AA'); await no(good, ''); await no(good, (await go()).cookie); await no(seal(me, state, Date.now() - 13e4)); await no(seal(me, state, Date.now(), Buffer.alloc(32, 1))); await no(seal(me, ''), '')
  const token = jar(await get('/sso/back?p=' + good, cookie), 'challenge_me'); assert.equal((await get('/api/mine', token)).status, 200)
  assert.equal((await get('/api/mine', token.replace(/me=(.)/, (_, x) => 'me=' + (x === 'A' ? 'B' : 'A')))).status, 401); assert.equal((await get('/api/mine')).status, 401)
  user = null; assert.match(where(await hand(state, { cookie: 'who=lin' })), /\?no=1$/); assert.equal((await hand('a', {})).status, 404)
})
test('只配了密钥：路通了能先试，页面上还看不见；对方连不上，不把人送过去', async () => {
  await stop(); await start({ SSO_ON: '' }); assert.match(await (await get('/')).text(), /"sso":false/); assert.match(where(await get('/sso/go')), /\/api\/auth\/tsinghua\/start/); assert.match(said, /清华登录只能自己打开/)
  await stop(); down = true; await start(); const r = await get('/sso/go?u=007'); assert.match(where(r), /\/challenge\/007#in=down$/); assert.equal(jar(r, 'challenge_sso'), ''); down = false
})
test('没登录时交的：拿着链接才记得到名下，自动的只记同名，能取消，记在别人名下的动不了', async () => {
  await stop(); await start(); const sign = async (id: string, name: string) => { const { cookie, state } = await go(); return jar(await get('/sso/back?p=' + seal({ id, name }, state), cookie), 'challenge_me') }, lin = await sign('2024000007', '林知远'), zhou = await sign('2024000008', '周其他')
  const claim = async (cookie: string, body: object) => { const r = await fetch(at + '/api/mine', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) as { took: number[]; list: { no: number }[] } } }
  const a = await send('', 71), b = await send('', 72, '王老师'), keys = [a.key, b.key, a.no + '.not-the-right-key-at-all', 7]
  assert.equal((await claim('', { keys })).status, 401); assert.deepEqual((await claim(lin, { keys, same: true })).took, [a.no], '自动的只记同名'); assert.deepEqual((await claim(zhou, { keys: [a.key] })).took, [], '已经是别人的'); assert.deepEqual((await claim(zhou, { keys: [a.key], drop: true })).took, [], '别人的也取消不了')
  const both = await claim(lin, { keys: [b.key] }); assert.deepEqual(both.took, [b.no]); assert.deepEqual(both.list.map(x => x.no), [a.no, b.no]); assert.deepEqual((await claim(lin, { keys: [a.key], drop: true })).list.map(x => x.no), [b.no]); assert.deepEqual((await (await get('/api/mine', lin)).json()).map((x: any) => x.no), [b.no])
})
test('点赞：登录了按人算，换一台设备不多算；登录前在这台设备上点过的换成本人的；同一个网络点满了，登录以后还能点', async () => {
  await stop(); await start(); const sign = async (id: string, name: string) => { const { cookie, state } = await go(); return jar(await get('/sso/back?p=' + seal({ id, name }, state), cookie), 'challenge_me') }, lin = await sign('2024000007', '林知远'), zhou = await sign('2024000008', '周其他')
  const press = async (c: string, device: number, cookie = '', on = true) => { const r = await fetch(at + '/api/like', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ c, id: String(device).padStart(32, '0'), on }) }); return { status: r.status, ...(await r.json()) as { likes?: number; say?: string } } }
  assert.equal((await press('050', 1)).likes, 1); assert.equal((await press('050', 1, lin)).likes, 1, '登录前点的换成本人的，不算两个'); assert.equal((await press('050', 2, lin)).likes, 1, '同一个人换一台设备'); assert.equal((await press('050', 2, zhou)).likes, 2); assert.equal((await press('050', 3, lin, false)).likes, 1, '在哪台上都能收回自己的')
  for (let i = 10; i < 30; i++) await press('051', i); const full = await press('051', 41); assert.equal(full.status, 429); assert.match(full.say!, /登录以后/); assert.equal((await press('051', 41, lin)).likes, 21)
})
test('不配、配错：没有登录，也没有这两个地址，照常收题，日志里说清楚', async () => {
  let n = 3; for (const [env, log] of [[{ SSO_KEY: '' , SSO_ON: '' }, '没有配'], [{ SSO_KEY: 'abc' }, '没有开：SSO_KEY 要 64 位'], [{ SSO_KEY: '' }, '没有开：还缺 SSO_APP 或 SSO_KEY']] as [object, string][]) { await stop(); await start(env); assert.match(await (await get('/')).text(), /"sso":false/); assert.equal((await get('/sso/go')).status, 404); assert.equal((await send('', n++)).sso, false); assert.match(said, new RegExp('清华登录' + log)) }
  await stop(); await start({ SSO_ON: 'yes' }); assert.match(await (await get('/')).text(), /"sso":false/); assert.match(said, /只能自己打开 \/sso\/go 试：SSO_ON 要填 1/)
})
// ---- 直接接学校：照文档搭一个假的 id.tsinghua，票只能用一次，IP 要对得上 ----
let HERE = '127_0_0_1'
const WHO = { zjh: '2024012345', xm: ' 林知远 ', yhlb: 'X0011', yhm: 'lin24', dwh: '012', dw: '计算机系', yhzt: 0, email: 'Lin24@mails.tsinghua.edu.cn', yhz: [{ yhzid: 'X0011', yhzmc: '博士研究生' }, { yhzid: 'zz', yhzmc: '博士后之家' }] }
const tickets = new Map<string, object>(), asked: string[] = []
const school = createServer((q, r) => {
  const m = /^\/thuser\/authapi\/verifyticket\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(q.url!), json = (v: object) => r.writeHead(200, { 'content-type': 'application/json;charset=UTF-8' }).end(JSON.stringify(v))
  if (!m) return void r.writeHead(200).end('学校的登录页')
  asked.push(q.url!); const [, app, ticket, ip] = m, who = tickets.get(ticket); if (decodeURIComponent(ip) === HERE) tickets.delete(ticket)
  json(!['AI4S_TEST', 'GROUP_APP'].includes(app) ? { result: 'error', code: 1027 } : !who ? { result: 'error', code: 1026 } : decodeURIComponent(ip) !== HERE ? { result: 'error', code: 1028 } : 'code' in who ? { result: 'error', ...who } : { result: 'success', code: 0, object: who })
})
const OWN = { SSO_KEY: '', SSO_APP: 'AI4S_TEST', SSO_SEQ: '1', SSO_ID: `http://127.0.0.1:${port + 2}`, SSO_NAME: '测试平台' }
test('直接接学校：跳转照文档拼，拿票换人，姓名、院系、身份、邮箱都带回来', async () => {
  await new Promise<void>(r => school.listen(port + 2, '127.0.0.1', () => r())); await stop(); await start(OWN); assert.match(said, /已打开，直接接学校/)
  const r = await get('/sso/go?u=007&s=p'), to = where(r), cookie = jar(r, 'challenge_sso'), state = to.split('/').at(-1)!
  assert.equal(to, `http://127.0.0.1:${port + 2}/do/off/ui/auth/login/form/${createHash('md5').update('AI4S_TEST').digest('hex')}/1?/challenge/sso/back/${state}`); assert.match(state, /^[\w-]{24}$/)
  tickets.set('pm8EKA0Hpw2n01A2', WHO); const back = await get(`/sso/back/${state}?ticket=pm8EKA0Hpw2n01A2`, cookie), me = jar(back, 'challenge_me'); assert.match(where(back), /\/challenge\/007\?s=p#in=ok$/); assert.deepEqual(asked, ['/thuser/authapi/verifyticket/AI4S_TEST/pm8EKA0Hpw2n01A2/' + HERE])
  const page = await (await get('/', me)).text(); assert.match(page, /"me":\{"contact":"林知远","role":"研究生","department":"计算机系","email":"lin24@mails.tsinghua.edu.cn"\}/); assert.match(page, /"called":"测试平台"/); assert.ok(!page.includes('2024012345'), '学号不放进网页')
  assert.equal((await send(me, 91)).sso, true)
  // 同一张票、别人的随机号、没有随机号，都不行
  const no = async (path: string, c = cookie) => { const r = await get(path, c); assert.match(where(r), /#in=no$/); assert.equal(jar(r, 'challenge_me'), '') }
  await no(`/sso/back/${state}?ticket=pm8EKA0Hpw2n01A2`); tickets.set('t2t2t2t2', WHO); await no(`/sso/back/${'x'.repeat(24)}?ticket=t2t2t2t2`); await no(`/sso/back/${state}?ticket=t2t2t2t2`, ''); await no('/sso/back?ticket=t2t2t2t2'); assert.ok(tickets.has('t2t2t2t2'), '随机号不对，票都不拿去问')
  await no(`/sso/back/${state}?ticket=../../x`); await no(`/sso/back/${state}`)
  // 去学校时一个地址、回来时另一个（代理、手机换网、IPv4 和 IPv6）：单独说，本人关掉代理就能好
  tickets.set('t3t3t3t3', { code: 1028 }); const moved = await get(`/sso/back/${state}?ticket=t3t3t3t3`, cookie); assert.match(where(moved), /#in=ip$/); assert.equal(jar(moved, 'challenge_me'), '')
})
test('直接接学校：换不成的说得清为什么，只进日志；身份认名字，认不准的空着', async () => {
  const { redeem } = await own(), as = async (more: object, ip = '127.0.0.1') => { tickets.set('ticket-1', { ...WHO, ...more }); return redeem('ticket-1', ip) }
  for (const [code, why] of [[1026, /1026 票不存在/], [1029, /1029 来验票的服务器 IP 没有登记/], [1030, /1030 没有权限/], [4444, /4444/]] as [number, RegExp][]) await assert.rejects(async () => { tickets.set('ticket-1', { code }); await redeem('ticket-1', '127.0.0.1') }, why)
  await assert.rejects(as({}, '10.0.0.1'), /1028 .*，v4$/); await assert.rejects(as({ yhzt: 1 }), /不是在校状态/); await assert.rejects(as({ yhzt: 9999 }), /不是在校状态/); await assert.rejects(as({ xm: '' }), /没有学工号或者姓名/); await assert.rejects(redeem('a/b', '1.1.1.1'), /没有带票/)
  assert.equal((await as({}, '::ffff:127.0.0.1')).id, '2024012345')
  // 数字写成字符串也接得住；缺了在校状态的照样拦下
  assert.equal((await as({ yhzt: '0' })).id, '2024012345'); await assert.rejects(as({ yhzt: undefined }), /不是在校状态/); tickets.set('ticket-1', { code: '1026' }); await assert.rejects(redeem('ticket-1', '127.0.0.1'), /1026 票不存在/)
  // IPv6：先原样放，对不上再换一种写法；两种都不对，才算对不上
  for (const good of ['2402:f000:1::5', '2402_f000_1__5']) { HERE = good; asked.length = 0; assert.equal((await as({}, '2402:f000:1::5')).id, '2024012345', good); assert.ok(decodeURIComponent(asked[0]).endsWith('/2402:f000:1::5')); HERE = '127_0_0_1' }
  await assert.rejects(as({}, '2402:f000:1::9'), /1028 .*，v6$/)
  for (const [yhlb, yhzmc, role] of [['J0000', '在职教工', '教师'], ['J0054', '', '教师'], ['J0054', '博士后', '博士后'], ['X0031', '本科生', '本科生'], ['X0021', '硕士研究生', '研究生'], ['X0011', '博士研究生', '研究生'], ['X0011', '', ''], ['Q9', '校友', '']]) assert.equal((await as({ yhlb, yhz: yhzmc ? [{ yhzid: yhlb, yhzmc }, { yhzid: 'other', yhzmc: '本科生辅导员' }] : [] })).role, role, yhlb + yhzmc)
  assert.deepEqual(await as({ zjh: 2025980001, dw: null, email: 'x@gmail.com', yhz: null, yhlb: 'X0011' }), { id: '2025980001', name: '林知远', role: '', department: '', email: '' })
})
test('同校别的网站塞来的登录不算：正式站上只认 __Host- 开头的，它们写不进来', async () => {
  await stop(); await start({ ...OWN, ORIGIN: 'https://ai4science.tsinghua.edu.cn' }); const r = await get('/sso/go'), cookie = jar(r, '__Host-challenge_sso'), state = where(r).split('/').at(-1)!
  assert.match(r.headers.getSetCookie()[0], /^__Host-challenge_sso=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800; Secure$/)
  tickets.set('host-ticket', WHO); const back = await get(`/sso/back/${state}?ticket=host-ticket`, cookie), me = jar(back, '__Host-challenge_me'); assert.match(where(back), /^https:\/\/ai4science\.tsinghua\.edu\.cn\/challenge\/#in=ok$/); assert.ok(back.headers.getSetCookie().every(x => /; Path=\/;.*; Secure$/.test(x) && !/Domain/i.test(x)))
  const seen = async (c: string) => /"me":\{/.test(await (await get('/', c)).text()); assert.ok(await seen(me)); assert.ok(!await seen(me.replace('__Host-', ''))); assert.ok(await seen(me.replace('__Host-', '').replace(/=.*/, '=someone.else') + '; ' + me), '塞来的那份不碍事')
})
test('换登录的入口，还是同一个人：借组里的交的题，换成我们自己的以后都在，登录着的也不掉', async () => {
  await stop(); await start(); const a = await go(), me = jar(await get('/sso/back?p=' + seal({ id: WHO.zjh, name: '林知远' }, a.state), a.cookie), 'challenge_me'), sent = [(await send(me, 95)).no]
  // 组里的 AppID（由它的域名把结果原样转过来），再到我们自己的，再退回组里的
  for (const [i, app] of ['GROUP_APP', 'AI4S_TEST', 'GROUP_APP'].entries()) {
    await stop(); await start({ ...OWN, SSO_APP: app }); const r = await get('/sso/go'), state = where(r).split('/').at(-1)!, ticket = 'move-' + i + app; tickets.set(ticket, WHO)
    const now = jar(await get(`/sso/back/${state}?ticket=${ticket}`, jar(r, 'challenge_sso')), 'challenge_me'); assert.ok(now); sent.push((await send(now, 96 + i)).no)
    for (const who of [me, now]) { const mine = (await (await get('/api/mine', who)).json()).map((y: any) => y.no); assert.ok(sent.every(no => mine.includes(no)), `${app}：${mine}`) }
  }
})
test('直接接学校：学校那边连不上，不把人送过去；AppID 写错了，登录不开、收题照常', async () => {
  await stop(); await start({ ...OWN, SSO_ID: 'http://127.0.0.1:1' }); assert.match(where(await get('/sso/go')), /#in=down$/); assert.equal((await send('', 92)).sso, false)
  await stop(); await start({ ...OWN, SSO_APP: 'a b/c' }); assert.match(await (await get('/')).text(), /"sso":false/); assert.match(said, /SSO_APP 或 SSO_SEQ 写得不对/); school.close()
})
