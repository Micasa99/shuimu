// 收题服务的检查：真的起一个进程、一个临时目录，从 HTTP 走。node --test --test-timeout=20000 launch/server.test.ts
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as web } from 'node:http'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync(join(tmpdir(), 'challenge-')), port = 20000 + Math.floor(Math.random() * 20000), smtpPort = port + 1, at = `http://127.0.0.1:${port}/challenge`
const letters: string[] = [], key = 'desk-key-for-test'
let child: ChildProcess, mailDown = false, out = ''
// 一个只会收信的邮局
const box = createServer((s: Socket) => { let data = false, text = ''; s.write(mailDown ? '421 later\r\n' : '220 hi\r\n'); s.on('error', () => {}); s.on('data', d => { for (const line of d.toString().split('\r\n')) { if (data) { if (line === '.') { data = false; letters.push(text); text = ''; s.write('250 ok\r\n') } else text += line + '\n' } else if (/^DATA/.test(line)) { data = true; s.write('354 go\r\n') } else if (/^QUIT/.test(line)) s.end(); else if (line) s.write('250 ok\r\n') } }) })
const start = (extra = {}) => new Promise<void>((ok, no) => {
  child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATA_DIR: dir, DESK_KEYS: `测试:${key}`, SMTP_URL: `smtp://127.0.0.1:${smtpPort}`, MAIL_FROM: 'call@example.org', NOTIFY_TO: 'team@example.org', NOTIFY_WAIT: '0', NUDGE_WAIT: '0', WATCH_KEY: 'watch', TRUST_PROXY: '1', ...extra } })
  child.stdout!.on('data', d => { out += d; if (/征题站/.test(String(d))) ok() }); child.stderr!.on('data', d => { out += d }); child.on('exit', c => no(Error('exit ' + c + out)))
})
const stop = () => new Promise<void>(ok => { child.removeAllListeners('exit'); if (child.exitCode !== null) return ok(); child.on('exit', () => ok()); child.kill('SIGTERM') })
before(async () => { await new Promise<void>(r => box.listen(smtpPort, '127.0.0.1', () => r())); await start() })
after(async () => { await stop(); box.close(); rmSync(dir, { recursive: true, force: true }) })
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(at + path, { method, headers: { ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }), text = await r.text()
  let v: any = text
  try { v = JSON.parse(text) } catch {}
  return { status: r.status, v, head: r.headers }
}
const form = { title: '隔着一条江，能看清桥在抖吗？', contact: '张三', role: '研究生', department: '土木工程系', email: 'zhangs24@mails.tsinghua.edu.cn' }
const WHOLE = { problem: '风一大，桥面就抖。', domain: '结构监测', tried: '无', goal: '误差不到一成。', method: '和传感器读数比', open: '不公开姓名', naming: '不申请', archive: '不同意' }
let n = 0
const send = (more = {}, top = {}) => call('POST', '/api/entry', { idem: `test-idem-${String(++n).padStart(12, '0')}`, agree: true, form: { ...form, ...more }, u: '007', src: 'p', ...top })
const until = async (f: () => unknown) => { for (let i = 0; i < 80; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 50)) } assert.fail('等不到 ' + f) }
const decode = (m: string) => Buffer.from(m.split('\n\n').slice(1).join(''), 'base64').toString()

test('一句话加名字就先记下，马上有题号和自己的链接；写完整了再寄“收到了”；信里的链接能确认邮箱', async () => {
  const r = await send()
  assert.equal(r.status, 201); assert.deepEqual(r.v.lacking, ['题面', '已有基础', '检验方式', '署名授权']); assert.equal(r.v.checked, false)
  await until(() => letters.length >= 2)
  const mine = letters.map(decode).find(x => x.includes('你的问题先记下了'))!, team = letters.map(decode).find(x => x.includes('收件台'))!
  assert.match(team, /【姓名】张三/); assert.match(team, /来自 土木工程系 \/ p/); assert.ok(!team.includes(r.v.key), '给组委会的抄送里不能有出题人的私人链接')
  const [, k, m] = /#k=([\w.-]+)&m=([\w-]+)/.exec(mine)!
  assert.equal(k, r.v.key)
  assert.equal((await call('POST', '/api/confirm', { m: 'wrong' }, { 'x-key': k })).v.checked, false)
  assert.match(mine, /还差「题面」「已有基础」「检验方式」「署名授权」/); assert.equal((await call('POST', '/api/confirm', { m }, { 'x-key': k })).v.checked, true)
  const whole = await call('PUT', '/api/entry', { version: 1, form: { ...form, ...WHOLE } }, { 'x-key': k }); assert.deepEqual(whole.v.lacking, []); await until(() => letters.map(decode).some(x => x.includes('你的题目已经收到')))
  const again = letters.length; await call('PUT', '/api/entry', { version: 2, form: { ...form, ...WHOLE, domain: '结构监测、计算机视觉' } }, { 'x-key': k }); await until(() => letters.length > again); await new Promise(r => setTimeout(r, 150)); assert.equal(letters.map(decode).filter(x => x.includes('你的题目已经收到')).length, 1, '写完整以后再改，不再打扰出题人')
})
test('一口气写完的只收到一封信；走开的，过一会儿才提醒接着写', async () => {
  await stop(); await start({ NUDGE_WAIT: '700' }); const was = letters.length, mine = () => letters.slice(was).map(decode).filter(x => x.includes('这条链接只属于你'))
  const { v } = await send({ title: '一口气写完的题' }); await call('PUT', '/api/entry', { version: 1, form: { ...form, title: '一口气写完的题', ...WHOLE } }, { 'x-key': v.key }); await send({ title: '写到一半走开的题' })
  await until(() => mine().length >= 1); assert.equal(mine().length, 1); assert.match(mine()[0], /已经收到[\s\S]*一口气写完的题/)
  await until(() => mine().length >= 2); await new Promise(r => setTimeout(r, 300)); assert.equal(mine().length, 2); assert.match(mine()[1], /先记下了[\s\S]*写到一半走开的题[\s\S]*接着写/); await stop(); await start()
})
test('连点、断网重试只有一题', async () => {
  const body = { idem: 'same-idem-same-idem', agree: true, form }
  const all = await Promise.all(Array.from({ length: 20 }, () => call('POST', '/api/entry', body)))
  assert.equal(new Set(all.map(x => x.v.no)).size, 1); assert.equal(all.filter(x => x.status === 201).length, 1)
})
test('交错的、没同意的、校外邮箱都不收，并说清楚哪一栏', async () => {
  for (const [more, k] of [[{ title: '' }, 'title'], [{ email: 'a@gmail.com' }, 'email'], [{ email: 'a@tsinghua.edu.cn.evil.com' }, 'email'], [{ role: '校长' }, 'role'], [{ title: '长'.repeat(81) }, 'title']] as const) { const r = await send(more); assert.equal(r.status, 422); assert.ok(r.v.errors[k], k) }
  assert.equal((await send({}, { agree: false })).status, 422)
  assert.equal((await call('POST', '/api/entry', { idem: 'x'.repeat(20), agree: true, form, website: 'spam' })).status, 400)
  assert.equal((await call('POST', '/api/entry', { idem: 'x'.repeat(20), agree: true, form }, { origin: 'https://evil.example' })).status, 403)
})
test('改题留下每一版；两处同时改，后来的会被拦下', async () => {
  const { v } = await send(), h = { 'x-key': v.key }
  const a = await call('PUT', '/api/entry', { version: 1, form: { ...form, problem: '风一大，桥面就抖。', domain: '结构监测' } }, h)
  assert.equal(a.v.version, 2); assert.deepEqual(a.v.lacking, ['已有基础', '检验方式', '署名授权'])
  const late = await call('PUT', '/api/entry', { version: 1, form: { ...form, problem: '另一台电脑上写的' } }, h)
  assert.equal(late.status, 409); assert.equal(late.v.now.form.problem, '风一大，桥面就抖。')
  assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': v.key.slice(0, -1) + (v.key.endsWith('A') ? 'B' : 'A') })).status, 404)
  assert.equal((await call('GET', '/api/entry')).status, 404)
  // 帮手只给拿着自己链接的人用；没接模型就说没开
  assert.equal((await call('POST', '/api/talk', { form: { title: '桥' }, said: [] })).status, 404); assert.match((await call('POST', '/api/talk', { form: { title: '桥' }, said: [] }, { 'x-key': v.key })).v.say, /没有开/)
})
test('照提交表：该填的都有了才算写完整；没试过填“无”就行；申请冠名要写单位；学生的表里不留学术委员会那几项', async () => {
  const left = async (more: object) => (await send({ ...WHOLE, ...more })).v.lacking
  assert.deepEqual(await left({}), []); assert.deepEqual(await left({ tried: '', stuck: ['计算或推理出错'] }), []); assert.deepEqual(await left({ tried: '', stuck: ['其他'] }), ['已有基础'], '只勾“其他”等于没说'); assert.deepEqual(await left({ tried: '' }), ['已有基础']); assert.deepEqual(await left({ method: ' ', verify: ['专家评审'] }), ['检验方式']); assert.deepEqual(await left({ domain: '' }), ['题面'])
  assert.deepEqual(await left({ naming: '申请院系冠名' }), ['署名授权']); assert.deepEqual(await left({ naming: '申请院系冠名', unit: '清华大学土木工程系' }), []); assert.deepEqual(await left({ archive: '' }), ['署名授权'])
  const kept = async (role: string) => { const f = (await send({ role, committee: '愿意，可参加评审', invite: ['我直接邀请'], peers: '某某', unit: '没申请冠名却写了单位', advisor: '李老师', ...WHOLE })).v.form; return [f.committee, f.peers, f.unit, f.advisor] }
  assert.deepEqual(await kept('研究生'), [undefined, undefined, undefined, '李老师']); assert.deepEqual(await kept('教师'), ['愿意，可参加评审', '某某', undefined, undefined])
})
test('附件切块传，断了能接上，传错的块不会写坏文件', async () => {
  const { v } = await send(), h = { 'x-key': v.key }, data = new Uint8Array(1_300_000).map((_, i) => i * 7 % 251)
  assert.match((await call('POST', '/api/file', { name: '病毒.exe', size: 10 }, h)).v.say, /收不了/)
  assert.equal((await call('POST', '/api/file', { name: '大.pdf', size: 21 * 1024 ** 2 }, h)).status, 422)
  const { v: f } = await call('POST', '/api/file', { name: '填好的 提交表.docx', size: data.length }, h), put = (from: number, to: number) => call('PUT', `/api/file?id=${f.id}&at=${from}`, data.slice(from, to), h)
  assert.equal((await put(0, 524288)).v.got, 524288)
  assert.equal((await put(0, 524288)).v.got, 524288, '同一块重发，不重复写')
  assert.equal((await call('POST', '/api/file', { name: '填好的 提交表.docx', size: data.length }, h)).v.got, 524288, '重新选同一个文件，从断的地方接')
  assert.equal((await call('GET', '/api/entry', undefined, h)).v.files.length, 0, '没传完的不算')
  await put(524288, 1048576); assert.equal((await put(1048576, 1_300_000)).v.got, 1_300_000)
  assert.deepEqual((await call('GET', '/api/entry', undefined, h)).v.files.map((x: any) => x.name), ['填好的 提交表.docx'])
  assert.equal((await call('PUT', `/api/file?id=${f.id}&at=0`, data.slice(0, 10), { 'x-key': (await send()).v.key })).status, 404, '别人的链接动不了')
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, 'files', String(f.id)))), data)
})
test('附件：空壳不占份数；要拒绝的，把内容收完再答，入口那边不会写到一半断掉', async () => {
  const { v } = await send(), h = { 'x-key': v.key }, start = (n: number) => call('POST', '/api/file', { name: `数据${n}.zip`, size: 6e6 }, h)
  for (let n = 0; n < 6; n++) assert.equal((await start(n)).status, 201); assert.match((await start(6)).v.say, /最多 6 份/)
  const db = new DatabaseSync(join(dir, 'challenge.db')); db.exec('PRAGMA busy_timeout = 3000'); db.prepare('UPDATE files SET at = at - 600000 WHERE no = ?').run(v.no); db.close(); assert.equal((await start(6)).status, 201, '六份都一块没传上来，换几份再传')
  const { early, text } = await new Promise<{ early: boolean; text: string }>((ok, no) => {
    const s = connect(port, '127.0.0.1'), got: Buffer[] = []; let all = false, early = false
    s.on('data', b => { early ||= !all; got.push(b) }).on('end', () => ok({ early, text: Buffer.concat(got).toString() })).on('error', no)
    s.write('PUT /challenge/api/file?id=1&at=0 HTTP/1.1\r\nHost: x\r\nX-Key: 1.bad\r\nConnection: close\r\nContent-Length: 524288\r\n\r\n'); s.write(Buffer.alloc(262144)); setTimeout(() => { all = true; s.write(Buffer.alloc(262144)) }, 200)
  }); assert.equal(early, false); assert.match(text, /^HTTP\/1\.1 404 /); assert.match(text, /题目已经撤回/)
})
test('联系用的微信码：收件台里放、换、拿掉，和群码各是各的；没登录的动不了', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), site = async () => JSON.parse(/<script[^>]*id="site"[^>]*>(.*?)<\/script>/s.exec(await (await fetch(at + '/')).text())![1]), send_ = (path: string, cookie = '', method = 'POST') => fetch(at + path, { method, headers: { cookie }, ...(method === 'POST' ? { body: png } : {}) })
  assert.equal((await send_('/api/desk/group?to=contact')).status, 401); assert.equal((await site()).wx, false); assert.equal((await fetch(at + '/contact')).status, 404)
  const cookie = (await fetch(at + '/api/desk/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) })).headers.getSetCookie().map(x => x.split(';')[0]).join('; '), had = (await site()).group
  assert.equal((await send_('/api/desk/group?to=contact', cookie)).status, 200); const now = await site(); assert.deepEqual([now.wx, now.group], [true, had]); assert.equal((await fetch(at + '/contact')).headers.get('content-type'), 'image/png')
  assert.equal((await send_('/api/desk/group?to=contact', cookie, 'DELETE')).status, 200); assert.equal((await site()).wx, false)
})
test('收件台：没登录什么都拿不到；表格能导出，公式不会执行', async () => {
  for (const p of ['/api/desk/list', '/api/desk/export.csv', '/api/desk/file?id=1', '/api/desk/versions?no=1']) assert.equal((await call('GET', p)).status, 401, p)
  assert.equal((await call('POST', '/api/desk/login', { key: 'nope' })).status, 403)
  const cookie = (await call('POST', '/api/desk/login', { key })).head.get('set-cookie')!
  assert.match(cookie, /HttpOnly; SameSite=Strict/); assert.match(cookie, /Path=\/challenge\//)
  const h = { cookie: cookie.split(';')[0] }
  await send({ title: '=HYPERLINK("http://evil")' })
  const { v } = await call('GET', '/api/desk/list', undefined, h)
  assert.ok(v.list.length >= 5); assert.ok(v.list.every((x: any) => !x.key && !x.idem), '列表里不带私人链接')
  const csv = (await call('GET', '/api/desk/export.csv', undefined, h)).v as string
  assert.match(csv, /题号/); assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`))
  await call('POST', '/api/desk/mark', { no: v.list[0].no, mark: '入围', note: '再问问数据' }, h)
  assert.equal((await call('GET', '/api/desk/list', undefined, h)).v.list[0].mark, '入围')
  assert.equal((await call('GET', '/api/desk/list', undefined, { cookie: h.cookie.slice(0, -2) + 'xx' })).status, 401)
})
test('撤回以后，内容、联系方式和附件都从库里消失', async () => {
  const { v } = await send({ contact: '要撤回的人', problem: '一段只出现一次的文字' }), h = { 'x-key': v.key }
  const { v: f } = await call('POST', '/api/file', { name: 'a.txt', size: 3 }, h); await call('PUT', `/api/file?id=${f.id}&at=0`, new Uint8Array([1, 2, 3]), h)
  await call('DELETE', '/api/entry', {}, h)
  assert.equal((await call('GET', '/api/entry', undefined, h)).status, 404); assert.equal(existsSync(join(dir, 'files', String(f.id))), false)
  const db = new DatabaseSync(join(dir, 'challenge.db'), { readOnly: true }), dump = JSON.stringify(['entries', 'versions', 'mail', 'files', 'events'].map(t => db.prepare(`SELECT * FROM ${t} WHERE ${t === 'events' ? '1' : 'no'} = ${t === 'events' ? 1 : v.no}`).all()))
  db.close(); assert.ok(!dump.includes('要撤回的人') && !dump.includes('一段只出现一次的文字'), dump.slice(0, 400))
})
test('邮局坏了照样收题，好了补发；找回链接不透露谁交过', async () => {
  mailDown = true
  const { v } = await send({ title: '邮局坏了的时候交的题' }); assert.ok(v.no)
  mailDown = false
  assert.equal((await call('POST', '/api/find', { email: 'nobody@tsinghua.edu.cn' })).status, 200)
  const was = letters.length
  assert.equal((await call('POST', '/api/find', { email: form.email })).status, 200)
  await until(() => letters.slice(was).some(x => decode(x).includes('你用这个邮箱交过')))
  assert.equal((await call('POST', '/api/find', { email: 'a@qq.com' })).status, 422)
})
test('埋点只收认识的名字；页面、素材、二维码、健康检查', async () => {
  assert.equal((await call('POST', '/api/e', { sid: 'abcd1234', u: '007', src: 'p', list: [['view'], ['scene', 2], ['DROP TABLE'], ['error', 0, 'x'.repeat(999)]] })).status, 204)
  const home = await call('GET', '/007'); assert.match(home.v, /土木工程系的老师和同学/); assert.match(home.head.get('content-security-policy')!, /script-src 'self'/)
  assert.equal((await call('GET', '/999')).status, 200); assert.equal((await call('GET', '/../../etc/passwd')).status, 404)
  const rel = /"rel":"([0-9a-f]{8})"/.exec(home.v)![1]
  assert.match((await call('GET', `/${rel}/form.js`)).head.get('cache-control')!, /immutable/); assert.equal((await call('GET', `/00000000/form.js`)).head.get('cache-control'), 'no-cache')
  assert.equal((await call('GET', `/${rel}/../server.ts`)).status, 404); assert.equal((await call('GET', `/${rel}/a/form-v5-2.docx`)).status, 200)
  assert.match((await call('GET', '/qr/007.svg?s=p')).v, /<svg/)
  assert.deepEqual((await call('GET', '/healthz')).v, { ok: true }); assert.ok('entries' in (await call('GET', '/healthz', undefined, { 'x-watch': 'watch' })).v)
})
test('一键停收：页面还在，写不进来；重启后数据都在，日志里没有姓名、邮箱和链接', async () => {
  writeFileSync(join(dir, 'pause.txt'), '正在换机器，十点恢复。')
  const r = await send(); assert.equal(r.status, 503); assert.equal(r.v.say, '正在换机器，十点恢复。')
  rmSync(join(dir, 'pause.txt'))
  const { v } = await send(); await stop(); const newest = () => { const f = readdirSync(join(dir, 'backup')).filter(f => f.endsWith('.db')).sort().at(-1)!, d = new DatabaseSync(join(dir, 'backup', f), { readOnly: true }), no = (d.prepare('SELECT MAX(no) AS no FROM entries').get() as { no: number }).no; d.close(); return no }; assert.equal(newest(), v.no, '停下来时留一份备份'); await start(); const w = (await send()).v; await stop(); assert.equal(newest(), w.no, '同一分钟里又交了一道，备份里要有后来的这道'); assert.equal(readFileSync(join(dir, 'backup/secret'), 'utf8'), readFileSync(join(dir, 'secret'), 'utf8'), '链接的口令也在备份里'); assert.deepEqual(readdirSync(join(dir, 'backup/files')).sort(), readdirSync(join(dir, 'files')).sort(), '附件也在备份里，撤回的不留')
  assert.ok(!/张三|zhangs24|隔着一条江/.test(out) && !out.includes(v.key), out.slice(-800))
  await start(); assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': v.key })).v.no, v.no)
  await stop(); await start({ CLOSE_AT: '2026-01-01T00:00:00+08:00' })
  assert.equal((await send()).status, 410); assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': v.key })).status, 200, '截止以后还能看自己的题')
})
test('点赞：一台设备一个，能收回；没看过的题面不露出来；画廊按赞数排；够数了收件台能记下发了什么；撤回就清掉', async () => {
  await stop(); await start(); const id = (i: number) => String(i).padStart(32, '0'), press = (c: string, i: number, on = true, ip = '10.0.0.' + i) => call('POST', '/api/like', { c, id: id(i), on }, { 'x-forwarded-for': ip })
  const a = (await send({ title: '赞多的那道', ...WHOLE })).v, b = (await send({ title: '赞少的那道', ...WHOLE })).v; assert.deepEqual([a.share.likes, a.share.brought], [0, 0]); assert.match(a.share.code, new RegExp(`^${a.no}-[\\w-]{6}$`))
  for (let i = 1; i <= 12; i++) await press(a.share.code, i); assert.equal((await press(a.share.code, 1)).v.likes, 12, '同一台设备再点不重复算'); assert.equal((await press(a.share.code, 2, false)).v.likes, 11, '再点一下收回')
  for (let i = 100; i < 105; i++) await press(b.share.code, i, true, '10.9.9.9'); assert.equal((await press(b.share.code, 200)).v.likes, 6)
  const c = (await send({ title: '有人想刷赞的那道', ...WHOLE })).v; for (let i = 100; i < 120; i++) await press(c.share.code, i, true, '10.9.9.9'); assert.match((await press(c.share.code, 131, true, '10.9.9.9')).v.say, /换个网络/, '同一个网络同一种手机，一天最多二十个，满了照实说'); assert.equal((await press(c.share.code, 100, true, '10.9.9.9')).v.likes, 20)
  assert.equal((await press(a.share.code.slice(0, -1) + (a.share.code.endsWith('A') ? 'B' : 'A'), 3)).status, 404)
  const site = async (code: string) => { const h = (await call('GET', '/q/' + code)).v as string; return { card: JSON.parse(/id="site">([^<]*)</.exec(h)![1]).card, h } }, shut = await site(a.share.code)
  assert.equal(shut.card.no, a.no); assert.equal(shut.card.likes, 11); assert.ok(!shut.h.includes('赞多的那道') && !shut.h.includes('张三'), '组委会没看过的，题面和名字都不出现在学校域名上')
  const cookie = { cookie: (await call('POST', '/api/desk/login', { key })).head.get('set-cookie')!.split(';')[0] }, jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(300, 7)])
  const crowd = (await call('GET', '/api/desk/list', undefined, cookie)).v.list.find((x: { no: number }) => x.no === c.no).share; assert.deepEqual([crowd.likes, crowd.known, crowd.nets, crowd.most], [20, 0, 1, 20], '收件台看得出都是一处网络点的')
  for (const x of [a, b]) { await call('POST', '/api/wall', jpg, { 'x-key': x.key }); assert.equal((await call('POST', '/api/desk/hang', { no: x.no, on: true }, cookie)).status, 200) }
  assert.deepEqual((await call('GET', '/api/wall')).v.list.filter((x: { no: number }) => [a.no, b.no].includes(x.no)).map((x: { no: number; likes: number }) => [x.no, x.likes]), [[a.no, 11], [b.no, 6]], '赞多的在前，虽然后挂的是另一道')
  const open = await site(a.share.code); assert.equal(open.card.title, '赞多的那道'); assert.ok(!open.h.includes('张三')); assert.match((await call('GET', `/qr/q/${a.share.code}.svg?s=c`)).v, /<svg/)
  await send({ title: '看了题卡也来写一道', ...WHOLE }, { via: a.share.code }); assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': a.key })).v.share.brought, 1)
  const gift = (no: number, at: number) => call('POST', '/api/desk/gift', { no, at }, cookie); assert.equal((await gift(a.no, 10)).status, 200); assert.equal((await gift(a.no, 20)).status, 422); assert.equal((await gift(a.no, 7)).status, 404); assert.equal((await call('POST', '/api/desk/gift', { no: a.no, at: 10 })).status, 401); assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': a.key })).v.share.given, 10)
  assert.equal((await call('POST', '/api/desk/gift', { no: b.no, moments: true }, cookie)).v.moments, true, '朋友圈那份另算，不看网站的赞'); const mb = (await call('GET', '/api/entry', undefined, { 'x-key': b.key })).v.share; assert.deepEqual([mb.moments, mb.given], [true, 0])
  await call('DELETE', '/api/entry', {}, { 'x-key': a.key }); await call('DELETE', '/api/entry', {}, { 'x-key': b.key }); assert.equal((await press(a.share.code, 3)).status, 404); assert.equal((await site(a.share.code)).card, undefined)
  const db = new DatabaseSync(join(dir, 'challenge.db'), { readOnly: true }), kept = db.prepare('SELECT * FROM likes WHERE no = ?').all(a.no), all_ = JSON.stringify(db.prepare('SELECT * FROM likes').all()); db.close(); assert.equal(kept.length, 0); assert.ok(!/10\.9\.9|0000000000/.test(all_), '库里没有访客地址和设备号')
})
test('画廊：本人点过、组委会看过才出现，只有题目、图和院系；改题、撤下、撤回都会下来', async () => {
  await stop(); await start()                                                   // 上一项停在“已经截止”
  const { v } = await send({ title: '挂出去的那道题，别人看得到什么？', ...WHOLE }), jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(500, 7)]), key_ = { 'x-key': v.key }
  const up = async () => (await call('GET', '/api/wall')).v.list as { no: number; title: string; from: string; src: string }[], login = await call('POST', '/api/desk/login', { key }), cookie = { cookie: login.head.get('set-cookie')!.split(';')[0] }
  const hang = (on: boolean) => call('POST', '/api/desk/hang', { no: v.no, on }, cookie)
  assert.equal((await hang(true)).status, 422, '本人没点过，组委会也挂不了')
  assert.equal((await call('POST', '/api/wall', Buffer.from('<svg onload=alert(1)>'), key_)).status, 422, '只收 JPEG')
  assert.equal((await call('POST', '/api/wall', jpg, { 'x-key': v.key + 'x' })).status, 404); assert.equal((await call('POST', '/api/wall', jpg, { 'x-key': (await send()).v.key })).status, 422, '没写完整的不能挂')
  const asked = (await call('POST', '/api/wall', jpg, key_)).v; assert.equal(asked.wall, 'asked'); assert.deepEqual(await up(), [], '没看过的不出现')
  assert.equal((await fetch(at + '/api/wall/mine', { headers: key_ })).status, 200); const row = (await call('GET', '/api/desk/list', undefined, cookie)).v.list.find((x: { no: number }) => x.no === v.no)
  assert.equal((await fetch(at + '/' + row.hang)).status, 404, '没挂出来的图，别人打不开'); assert.equal((await fetch(at + '/' + row.hang, { headers: cookie })).status, 200)
  assert.equal((await call('POST', '/api/desk/hang', { no: v.no, on: true })).status, 401); assert.equal((await hang(true)).status, 200)
  const [x] = await up(); assert.deepEqual(Object.keys(x).sort(), ['at', 'code', 'from', 'likes', 'no', 'src', 'title']); assert.equal(x.from, form.department); assert.equal((await fetch(at + '/' + x.src)).status, 200)
  const now = (await call('GET', '/api/entry', undefined, key_)).v; assert.equal((await call('PUT', '/api/entry', { version: now.version, form: { ...now.form, title: '改过的题目' } }, key_)).status, 200); assert.deepEqual(await up(), [], '题目改了要重新看')
  await hang(true); assert.equal((await up()).length, 1); await call('DELETE', '/api/wall', {}, key_); assert.deepEqual(await up(), []); assert.equal((await hang(true)).status, 422)
  await call('POST', '/api/wall', jpg, key_); await hang(true); await call('DELETE', '/api/entry', {}, key_); assert.deepEqual(await up(), [], '撤回的题不留在画廊里'); assert.equal((await fetch(at + '/' + x.src)).status, 404)
})
test('拟题示例也能赞，另记一张表；换着浏览器、换着同一段 IPv6 地址来刷，一处网络一天最多三十个', async () => {
  const id = (i: number) => String(i).padStart(32, '0'), press = (c: string, i: number, more: { on?: boolean; ip?: string; ua?: string } = {}) => call('POST', '/api/like', { c, id: id(i), on: more.on ?? true }, { 'x-forwarded-for': more.ip ?? '10.1.0.' + i, 'user-agent': more.ua ?? 'a' })
  assert.equal((await press('007', 1)).v.likes, 1); assert.equal((await press('007', 1)).v.likes, 1); assert.equal((await press('007', 2)).v.likes, 2); assert.equal((await press('007', 1, { on: false })).v.likes, 1)
  for (const c of ['126', '999', '7', '0070', "007' OR 1=1"]) assert.equal((await press(c, 1)).status, 404, c)
  const wall = (await call('GET', '/api/wall')).v; assert.equal(wall.units['007'], 1); assert.deepEqual((await call('GET', '/api/wall?likes')).v.units, wall.units)
  // 同一段 IPv6，地址和浏览器每次都换，到三十个为止；写法不同的同一个地址也认得出
  let n = 0; for (let i = 0; i < 40; i++) n = (await press('012', 100 + i, { ip: `2402:f000:1:2::${(i + 1).toString(16)}`, ua: 'b' + i })).v.likes ?? n
  assert.equal(n, 30); assert.match((await press('012', 300, { ip: '2402:f000:1:2:9:8:7:6', ua: 'z' })).v.say, /换个网络/); assert.equal((await press('012', 301, { ip: '2402:f000:1:3::1' })).v.likes, 31, '隔壁一段不受影响')
})
test('问题广场：同意公开展示、放出去了的才有正文，只有写明的几栏；没放出去的打不开；撤回就没了', async () => {
  await stop(); await start({ SHOW: '1' }); const cookie = await deskCookie(), title = '放到广场上的那道题，别人看得到什么？'
  const { v } = await send({ title, ...WHOLE, problem: '研究背景写在这里。'.repeat(30), power: '两台服务器', lab: '某某实验室', phone: '13800001111' }, { open: true }), one = () => call('GET', '/api/questions?no=' + v.no), page = (k: string | number) => call('GET', '/questions/' + k)
  assert.equal((await one()).status, 404, '没核实是谁交的，先不放'); assert.equal((await page(v.no)).status, 404); assert.ok(!(await call('GET', '/api/questions')).v.list.some((x: { no: number }) => x.no === v.no))
  assert.equal((await call('POST', '/api/desk/open', { no: v.no, on: true }, cookie)).status, 200)
  const x = (await one()).v; assert.equal(x.title, title); assert.equal(x.goal, WHOLE.goal); assert.equal(x.from, form.department); assert.ok(x.told); assert.equal(x.src, '', '没挂过题卡的，图用月亮')
  for (const k of ['contact', 'email', 'phone', 'lab', 'power', 'agent', 'advisor', 'open', 'naming', 'archive', 'sso', 'mark', 'note']) assert.ok(!(k in x), k); assert.ok(!/张三|zhangs24|13800001111|某某实验室|两台服务器/.test(JSON.stringify(x)))
  const row = (await call('GET', '/api/questions')).v.list.find((y: { no: number }) => y.no === v.no); assert.equal(row.say.length, 160, '清单里只给开头'); assert.ok(!('problem' in row) && !('goal' in row))
  const h = await page(v.no); assert.equal(h.status, 200); assert.match(h.v, /<title>放到广场上的那道题，别人看得到什么？ · 土木工程系 · 问题广场<\/title>/); assert.ok(!/张三|zhangs24/.test(h.v))
  assert.match((await page('e007')).v, /<title>[^<]+ · 土木工程系 · 拟题示例<\/title>/); assert.equal((await call('GET', '/questions')).status, 200); for (const k of ['e999', 'e7', '0', '99999999', '007', 'x']) assert.equal((await page(k)).status, 404, k)
  // 点了“挂出去”、没同意公开展示的：只有题目、卡面和院系
  const w = (await send({ title: '只挂题卡的那道', ...WHOLE })).v; await call('POST', '/api/wall', JPG, { 'x-key': w.key }); await call('POST', '/api/desk/hang', { no: w.no, on: true }, cookie)
  const only = (await call('GET', '/api/questions?no=' + w.no)).v; assert.deepEqual(Object.keys(only).sort(), ['at', 'code', 'from', 'likes', 'no', 'src', 'title'])
  await call('DELETE', '/api/entry', {}, { 'x-key': v.key }); assert.equal((await one()).status, 404); assert.equal((await page(v.no)).status, 404); await call('DELETE', '/api/entry', {}, { 'x-key': w.key })
})
// ---- 收件台做的事 ----
const deskCookie = async () => ({ cookie: (await call('POST', '/api/desk/login', { key })).head.get('set-cookie')!.split(';')[0] }), JPG = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(300, 7)])
test('不挂要写原因：离开排队，出题人看得到；再点“挂出去”重新排；拿下来也一样；撤回后原因不留', async () => {
  await stop(); await start(); const h = await deskCookie(), { v } = await send({ title: '不挂的那道', ...WHOLE }), k = { 'x-key': v.key }
  const row = async () => (await call('GET', '/api/desk/list', undefined, h)).v.list.find((x: { no: number }) => x.no === v.no), mine = async () => { const x = (await call('GET', '/api/entry', undefined, k)).v; return [x.wall, x.why] }, hang = (b: object) => call('POST', '/api/desk/hang', { no: v.no, ...b }, h)
  await call('POST', '/api/wall', JPG, k); const asked = await row()
  assert.equal((await fetch(new URL(asked.hang, at + '/desk'), { headers: h })).status, 200, '卡面的地址，要从收件台那一页的位置取得到'); assert.ok(!readFileSync(join(import.meta.dirname, 'page/desk.js'), 'utf8').includes("'../'"), '页面里不再往上一级拼')
  assert.equal((await hang({ on: false })).status, 422); assert.equal((await hang({ on: false, why: ' 。' })).status, 422, '没写原因的不算'); assert.deepEqual(await mine(), ['asked', ''])
  assert.equal((await hang({ on: false, why: '图和题目对不上。' })).status, 200); const no = await row(); assert.ok(no.shut && !no.hung); assert.equal(no.why, '图和题目对不上'); assert.deepEqual(await mine(), ['', '图和题目对不上'])
  await call('POST', '/api/wall', JPG, k); assert.deepEqual(await mine(), ['asked', '']); assert.ok(!(await row()).shut); await hang({ on: true }); assert.deepEqual(await mine(), ['up', ''])
  await hang({ on: false, why: '先拿下来核对一下' }); assert.deepEqual(await mine(), ['', '先拿下来核对一下']); assert.ok(!(await call('GET', '/api/wall')).v.list.some((x: { no: number }) => x.no === v.no))
  await call('DELETE', '/api/entry', {}, k); const db = new DatabaseSync(join(dir, 'challenge.db'), { readOnly: true }), left = db.prepare('SELECT shut, why FROM entries WHERE no = ?').get(v.no) as object; db.close(); assert.deepEqual({ ...left }, { shut: null, why: null })
})
test('公开了的题直接在画廊和榜上，先画月亮；组委会不挂、拿下来就不在了，出题人自己放不回去，问题广场里还有', async () => {
  await stop(); await start({ SHOW: '1' }); const h = await deskCookie(), { v } = await send({ title: '公开了的那道，画廊里有没有？', ...WHOLE }, { open: true }), k = { 'x-key': v.key }
  const wall = async () => (await call('GET', '/api/wall')).v.list.find((x: { no: number }) => x.no === v.no)?.src, light = async () => v.no in (await call('GET', '/api/wall?likes')).v.list, square = async () => (await call('GET', '/api/questions?no=' + v.no)).status, mine = async () => { const x = (await call('GET', '/api/entry', undefined, k)).v; return [x.hall, x.wall, x.why] }
  const desk = (path: string, b: object) => call('POST', '/api/desk/' + path, { no: v.no, ...b }, h), pic = () => call('POST', '/api/wall', JPG, k); await call('POST', '/api/like', { c: v.share.code, id: 'a'.repeat(32) })
  assert.deepEqual([await wall(), await mine()], [undefined, [false, '', '']], '还没公开'); await desk('open', { on: true }); assert.deepEqual([await wall(), await light(), await square(), await mine()], ['', true, 200, [true, '', '']])
  await pic(); assert.deepEqual([await wall(), await mine()], ['', [true, 'asked', '']], '图没看过，先画月亮'); await desk('hang', { on: true }); assert.match(await wall(), /^wall\//); assert.deepEqual(await mine(), [true, 'up', ''])
  await desk('hang', { on: false, why: '图和题目对不上' }); assert.deepEqual([await wall(), await light(), await square(), await mine()], [undefined, false, 200, [false, '', '图和题目对不上']])
  await pic(); assert.deepEqual([await wall(), await mine()], [undefined, [false, 'asked', '']], '又申请了，等人看过才回来'); await call('DELETE', '/api/wall', undefined, k); assert.deepEqual([await wall(), await mine()], [undefined, [false, '', '']], '撤下来也绕不过去')
  await pic(); await desk('hang', { on: true }); assert.match(await wall(), /^wall\//); await call('DELETE', '/api/wall', undefined, k); assert.deepEqual([await wall(), await mine()], ['', [true, '', '']], '看过了，本人只撤图，题还在'); await desk('open', { on: false, why: '先核对' }); assert.deepEqual([await wall(), await square()], [undefined, 404])
  await call('DELETE', '/api/entry', {}, k)
})
test('标记记下谁、什么时候标的；只改备注不动它；标过以后又改了哪几栏说得出来，再标一次就算看过', async () => {
  const h = await deskCookie(), { v } = await send({ title: '标过又改的那道', ...WHOLE }), k = { 'x-key': v.key }, mark = (b: object) => call('POST', '/api/desk/mark', { no: v.no, ...b }, h), was = Date.now()
  const a = (await mark({ mark: '入围' })).v; assert.equal(a.mark_by, '测试'); assert.ok(a.mark_at >= was); assert.deepEqual(a.changed, []); await new Promise(r => setTimeout(r, 5))
  const b = (await mark({ note: '问问数据' })).v; assert.deepEqual([b.mark, b.mark_at, b.note], ['入围', a.mark_at, '问问数据'])
  await call('PUT', '/api/entry', { version: 1, form: { ...form, title: '标过又改的那道', ...WHOLE, goal: '误差不到半成。', phone: '13800000000' } }, k); const { v: f } = await call('POST', '/api/file', { name: 'a.txt', size: 3 }, k); await call('PUT', `/api/file?id=${f.id}&at=0`, new Uint8Array([1, 2, 3]), k)
  const row = async () => (await call('GET', '/api/desk/list', undefined, h)).v.list.find((x: { no: number }) => x.no === v.no); assert.deepEqual((await row()).changed, ['预期结果', '联系电话', '附件'])
  assert.deepEqual((await mark({ mark: '入围' })).v.changed, [])
  // 清单是几分钟前取的，出题人在这中间又改了：照旧的标，要说出来；照旧的挂，不让挂
  const old = (await call('GET', '/api/desk/list', undefined, h)).v.now; await call('POST', '/api/wall', JPG, k); await new Promise(r => setTimeout(r, 5)); await call('PUT', '/api/entry', { version: 2, form: { ...form, title: '换成了没人看过的题目', ...WHOLE } }, k)
  assert.deepEqual((await mark({ mark: '看过', seen: old })).v.changed, ['题目名称', '预期结果', '联系电话']); assert.equal((await call('POST', '/api/desk/hang', { no: v.no, on: true, seen: old }, h)).status, 409)
  const now = (await call('GET', '/api/desk/list', undefined, h)).v.now; assert.deepEqual((await mark({ mark: '看过', seen: now })).v.changed, []); assert.equal((await call('POST', '/api/desk/hang', { no: v.no, on: true, seen: now }, h)).status, 200)
  const off = (await mark({ mark: '' })).v; assert.deepEqual([off.mark, off.mark_by, off.mark_at, off.note], ['', null, null, '问问数据'])
  assert.equal((await call('POST', '/api/desk/mark', { no: 99999, mark: '入围' }, h)).status, 404)
})
test('提醒的话：写了一半的才有，带着缺什么和他自己的链接，取一次记一次；平时的清单里没有链接', async () => {
  const h = await deskCookie(), { v } = await send({ title: '写了一半的那道', role: '教师', problem: '风一大，桥面就抖。', domain: '结构监测' }), ask = (no: number, c: Record<string, string> = h) => call('POST', '/api/desk/nudge', { no }, c)
  assert.equal((await ask(v.no, {})).status, 401); const { said, nudged } = (await ask(v.no)).v; assert.ok(nudged)
  assert.match(said, /张三老师，您好[\s\S]*写了一半的那道/); assert.ok(v.lacking.length === 3 && said.includes(`「${v.lacking.join('」「')}」`)); assert.ok(said.includes('#k=' + v.key) && !said.includes('&m='), '不带确认邮箱的那一截：点开的人未必收得到那封信')
  const db = new DatabaseSync(join(dir, 'challenge.db'), { readOnly: true }); assert.equal((db.prepare(`SELECT note FROM events WHERE name = 'desk_nudge' AND n = ?`).get(v.no) as { note: string }).note, `测试 ${v.no}`); db.close()
  const { list } = (await call('GET', '/api/desk/list', undefined, h)).v; assert.equal(list.find((x: { no: number }) => x.no === v.no).nudged, nudged); assert.ok(!JSON.stringify(list).includes(v.key))
  assert.equal((await ask((await send({ title: '写完整的', ...WHOLE })).v.no)).status, 422)
})
test('评委表：写完整的才在，只有题目、研究内容和附件名；没选公开的，名字哪里都不出现', async () => {
  const h = await deskCookie(), who = { advisor: '指导教师某某', phone: '13900001111', lab: '某某实验室', agent: '某某代交' }, open = (await send({ title: '公开姓名的那道', ...WHOLE, ...who, contact: '李公开', open: '公开姓名' })).v, shut = (await send({ title: '不公开姓名的那道', ...WHOLE, ...who, contact: '王不公开' })).v, half = (await send({ title: '还没写完的那道', contact: '赵一半' })).v
  for (const x of [open, shut]) { const { v: f } = await call('POST', '/api/file', { name: `${x.form.contact}-数据.txt`, size: 3 }, { 'x-key': x.key }); await call('PUT', `/api/file?id=${f.id}&at=0`, new Uint8Array([1, 2, 3]), { 'x-key': x.key }); await call('POST', '/api/desk/mark', { no: x.no, mark: '入围', note: '备注不给评委看' }, h) }
  assert.equal((await call('GET', '/api/desk/judges.csv')).status, 401); const r = await call('GET', `/api/desk/judges.csv?no=${[open.no, shut.no, half.no]}`, undefined, h), text = r.v as string, lines = text.trim().split('\r\n')
  const cols = lines[0].replace('\ufeff', '').slice(1, -1).split('","'); assert.deepEqual([cols.slice(0, 3), cols.slice(-2)], [['题号', '题目名称', '具体问题'], ['附件', '出题人']]); assert.ok(cols.includes('验证方法') && !cols.some(x => /姓名|院系|所属|电话|邮箱|教师|代交|备注|标记|留档/.test(x)), String(cols)); assert.equal(lines.length, 3)
  assert.ok(text.includes('李公开-数据.txt') && lines[1].endsWith('"李公开"')); assert.ok(text.includes('×-数据.txt') && lines[2].endsWith('""')); assert.ok(!/王不公开|赵一半|还没写完|备注不给|入围|tsinghua|1390000|某某|土木/.test(text), text); assert.match(decodeURIComponent(r.head.get('content-disposition')!), /征题-评委表-/)
  const every = (await call('GET', '/api/desk/judges.csv', undefined, h)).v as string; assert.ok(every.includes('不公开姓名的那道') && !every.includes('还没写完的那道')); assert.match((await call('GET', '/api/desk/export.csv', undefined, h)).v, /"测试","\d{4}-\d\d-\d\d \d\d:\d\d","备注不给评委看"/)
})
test('旧库少了后来补的列，照样打得开，原来的标记和备注都在', async () => {
  const h = await deskCookie(), { v } = await send({ title: '旧库里的那道', ...WHOLE }); await call('POST', '/api/desk/mark', { no: v.no, mark: '看过', note: '旧备注' }, h); await stop()
  const db = new DatabaseSync(join(dir, 'challenge.db')); for (const c of ['mark_by', 'mark_at', 'mark_seen', 'shut', 'why']) db.exec(`ALTER TABLE entries DROP COLUMN ${c}`); db.close(); await start()
  const x = (await call('GET', '/api/desk/list', undefined, h)).v.list.find((x: { no: number }) => x.no === v.no); assert.deepEqual([x.mark, x.note, x.mark_by, x.changed], ['看过', '旧备注', null, []]); assert.equal((await call('GET', '/api/entry', undefined, { 'x-key': v.key })).v.why, '')
})
test('群二维码跟着云盘换：新的才换，不是图片的不要，云盘打不开就用原来那张', async () => {
  const png = (n: number) => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, n)]); let now = { at: '2026-12-24T15:26:21+08:00', b: png(1), name: '/扫码进群.jpg' }, down = false
  const cloud = web((q, r) => { if (down) return void r.writeHead(500).end(); if (q.url!.startsWith('/api/v2.1/share-links/' + 'a1'.repeat(10) + '/dirents/')) return void r.end(JSON.stringify({ dirent_list: [{ file_path: '/说明.txt', size: 3, last_modified: '2027-01-09T00:00:00+08:00' }, { file_path: '/旧的.png', size: 72, last_modified: '2026-12-01T00:00:00+08:00' }, { file_path: now.name, size: now.b.length, last_modified: now.at }] })); r.end(new URL(q.url!, 'http://x').searchParams.get('p') === now.name ? now.b : 'no') })
  await new Promise<void>(r => cloud.listen(port + 7, '127.0.0.1', () => r())); const from = { GROUP_FROM: `http://127.0.0.1:${port + 7}/d/${'a1'.repeat(10)}/` }, shown = async () => { const r = await fetch(at + '/group'); return r.ok ? Buffer.from(await r.arrayBuffer()) : null }, again = async () => { await stop(); await start(from) }
  await again(); await until(async () => (await shown())?.equals(now.b)); assert.match(await (await fetch(at + '/')).text(), /"group":true/)
  const old = now.b; now = { ...now, b: png(2) }; await again(); await new Promise(r => setTimeout(r, 300)); assert.ok((await shown())!.equals(old), '云盘没有更新的，不动')
  now = { ...now, at: new Date(Date.now() + 6e4).toISOString() }; await again(); await until(async () => (await shown())!.equals(now.b))
  const kept = now.b; now = { ...now, at: new Date(Date.now() + 12e4).toISOString(), b: Buffer.from('<html>出错了</html>') }; await again(); await new Promise(r => setTimeout(r, 300)); assert.ok((await shown())!.equals(kept), '不是图片的不要')
  down = true; await again(); assert.ok((await shown())!.equals(kept)); cloud.close(); rmSync(join(dir, 'group.img')); await stop(); await start()
})
test('页面和收件台一直是亮色，不跟着系统变深', () => {
  const at = join(import.meta.dirname, 'page'); for (const f of readdirSync(at).filter(f => /\.(css|js|html)$/.test(f))) assert.doesNotMatch(readFileSync(join(at, f), 'utf8'), /prefers-color-scheme/, f)
  for (const f of ['index.html', 'desk.html']) assert.match(readFileSync(join(at, f), 'utf8'), /name="color-scheme" content="only light"/, f)
})
test('写在各栏里的图：本人放、写图说、拿掉；文字公开了，图要组委会看过才跟着出来；撤回一起删', async () => {
  const jpg = Buffer.concat([Buffer.from('ffd8ffe000104a4649460001', 'hex'), Buffer.alloc(3000, 7)]), cookie = (await fetch(at + '/api/desk/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) })).headers.getSetCookie().map(x => x.split(';')[0]).join('; ')
  const { v } = await send({ email: 'pics24@mails.tsinghua.edu.cn' }), h = { 'x-key': v.key }, add = async (field = 'problem', body: BodyInit = jpg, head: Record<string, string> = h, size = 'w=1600&h=900') => { const r = await fetch(`${at}/api/pic?field=${field}&${size}`, { method: 'POST', headers: head, body }); return { status: r.status, v: await r.json() as any } }
  assert.equal((await add('contact')).status, 422, '联系方式那几栏放不了'); assert.equal((await add('problem', 'x'.repeat(900))).status, 422, '不是图'); assert.equal((await add('problem', jpg, h, 'w=0&h=9')).status, 422); assert.equal((await add('problem', jpg, { 'x-key': '1.bad' })).status, 404)
  const { v: one } = await add(); assert.equal(one.pics.length, 1); await add('method'); const pics = async () => (await call('GET', '/api/entry', undefined, h)).v.pics, [a, b] = await pics(); assert.deepEqual([a.field, a.w, a.h, a.ok, b.field], ['problem', 1600, 900, false, 'method'])
  const got = await fetch(`${at}/${a.src}`); assert.deepEqual([got.status, got.headers.get('content-type'), got.headers.get('cache-control')], [200, 'image/jpeg', 'private, max-age=86400']); assert.equal((await fetch(`${at}/pic/${a.id}.${'x'.repeat(16)}`)).status, 404)
  const put = (id: number, words: string, head = h) => call('PUT', '/api/pic?id=' + id, { say: words }, head); assert.equal((await put(a.id, '从南岸拍的')).v.pics[0].say, '从南岸拍的'); assert.equal((await put(a.id, '换', { 'x-key': '1.bad' })).status, 404, '别人动不了')
  const desk = (body: object) => fetch(at + '/api/desk/pics', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ no: v.no, ...body }) }); assert.equal((await call('POST', '/api/desk/pics', { no: v.no, ids: [a.id], ok: true })).status, 401)
  assert.equal((await desk({ ids: [a.id], ok: true })).status, 200); assert.deepEqual((await pics()).map((p: any) => p.ok), [true, false], '只放看过的那张'); await put(a.id, '加我微信：abcdef123'); assert.equal((await pics())[0].ok, false, '图说改成联系方式，重新等着看')
  for (let i = 0; i < 10; i++) await add('data'); assert.match((await add('data')).v.say, /最多放 12 张/)
  const own = await fetch(at + '/api/art?own=1', { method: 'POST', headers: h, body: jpg }), card = await own.json() as any; assert.equal(own.status, 200); assert.match(card.art.src, /^art\//); assert.equal((await fetch(`${at}/${card.art.src}`)).status, 200)
  assert.equal((await call('DELETE', '/api/pic?id=' + b.id, {}, h)).v.pics.length, 11); assert.equal((await fetch(`${at}/${b.src}`)).status, 404); await call('DELETE', '/api/entry', {}, h); assert.equal((await fetch(`${at}/${a.src}`)).status, 404, '题撤回，图也没了'); assert.ok(!existsSync(join(dir, 'pics', String(a.id))))
})
