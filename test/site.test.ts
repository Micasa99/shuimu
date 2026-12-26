// 整站走一遍：空的数据库灌上平台内容，照示例脚本把每个人的流程走完，再核对谁看得到什么、谁能改什么。
import assert from 'node:assert/strict'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { demoLogin } from '../scripts/collection-demo.ts'
import type { User } from '../src/core.ts'
import type { Walker } from '../scripts/walk.ts'

const ROOT = join(import.meta.dirname, '..'), TMP = mkdtempSync(join(tmpdir(), 'site-'))
process.env.DATA_DIR = join(TMP, 'data'); mkdirSync(process.env.DATA_DIR)
const core = await import('../src/core.ts'), { all, one, run } = await import('../src/db.ts'), { seed } = await import('../scripts/seed.ts'), { demo, people } = await import('../scripts/demo.ts'), { as } = await import('../scripts/walk.ts')

const port = await new Promise<number>(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)) }) }), base = `http://127.0.0.1:${port}`
const running: ChildProcess[] = []; let log = ''
const start = (f: string, args: string[] = [], env = {}) => { const p = spawn(process.execPath, [join(ROOT, f), ...args], { cwd: ROOT, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), ...env } }); for (const s of [p.stdout, p.stderr]) s.on('data', d => { log += d }); running.push(p); return p }
let who!: Record<'office' | 'sast' | 'teacher' | 'lin' | 'zhou' | 'guest' | 'admin', Walker>, out!: Walker, project = '', campus = '', draft = ''
const status = async (w: Walker, path: string) => (await w.get(path)).status
const words = (h: string) => h.replace(/<(script|style|svg)[\s\S]*?<\/\1>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), sees = async (w: Walker, path: string) => words((await w.get(path)).text)
const refused = async (w: Walker, path: string, f: Record<string, string>, st: number, says?: RegExp) => { const r = await w.post(path, f); assert.equal(r.status, st, `${w.login} ${path}：${r.status} ${r.to}`); if (says) assert.match(r.text, says) }

before(async () => {
  await seed(() => {})
  await promisify(execFile)(process.execPath, [join(ROOT, 'scripts/runner-token.ts'), join(TMP, 'runner')], { cwd: ROOT, env: process.env })
  start('src/server.ts', [], { ADMINS: 'demo-admin', ...await demoLogin(base), CHALLENGE_CLOSE_AT: '2099-01-01T00:00:00Z' })
  for (let i = 0; !await fetch(`${base}/healthz`).then(r => r.ok, () => false); i++) { if (i > 100) throw new Error(`站点没有起来：${log}`); await sleep(100) }
  start('runner/runner.ts', ['--server', base, '--token', readFileSync(join(TMP, 'runner'), 'utf8').trim(), '--name', 'judge', '--sandbox', 'none', '--batch', '0'])
  await demo(base, () => {})
  who = await people(base); out = await as(base, null)
  project = (await one<{ name: string }>("SELECT u.name FROM spaces s JOIN users u ON u.id = s.org_id WHERE s.title LIKE '岸边看桥%'"))!.name
  campus = `/open/${(await one<{ name: string }>("SELECT r.name FROM problems p JOIN repos r ON r.id = p.repo_id WHERE p.title LIKE '老桥的图纸%'"))!.name}`
  draft = (await one<{ id: string }>("SELECT id FROM problems WHERE title LIKE '热浪天里%'"))!.id
}, { timeout: 90_000 })
after(() => { for (const p of running) p.kill('SIGKILL') })

test('挑战赛征题、问题广场和平台共用地址，保留独立的投稿权限', async () => {
  const root = base + '/challenge/'
  const get = (path: string, cookie = '') => fetch(root + path, { redirect: 'manual', headers: { cookie } })
  const data = async (path: string, method: string, body?: object, cookie = '', key = '') => {
    const r = await fetch(root + 'api/' + path, { method, headers: { origin: base, cookie, 'x-key': key, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined })
    assert.ok(r.ok, method + ' ' + path + ' ' + r.status + (r.ok ? '' : await r.text()))
    return r.json()
  }
  assert.equal((await out.get('/challenge')).to, '/challenge/tracks')
  const page = await (await get('')).text()
  assert.match(page, /href="\/challenge\/questions"/)
  assert.match(page, /href="\/" aria-label="回到水木研智"/)
  assert.match((await out.get('/')).text, /href="\/challenge\//)
  assert.match((await out.get('/problems')).text, /href="\/challenge\/questions"/)
  assert.match((await who.lin.get('/activities')).text, /href="\/challenge\/questions"/)
  assert.equal((await get('questions')).status, 200)
  assert.match((await get('qr.svg')).headers.get('content-type')!, /image\/svg/)
  assert.match((await get('share.jpg')).headers.get('content-type')!, /image\/jpeg/)
  const src = page.match(/src="(\/challenge\/[0-9a-f]{8}\/main.js)"/)![1]
  assert.match((await fetch(base + src)).headers.get('content-type')!, /javascript/)
  const login = async (person: number) => {
    const r = await get('sso/go')
    const login = new URL(r.headers.get('location')!)
    assert.equal(login.hostname, '127.0.0.1')
    const choice = login.search.split('/').pop()
    const pass = await fetch(login.origin + '/choose/' + choice + '/' + person, { method: 'POST', headers: { origin: login.origin }, redirect: 'manual' })
    const back = pass.headers.get('location')!
    assert.ok(back.startsWith(root + 'sso/back/'))
    const finish = await get(back.slice(root.length), r.headers.getSetCookie()[0].split(';')[0])
    assert.ok(finish.headers.get('location')?.endsWith('#in=ok'))
    return finish.headers.getSetCookie().find(x => x.startsWith('challenge_me='))!.split(';')[0]
  }
  const first = await login(0)
  const form = { title: '桥面会在什么风速下振动？', contact: '林同学', role: '研究生', department: '土木工程系', email: 'demo-lin@mails.tsinghua.edu.cn' }
  const x = await data('entry', 'POST', { idem: 'local-problem-integration', form, agree: true, open: true }, first)
  assert.ok(x.lacking.length)
  assert.equal((await data('questions', 'GET')).list.length, 0)
  const second = await login(0)
  assert.ok((await data('mine', 'GET', undefined, second)).some((e: { no: number }) => e.no === x.no))
  assert.equal((await data('mine', 'GET', undefined, await login(1))).length, 0)
  const attach = await data('file', 'POST', { name: 'data.txt', size: 3 }, first, x.key)
  const put = await fetch(root + 'api/file?id=' + attach.id + '&at=0', { method: 'PUT', headers: { 'x-key': x.key, origin: base }, body: '123' })
  assert.equal(put.status, 200)
  const full = { ...form, problem: '从视频估计桥面位移。', domain: '振动', tried: '比较两个测点。', compute: ['普通电脑'], goal: '误差不超过一毫米。', method: '和传感器对照。', verify: ['实测或实验'], open: '不公开姓名', naming: '不申请', archive: '不同意' }
  const y = await data('entry', 'PUT', { version: x.version, form: full }, second, x.key)
  assert.deepEqual(y.lacking, [])
  const visible = await data('questions?no=' + x.no, 'GET')
  assert.equal(visible.title, full.title)
  assert.doesNotMatch(JSON.stringify(visible), /林同学|demo-lin|data\.txt|@/)
  assert.equal((await get('questions/' + x.no)).status, 200)
  assert.equal((await get('q/' + visible.code)).status, 200)
  for (const [cookie, id] of [[first, 'a'], [second, 'b']]) {
    assert.equal((await data('like', 'POST', { id: id.repeat(32), c: visible.code }, cookie)).likes, 1)
  }
  assert.equal((await data('like', 'POST', { id: 'b'.repeat(32), c: visible.code, on: false }, second)).likes, 0)
  assert.equal((await fetch(root + 'api/like', { method: 'POST', headers: { origin: 'https://elsewhere.invalid' }, body: '{}' })).status, 403)
  await data('entry', 'DELETE', undefined, first, x.key)
  assert.equal((await get('questions/' + x.no)).status, 404)
  assert.equal((await data('questions', 'GET')).list.length, 0)
})

test('整合版：两版征题共用编辑器。目录、题面和题卡沿用原问题的可见范围', async () => {
  for (const entry of ['tracks','atlas']) {
    const r = await out.get('/challenge/'+entry)
    assert.equal(r.status, 200)
    assert.match(r.text, /action="\/problems\/new\?from=challenge"/)
    assert.match(r.text, /href="\/activities\/ai4s-2027\?tab=work"/)
    assert.match(r.text, /method="post" target="_top"/)
    assert.doesNotMatch(r.text, /127\.0\.0\.1:\d+|localhost:\d+/)
  }
  const event = '/activities/ai4s-2027'
  assert.equal((await out.get(event)).to, '/challenge/tracks')
  assert.equal((await out.get(event+'?tab=call')).to, '/challenge/atlas')
  const introduction = (await who.lin.get(event)).text
  assert.match(introduction, /class="contest-film" src="\/challenge\/tracks"/)
  assert.doesNotMatch(introduction, /book-spines|出题示例|十道拟案/)
  assert.match((await who.lin.get(event+'?tab=call')).text, /src="\/challenge\/atlas\?u=007"/)
  assert.match((await who.office.get(event+'?tab=call')).text, /src="\/challenge\/atlas\?u=028"/)
  assert.match((await who.office.get('/cs?tab=call')).text, /\/challenge\/atlas\?u=028#units/)
  const invite = await one<{code:string}>("SELECT l.code FROM call_links l JOIN users u ON u.id=l.org_id WHERE u.name='cs' AND l.name='' AND l.contest='ai4s-2027'")
  assert.ok(invite)
  assert.equal((await out.get('/call/'+invite.code)).to, '/challenge/atlas?u=028')
  assert.match((await who.admin.get(event+'?tab=work')).text, /收到的题/)
  for (const tab of ['problems','teams','results']) assert.equal((await who.lin.get(event+'?tab='+tab)).status, 200)
  const prompt = '怎样测出桥梁的共振频率？'
  const edit = await out.post('/problems/new?from=challenge', { prepare: '1', title: prompt, dept: '007' })
  assert.match(edit.text, new RegExp(`name="title"[^>]*>${prompt}</textarea>`))
  assert.match(edit.text, /value="civil" selected/)
  const issue = await out.get('/open/bridge-video/statement')
  assert.equal(issue.status, 200)
  assert.match(issue.text, /data-poster /)
  assert.match(issue.text, /id="scene"/)
  assert.equal((await out.get(campus+'/statement')).status, 404)
  const internal = await who.lin.get(campus+'/statement')
  assert.equal(internal.status, 200)
  assert.doesNotMatch(internal.text, /data-poster /)
  for (const v of ['a','b','c']) {
    const r = await out.get('/problems?v='+v)
    assert.equal(r.status, 200)
    assert.ok(r.text.includes('/open/bridge-video'))
    assert.ok(!r.text.includes(campus))
    assert.doesNotMatch(r.text, /老桥的图纸|热浪天里/)
    assert.ok((await who.lin.get('/problems?v='+v)).text.includes(campus))
  }
  const results = await out.get('/problems?show=open&q='+encodeURIComponent('隔着一条江'))
  assert.equal((results.text.match(/<article class="q"/g) || []).length,1)
  const invalid = await out.get('/problems/new?idea='+draft)
  assert.doesNotMatch(invalid.text, /热浪天里/)
  assert.equal((await out.get('/chronicle?plate=17')).status, 200)
  assert.match((await out.get('/challenge/entry.svg?u=034')).text, /<svg xmlns=/)
})

test('谁打得开什么', async () => {
  const W = { 没登录: out, 校外: who.guest, 同学: who.zhou, 负责人: who.lin, 老师: who.teacher, 教务: who.office, 管理员: who.admin }
  const table: [string, string, number[]][] = [
    ['公开的问题', '/open/bridge-video', [200, 200, 200, 200, 200, 200, 200]],
    ['校内的问题', campus, [404, 404, 200, 200, 200, 200, 200]],
    ['校内问题的接口', `/api/repos${campus}`, [404, 404, 200, 200, 200, 200, 200]],
    ['课题组送去比赛的草稿（负责人是组员）', `/problems/${draft}`, [404, 404, 404, 200, 200, 404, 200]],
    ['草稿的接口', `/api/problems/${draft}`, [404, 404, 404, 200, 200, 404, 200]],
    ['私有项目', `/${project}`, [404, 200, 404, 200, 200, 404, 404]],
    ['项目的仓库', `/api/repos/${project}/research`, [404, 200, 404, 200, 200, 404, 404]],
    ['项目的讨论', `/spaces/${project}/chat`, [404, 200, 404, 200, 200, 404, 404]],
    ['计算机系', '/cs', [200, 200, 200, 200, 200, 200, 200]],
    ['全校管理', '/admin', [303, 404, 404, 404, 404, 404, 200]],
    ['院系的接手情况', '/admin/units', [303, 404, 404, 404, 404, 404, 200]],
  ]
  for (const [what, path, want] of table) assert.deepEqual(await Promise.all(Object.values(W).map(w => status(w, path))), want, `${what}（${Object.keys(W).join('、')}）`)
})

test('没加入的项目不出现在任何人的列表里，管理员也一样', async () => {
  for (const w of [out, who.zhou, who.office, who.admin]) for (const p of ['/', '/projects', '/progress', '/search?q=%E6%AE%8B%E5%B7%AE', '/api/organizations?per_page=100', '/civil?tab=projects', '/demo-lin'])
    assert.doesNotMatch((await w.get(p)).text, new RegExp(`href="/${project}["/?]|"${project}"|残差存成`), `${w.login ?? '没登录'} ${p}`)
  assert.match((await who.guest.get('/projects')).text, new RegExp(`/${project}"`))
})

test('成员名单只给该看的人', async () => {
  const see = (w: Walker, org: string) => status(w, `/api/orgs/${org}/members`)
  assert.deepEqual([await see(out, 'tsinghua'), await see(who.zhou, 'tsinghua'), await see(who.guest, 'civil'), await see(who.zhou, 'civil'), await see(who.zhou, project), await see(who.guest, project)], [403, 403, 403, 200, 404, 200])
  assert.equal((await out.get('/tsinghua')).to, '/orgs', '学校不另设一页：全校就是整个平台')
  assert.doesNotMatch((await out.get('/orgs')).text, /demo-zhou/)
})

test('草稿：只有一起写的人看得到，同时改不会互相盖掉', async () => {
  const id = (await who.zhou.go('/problems/new', { title: '楼道里的回声能不能测出形状', question: '拍一下手，听回声，能不能推出走廊有多长多宽？' })).match(/problems\/(\w+)/)![1], at = `/api/problems/${id}`
  assert.deepEqual([await status(who.lin, `/problems/${id}`), await status(who.admin, `/problems/${id}`)], [404, 404], '没送去比赛的草稿，管理员也看不到')
  await who.zhou.go(`/problems/${id}/pen`)
  const pen = /[?&]with=([\w-]+)/.exec((await who.zhou.get(`/problems/${id}`)).text)![1]
  assert.equal(await status(who.lin, `/problems/${id}?with=nope`), 404)
  assert.equal(await status(who.lin, `/problems/${id}?with=${pen}`), 303)
  const read = await who.lin.json('GET', at)
  await who.lin.json('PATCH', at, { background: '混响时间能估体积。', updated_at: read.updated_at })
  await assert.rejects(who.zhou.json('PATCH', at, { background: '我也在写。', updated_at: read.updated_at }), /409/)
  assert.equal((await who.zhou.json('GET', at)).background, '混响时间能估体积。')
  await refused(who.zhou, `/problems/${id}/open`, { sees: 'public' }, 422, /还没写/)
  await who.lin.json('PATCH', at, { verify: '用十条量过尺寸的走廊，长宽误差都在一成以内。', updated_at: (await who.lin.json('GET', at)).updated_at })
  const open = await who.zhou.go(`/problems/${id}/open`, { sees: 'public' })
  assert.equal(await status(out, open), 200)
})

test('草稿的附件：一起写的人才拿得到，太大太多的不收，开放时和题面一起写进仓库', async () => {
  const id = (await who.zhou.json('POST', '/api/problems', { title: '雨声能不能量出雨有多大', question: '录一段雨打窗台的声音，能不能估出每小时下了多少毫米？', verify: '和雨量筒比，误差不超过两成。' })).id as string
  const put = (w: Walker, part: string, files: Record<string, string | Buffer>, drop = '') => { const d = new FormData(); if (drop) d.append('drop', drop); for (const [n, x] of Object.entries(files)) d.append(`file-${part}`, new Blob([x as BlobPart]), n); return fetch(`${base}/api/problems/${id}/files`, { method: 'POST', body: d, headers: { cookie: w.cookie, origin: base } }) }
  assert.deepEqual(await (await put(who.zhou, 'checks', { '雨量 记录.csv': '时,毫米\n1,3\n', '../多余.txt': 'x' })).json(), [{ part: 'checks', name: '多余.txt', size: 1 }, { part: 'checks', name: '雨量 记录.csv', size: 15 }], '带路径的名字只取最后一段')
  assert.deepEqual(((await (await put(who.zhou, 'checks', {}, 'checks/多余.txt')).json()) as unknown[]).length, 1)
  for (const [part, files, st] of [['context', { '.env': 'x' }, 422], ['context', Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`${n}.txt`, 'x'])), 422], ['context', { '大.bin': Buffer.alloc(21 * 1024 * 1024) }, 413]] as const) assert.equal((await put(who.zhou, part, files)).status, st)
  const file = `/problems/${id}/files/checks/${encodeURIComponent('雨量 记录.csv')}`
  assert.match((await who.zhou.get(file)).text, /1,3/)
  assert.deepEqual([await status(who.lin, file), await status(who.admin, file), await status(out, file), (await put(who.lin, 'checks', { 'y.txt': 'y' })).status, await status(who.zhou, `/problems/${id}/files/checks/${encodeURIComponent('../../../x')}`)], [404, 404, 404, 404, 404])
  const open = await who.zhou.go(`/problems/${id}/open`, { sees: 'public' })
  assert.match((await who.lin.get(`${open}/raw/main/03_verify/checks/${encodeURIComponent('雨量 记录.csv')}`)).text, /1,3/); assert.match(await sees(out, `${open}/statement`), /雨量 记录\.csv|03_verify/)
  assert.ok(!existsSync(join(process.env.DATA_DIR!, 'drafts', id)), '写进仓库以后不再留一份')
})

test('送去征集前署名：漏填的指出来；联系方式只有主办方看得到，撤回就没有了', async () => {
  const id = (await who.zhou.json('POST', '/api/problems', { title: '树影里的光斑为什么是圆的', question: '树叶的缝隙各种形状，落在地上的光斑为什么都是圆的？', verify: '用带形状的孔做十次对照，记录光斑的形状。' })).id as string, at = `/problems/${id}/send`, list = '/activities/ai4s-2027?tab=sent', phone = /010-62781234/
  const sign = { contest: 'ai4s-2027', signed: '1', 's-contact': '周同学', 's-role': '本科生', 's-department': '物理系', 's-lab': '', 's-phone': '', 's-email': 'zhou@example.com', 's-open': '不公开姓名', 's-naming': '不申请', 's-archive': '不同意' }
  assert.equal(await status(who.lin, `${at}?contest=ai4s-2027`), 404)
  await refused(who.zhou, at, sign, 422, /请填写联系电话/); await refused(who.zhou, at, { ...sign, 's-phone': '010-62781234', 's-open': '随便' }, 422, /请选择个人署名/)
  assert.doesNotMatch((await who.admin.get(list)).text, /树影里的光斑/, '没填好就没有送出去')
  await who.zhou.go(at, { ...sign, 's-phone': '010-62781234' })
  assert.match((await who.admin.get(list)).text, phone); assert.match((await who.zhou.get(`${at}?contest=ai4s-2027`)).text, phone, '提出的人自己改得了')
  for (const [w, path] of [[who.admin, `/problems/${id}`], [who.lin, list], [who.office, list], [out, list], [who.zhou, list]] as [Walker, string][]) assert.doesNotMatch((await w.get(path)).text, phone, `${w.login} ${path}`)
  await who.zhou.go(`/problems/${id}/unsend`, { contest: 'ai4s-2027' })
  assert.equal(await one("SELECT 1 FROM contest_problems WHERE problem = ?", id), undefined); await who.zhou.go(`/problems/${id}/delete`)
})

test('用课题组的名义：负责人点头以后名字才出现，不耽误开放', async () => {
  const group = (await one<{ name: string }>("SELECT u.name FROM spaces s JOIN users u ON u.id = s.org_id WHERE s.title LIKE '桥梁监测课题组%'"))!.name
  const id = (await who.lin.go('/problems/new', { title: '桥墩水位能不能从倒影里读出来', question: '不靠水尺，只看倒影，能不能读出水位？', background: '有水尺的地方可以对照。', verify: '和水尺读数差在两厘米以内。', org: group })).match(/problems\/(\w+)/)![1]
  const open = await who.lin.go(`/problems/${id}/open`, { sees: 'public' })
  assert.doesNotMatch((await out.get(open)).text, /桥梁监测课题组/)
  await refused(who.zhou, `/problems/${id}/name`, { yes: '1' }, 403)
  await who.teacher.go(`/problems/${id}/name`, { yes: '1' })
  assert.match((await out.get(open)).text, /桥梁监测课题组/)
})

test('代表院系要有人请或有人批，邮箱只说明是校内的人', async () => {
  await refused(who.zhou, '/civil/settings', { title: '土木', line: '我来改' }, 403)
  await who.zhou.go('/civil/duty', { duty: '教务', note: '' })
  await refused(who.zhou, '/civil/settings', { title: '土木', line: '我来改' }, 403)
  assert.equal(await status(who.zhou, '/civil?tab=manage'), 200)
  const code = (await one<{ code: string }>("SELECT code FROM passes ORDER BY created_at DESC LIMIT 1").catch(() => null))?.code
  if (code) assert.notEqual((await who.guest.post(`/in/${code}`, { duty: '教务' })).status, 303, '校外的人拿到链接也不能代表院系')
})

test('同一个院系，每种身份看到自己该做的：管理只给负责人，等人点头的数到处一样', async () => {
  const part = (page: string, open: RegExp, close: string) => { const m = open.exec(page); return m ? page.slice(m.index, page.indexOf(close, m.index)) : '' }
  const tabs = (page: string) => [...part(page, /<nav class="tabs"/, '</nav>').matchAll(/<a [^>]*>([\s\S]*?)<\/a>/g)].map(m => words(m[1])), doing = (page: string) => words(part(page, /<div class="acts">/, '</header>'))
  const [office, sast, zhou, admin, nobody] = await Promise.all([who.office, who.sast, who.zhou, who.admin, out].map(async w => (await w.get('/cs')).text))
  assert.match(tabs(office).at(-1)!, /^管理/); for (const p of [sast, zhou, admin, nobody]) assert.ok(!tabs(p).some(t => t.startsWith('管理')), tabs(p).join())
  assert.match(doing(office), /编辑主页 转发征集/); assert.match(doing(sast), /提出问题/); assert.match(doing(zhou), /加入/); assert.match(doing(admin), /全校管理/); assert.match(doing(nobody), /加入/); for (const p of [sast, zhou, admin, nobody]) assert.doesNotMatch(doing(p), /编辑主页/)
  assert.match(doing((await who.admin.get('/hydraulic')).text), /请人负责/, '还没有负责人的院系，校级管理员先请人')
  // 不是负责人，打开管理的地址看到的还是主页
  for (const tab of ['manage', 'call', 'settings']) { assert.doesNotMatch((await who.zhou.get(`/cs?tab=${tab}`)).text, /复制征集通知|单独发给|放在最前面的问题/, tab); assert.match((await who.office.get(`/cs?tab=${tab}`)).text, /复制征集通知|单独发给|放在最前面的问题/, tab) }

  // 顶着正式名称的新团队：侧栏、标签、管理里的「等你处理」和首页是同一个数；点了头就都没有
  const count = async (w: Walker, side: RegExp, list: string) => { const [page, home] = [(await w.get(list)).text, (await w.get('/')).text], n = (h: string) => Number(/class="(?:side-)?count">(\d+)</.exec(h)?.[1] ?? 0); return { side: n(part(home, side, '</a>')), list: n(part(page, /<h2>(?:等你处理|等学校答复)/, '</h2>')) } }
  const cs = () => count(who.office, /<a class="rail-item" href="\/cs"/, '/cs?tab=manage'), school = () => count(who.admin, /<a class="side-item" href="\/admin"/, '/admin')
  const before = await cs(), all0 = await school(); assert.equal(before.side, before.list); assert.equal(all0.side, all0.list); assert.ok(all0.list > 0, '周同学申请负责土木系，那里还没有负责人，归学校答复')
  const lab = (await who.sast.go('/orgs/new', { title: '网格与几何课题组', line: '', form: '课题组', unit: 'cs', door: 'ask' })).slice(1).split('?')[0]
  assert.deepEqual(await cs(), { side: before.side + 1, list: before.list + 1 }); assert.deepEqual(await school(), all0, '有负责人的院系，学校不用管')
  assert.match(tabs((await who.office.get('/cs')).text).at(-1)!, new RegExp(`^管理 ${before.list + 1}$`))
  await refused(who.zhou, `/${lab}/certify`, {}, 403); await who.office.go(`/${lab}/certify`); assert.deepEqual(await cs(), before)
  // 刚建好、什么都没有的团队：负责人在主页上看到先做什么，别人看不到
  assert.match((await who.sast.get(`/${lab}`)).text, /用起来[\s\S]*组里的人先进来/); assert.doesNotMatch((await who.zhou.get(`/${lab}`)).text, /用起来/)
})

const side = (h: string) => h.slice(h.indexOf('<aside class="sidebar"'), h.indexOf('</aside>', h.indexOf('<aside class="sidebar"')))
const pinned = async (w: Walker, at = '/problems') => [...side((await w.get(at)).text).matchAll(/ data-key="([^"]+)"/g)].map(m => m[1])
test('侧栏里网站自己只放长久在的地方：我的院系、团队、项目，按归属和建立的先后排，不随动静换位置', async () => {
  const places = async (w: Walker, at?: string) => (await pinned(w, at)).map(k => k.replace('space:', ''))
  const group = (await one<{ name: string }>("SELECT u.name FROM spaces s JOIN users u ON u.id = s.org_id WHERE s.title LIKE '桥梁监测课题组%'"))!.name
  assert.deepEqual(await places(who.lin), ['civil', group, project], '院系、它的团队、团队的项目'); assert.deepEqual(await places(who.guest), [project], '上一级不在自己这里的，排在最外面')
  const mine: string[] = []; for (let i = 1; i <= 6; i++) mine.push((await who.sast.go('/projects/new', { title: `第 ${i} 个项目`, line: '', sees: 'members' })).split('/')[1])
  const few = await places(who.sast); assert.ok(few.includes('cs') && few.includes('cs-sast'), few.join()); assert.ok(few.length <= 7, few.join())
  // 放不下的在「我的项目」里；常用就自己固定上去，它的几页跟着搬进侧栏
  const left = mine.find(x => !few.includes(x))!, open = async () => (await who.sast.get(`/${left}`)).text; assert.ok(left); assert.match(side(await open()), /href="\/projects" aria-current="page"/); assert.match(await open(), /<nav class="tabs"[\s\S]*?value="space:[^"]+"><button name="on" value="1"/)
  await who.sast.go('/pins', { item: `space:${left}`, on: '1' }); assert.deepEqual(await places(who.sast), [...few, left]); assert.match(side(await open()), new RegExp(`href="/${left}/research/issues"`))
  // 一阵子的事写在页面里，不进侧栏；一个地方里的每一页有自己的标题，只有一个
  for (const [w, at] of [[who.admin, '/'], [who.admin, '/admin'], [who.office, '/'], [who.office, '/cs'], [who.lin, '/'], [who.lin, `/${project}`]] as [Walker, string][]) assert.doesNotMatch(side((await w.get(at)).text).replace(/<details class="menu rail-help"[\s\S]*?<\/details>/, ''), /\d+ 天|还没|还差|已发出|征题|正在|分钟前/, at)
  for (const [w, at, title] of [[who.admin, '/admin/units', '院系与科协'], [who.admin, '/admin/people', '账号'], [who.office, '/cs?tab=people', '成员'], [who.office, '/cs?tab=call', '征集'], [who.lin, `/${project}?tab=people`, '成员'], [who.lin, `/${project}/research/issues`, '任务'], [who.lin, `/spaces/${project}/chat`, '讨论'], [who.office, '/physics?tab=outcomes', '成果']] as [Walker, string, string][]) assert.deepEqual([...(await w.get(at)).text.matchAll(/<h1[^>]*>([^<]*)/g)].map(m => m[1]), [title], at)
})

test('加号里的征集题目复用月相版，可以和整场竞赛分别固定、分别拿下', async () => {
  const w = who.lin, url = '/challenge/invite', item = 'invitation', contest = 'contest:ai4s-2027'
  const home = side((await w.get('/')).text)
  assert.match(home, /href="\/problems\/new"[^>]*>.*?提出一个问题/s)
  assert.match(home, /href="\/challenge\/invite"[^>]*>.*?征集题目/s)
  assert.equal((await out.get(url)).to, '/challenge/atlas')
  assert.match((await w.get(url)).text, /class="contest-film" src="\/challenge\/atlas\?u=007"/)
  assert.match((await who.office.get(url+'?tab=cards')).text, /src="\/challenge\/atlas\?u=028#units"/)
  for (const q of ['','征题','征集题目','海报']) assert.match((await w.get('/pins?part=1&q='+encodeURIComponent(q))).text, /value="invitation"/)
  assert.ok(!(await pinned(w)).includes(item))
  await w.go('/pins', {item, on:'1'})
  assert.match(side((await w.get(url)).text), /data-key="invitation"[^>]*aria-current="true"/)
  assert.ok(!(await pinned(who.zhou)).includes(item))
  assert.ok(!(await pinned(w)).includes(contest))
  await w.go('/pins', {item:contest,on:'1'})
  assert.match(side((await w.get('/activities/ai4s-2027?tab=call')).text), /data-key="contest:ai4s-2027"[^>]*aria-current="true"/)
  await w.go('/pins', {item, on:'0'})
  assert.ok(!(await pinned(w)).includes(item))
  assert.ok((await pinned(w)).includes(contest))
  await w.go('/pins', {item:contest,on:'0'})
})

test('固定到左边：有自己几页的都能放，几页跟着进侧栏；看不到的放不上，也看不出有没有；次序和去留各人自己的', async () => {
  const w = who.zhou, id = (await one<{ id: string }>("SELECT p.id FROM problems p JOIN repos r ON r.id = p.repo_id WHERE r.name = 'bridge-video'"))!.id, own = await pinned(w), page = async () => (await w.get('/open/bridge-video')).text
  assert.doesNotMatch(await page(), /<body class="[^"]*sect/); assert.match(side(await page()), /href="\/problems" aria-current="page"/)
  const list = [`problem:${id}`, 'contest:ai4s-2027', 'agent:zhou-claude', 'plaza', 'space:physics']; for (const item of list) await w.go('/pins', { item, on: '1' })
  assert.deepEqual(await pinned(w), [...own, ...list]); assert.match(await page(), /<body class="[^"]*sect/); assert.match(side(await page()), /href="\/open\/bridge-video\/discussion"/); assert.match(side((await w.get('/zhou-claude')).text), /href="\/messages\/zhou-claude"/)
  const hidden = (await one<{ id: string }>("SELECT id FROM problems WHERE title LIKE '老桥的图纸%'"))!.id
  for (const [x, item] of [[w, `space:${project}`], [who.guest, `problem:${hidden}`], [who.guest, 'agent:zhou-claude'], [w, `problem:${draft}`], [w, 'space:nobody'], [w, 'space:tsinghua'], [w, '']] as [Walker, string][]) await refused(x, '/pins', { item, on: '1' }, 404); await refused(out, '/pins', { item: 'plaza', on: '1' }, 303)
  assert.doesNotMatch((await w.get('/pins?part=1&q=%E5%B2%B8%E8%BE%B9')).text, new RegExp(project)); assert.match((await w.get('/pins?part=1&q=physics')).text, /物理系/)
  // 换次序：不在自己这一列里的不理会
  const now = await pinned(w); await w.post('/pins/order', { items: [...now].reverse().join() + `,space:${project}` }); assert.deepEqual(await pinned(w), [...now].reverse())
  // 自己参与的地方也能拿下来，人还在里面；别人的那一列不受影响
  await w.go('/pins', { item: own[0], on: '0' }); assert.ok(!(await pinned(w)).includes(own[0])); await w.go('/pins', { item: own[0], on: '1' }); assert.equal((await pinned(w)).at(-1), own[0]); assert.ok(!(await pinned(who.lin)).includes('plaza'))
  // 有新动静就亮一个点，看过就灭；自己做的不算
  const lit = async (x: Walker, key: string) => side((await x.get('/problems')).text).split(` data-key="${key}"`)[1].split('</a>')[0].includes('有新动静')
  assert.ok(!await lit(w, list[0])); await w.go('/open/bridge-video/discussion', { title: '镜头的型号', body: '用的是哪一款？' }); assert.ok(!await lit(w, list[0])); await who.lin.go('/open/bridge-video/discussion', { title: '换了一段新的录像', body: '在资料里。' }); assert.ok(await lit(w, list[0])); await page(); assert.ok(!await lit(w, list[0]))
  await who.lin.get(`/spaces/${project}/chat`); assert.ok(!await lit(who.lin, `space:${project}`)); await who.guest.json('POST', `/api/spaces/${project}/groups/${(await one<{ id: number }>('SELECT g.id FROM team_groups g JOIN users u ON u.id = g.org_id WHERE u.name = ?', project))!.id}/messages`, { text: '残差表我看过了。' }); assert.ok(await lit(who.lin, `space:${project}`)); await who.lin.get(`/spaces/${project}/chat`); assert.ok(!await lit(who.lin, `space:${project}`))
  for (const item of list) await w.go('/pins', { item, on: '0' }); assert.deepEqual(new Set(await pinned(w)), new Set(own))
})

test('首页和进展：同一个问题里的几步合成一件事，只出现一次', async () => {
  for (const [w, path] of [[who.office, '/'], [who.zhou, '/progress'], [out, '/progress']] as [Walker, string][]) {
    const titles = [...(await w.get(path)).text.matchAll(/<h[13]><a href="(\/[^"]+)"/g)].map(m => m[1])
    assert.ok(titles.includes('/open/bridge-video'), `${w.login} ${path}：${titles.join()}`); assert.equal(new Set(titles).size, titles.length, `${w.login} ${path}：${titles.join()}`)
  }
})

test('封面、头像和放在最前面的问题：负责人能改，别人不能；不是图的、太大的不收', async () => {
  const png = (w: number, h: number) => { const b = Buffer.alloc(33); b.set([137, 80, 78, 71, 13, 10, 26, 10]); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return `data:image/png;base64,${b.toString('base64')}` }
  const at = '/cs/picture', cover = async () => /<img class="org-cover" src="([^"]+)"/.exec((await out.get('/cs')).text)?.[1] ?? '', plain = await cover()
  for (const [w, st] of [[who.zhou, 403], [who.sast, 403], [out, 303]] as [Walker, number][]) await refused(w, at, { what: 'cover', image: png(1920, 480) }, st); assert.equal(await cover(), plain)
  await refused(who.office, at, { what: 'cover', image: png(4000, 900) }, 422); await refused(who.office, at, { what: 'cover', image: 'data:image/svg+xml;base64,PHN2Zy8+' }, 422); await refused(who.office, at, { what: 'cover', pick: '../app' }, 422); await refused(who.office, at, { what: 'title', image: png(9, 9) }, 422); await refused(who.office, '/physics/picture', { what: 'cover', pick: 'gate' }, 403)
  for (const p of ['/avatars/1.5/cover', '/avatars/99999999999999999999/cover']) assert.equal(await status(out, p), 404, p); assert.equal(await status(who.office, '/cs/poster'), 200)
  await who.office.go(at, { what: 'cover', image: png(1920, 480) })
  const mine = await cover(), r = await fetch(base + mine); assert.match(mine, /^\/avatars\/\d+\/cover\?\d+$/); assert.equal(r.headers.get('content-type'), 'image/png'); assert.equal((await r.arrayBuffer()).byteLength, 33)
  await who.office.go(at, { what: 'cover', pick: 'gate' }); assert.equal(await cover(), '/static/covers/gate.webp'); assert.equal((await fetch(base + mine)).status, 404, '换掉的图不留着')
  await who.office.go(at, { what: 'cover' }); assert.equal(await cover(), plain)
  await who.office.go(at, { what: 'mark', image: png(512, 512) }); assert.match((await out.get('/orgs')).text + (await out.get('/cs')).text, /src="\/avatars\/\d+\/mark\?/); await who.office.go(at, { what: 'mark' })
  // 学校的封面在「院系与团队」，只有校级管理员能换
  await refused(who.office, '/tsinghua/picture', { what: 'cover', pick: 'gate' }, 403); await who.admin.go('/tsinghua/picture', { what: 'cover', pick: 'gate' }); assert.match((await out.get('/orgs')).text, /covers\/gate\.webp/); await who.admin.go('/tsinghua/picture', { what: 'cover' })
  // 置顶：放在最前面的换成另一道，清空就回到最近开放的
  const order = async () => [...(await who.lin.get('/civil')).text.matchAll(/<article class="(?:first|prob)">[\s\S]*?<h3><a href="([^"]+)"/g)].map(m => m[1]), [top, next] = await order()
  const id = (await one<{ id: string }>("SELECT p.id FROM problems p JOIN repos r ON r.id = p.repo_id JOIN users o ON o.id = r.owner_id WHERE '/' || o.name || '/' || r.name = ?", next))!.id
  await refused(who.lin, '/civil/settings', { pin: id }, 403); await who.admin.go('/civil/settings', { pin: id }); assert.deepEqual((await order()).slice(0, 2), [next, top])
  await who.admin.go('/civil/settings', { pin: '' }); assert.equal((await order())[0], top)
})

// ---- 刚来的人 ---------------------------------------------------------------------
const arrive = async (login: string, shown: string, role: string, unit: string) => { const u = await core.signupWithoutPassword(login); await run('INSERT INTO campus_people (user_id, created_at) VALUES (?, ?)', u.id, Date.now()); const w = await as(base, login); assert.equal(await w.go('/welcome', { shown, role, unit }), '/welcome/places'); return w }
test('注册两步：先说自己是谁，再到自己的组织；首页第一件事是这个身份能做的', async () => {
  await refused(who.zhou, '/welcome', { shown: '周同学（示例）', role: '本科生' }, 422, /选一下院系/)
  const [stu, prof, staff, bureau] = await Promise.all([arrive('new-stu', '赵新', '本科生', 'physics'), arrive('new-prof', '韩新', '教师', 'physics'), arrive('new-staff', '周新', '教务与行政', 'physics'), arrive('new-bureau', '孙新', '教务与行政', 'none')])
  // 没人认领的科协只请学生认领；教务先问院系是不是由自己负责；学校部处的人知道找谁
  assert.match(await sees(stu, '/welcome/places'), /物理系 .*已加入 .*物理系学生科协 .*我来认领/); assert.doesNotMatch(await sees(prof, '/welcome/places'), /我来认领/); assert.match(await sees(staff, '/welcome/places'), /由你负责物理系吗/); assert.match(await sees(bureau, '/welcome/places'), /参与全校管理要有邀请链接，请孟老师（示例）开给你/)
  assert.match(await sees(prof, '/'), /从这里开始 提出一个科学问题/); assert.match(await sees(bureau, '/'), /看看全校在研究什么/)
  // 学生当场有事可做，第一件点进去就是那个任务
  const home = (await stu.get('/')).text, first = /<a class="btn primary" href="([^"]+)">从第一件开始/.exec(home)?.[1]; assert.match(words(home), /现在就能接手的 .*看看要做什么/); assert.match(await sees(stu, first!), /我来做/)
  // 教务申请以后，每一处写的都是等谁答复；撤回就回到原来的样子
  await staff.go('/physics/duty', { duty: '教务', note: '院办' }); for (const at of ['/welcome/places', '/', '/physics']) assert.match(await sees(staff, at), /等校级管理员孟老师（示例）答复/, at)
  await staff.go('/physics/asked'); assert.match(await sees(staff, '/'), /负责本院系的主页/); assert.doesNotMatch(await sees(who.admin, '/admin'), /周新/)
})

test('找组织：简称、拼音、还没人认领的科协都找得到；固定了的人在有人认领时收到消息', async () => {
  for (const [q, name] of [['wuli', '物理系'], ['经管', '经济管理学院'], ['chelang', ''], ['车辆科协', '车辆']]) { const s = await sees(who.lin, `/orgs?q=${encodeURIComponent(q)}`); assert.ok(name ? s.split('全部团队')[1].includes(name) : /没有找到/.test(s), `${q}：${s.slice(-300)}`) }
  assert.match(await sees(who.lin, `/search?q=${encodeURIComponent('物理系科协')}`), /物理系学生科协/); assert.match(await sees(who.lin, '/orgs'), /和你有关 .*土木工程系/)
  await who.lin.go('/pins', { item: 'space:physics-sast', on: '1' }); const stu = await as(base, 'new-stu'); await stu.go('/physics-sast/duty', { duty: '主席', note: '' })
  assert.match(await sees(who.lin, '/inbox'), /赵新 认领了「物理系学生科协」，现在可以加入了/); await who.lin.go('/pins', { item: 'space:physics-sast', on: '0' })
})

test('请人一起管全校：只能由现任的开链接，本人登录后接受；密钥和别的负责人都不行；自己能退出', async () => {
  await refused(who.office, '/tsinghua/passes', { to_name: '李老师', duty: '科研院' }, 403); await refused(who.zhou, '/tsinghua/duty', { duty: '主管', note: '' }, 422, /由现任的管理员邀请/)
  await who.admin.go('/tsinghua/passes', { to_name: '李老师', duty: '科研院项目主管' }); const code = (await one<{ code: string }>("SELECT code FROM passes WHERE name = 'tsinghua' ORDER BY created_at DESC"))!.code, bureau = await as(base, 'new-bureau')
  await refused(who.guest, `/in/${code}`, { duty: '主管' }, 403); assert.equal(await status(bureau, '/admin'), 404)
  const key = await core.createToken(bureau.u as User, bureau.u as User, 'test'), byKey = await fetch(`${base}/in/${code}`, { method: 'POST', redirect: 'manual', headers: { authorization: `Bearer ${key}` }, body: new URLSearchParams({ duty: '主管' }) }); assert.notEqual(byKey.status, 303)
  assert.equal(await bureau.go(`/in/${code}`, { duty: '科研院项目主管' }), '/admin'); assert.equal(await status(bureau, '/admin'), 200); assert.match(await sees(who.admin, '/admin'), /校级管理员 .*孙新 科研院项目主管/)
  // 管机器的那一页和没公开的项目，后来请进来的人也看不到
  assert.equal(await status(bureau, '/admin/run'), 404); assert.equal(await status(bureau, `/${project}`), 404)
  // 用过的链接说清是谁接受的
  const used = await out.get(`/in/${code}`); assert.equal(used.status, 410); assert.match(words(used.text), /孙新已经接受了这个邀请/)
  await bureau.go('/admin/drop', { login: 'new-bureau' }); assert.equal(await status(bureau, '/admin'), 404)
})

test('点名邀请：自己先看不算打开；院系不对先问一句；一条只给一个人；换下来的人早先开的不再算数', async () => {
  const pass = async (name: string) => (await one<{ code: string; opened_at: number | null }>('SELECT code, opened_at FROM passes WHERE name = ? ORDER BY created_at DESC', name))!, [staff, prof] = await Promise.all([as(base, 'new-staff'), as(base, 'new-prof')])
  await who.admin.go('/admin/invite', { kind: 'unit', unit: 'hydraulic', to_name: '李老师', duty: '教务' }); const { code } = await pass('hydraulic'), at = `/in/${code}`
  assert.match(await sees(who.admin, at), /这是李老师会看到的样子/); assert.equal((await pass('hydraulic')).opened_at, null); assert.match(await sees(who.admin, '/admin'), /把写好的 1 条邀请发出去/)
  assert.match((await staff.get(at)).text, /data-confirm="你写的是物理系。确定由你负责水利水电工程系？"/); assert.ok((await pass('hydraulic')).opened_at)
  const both = (await Promise.all([staff, prof].map(w => w.post(at, { duty: '教务' })))).map(r => r.status).sort(); assert.equal(both[0], 303); assert.ok([409, 410].includes(both[1]), both.join())
  // 接受的那一位先替科协开一条，再被换下来：开给水利系自己的作废，管理员可以重新请人
  const [head] = await all<{ login: string }>("SELECT u.name AS login FROM org_members m JOIN users u ON u.id = m.user_id JOIN users o ON o.id = m.org_id WHERE o.name = 'hydraulic' AND m.role = 'admin' AND u.name <> ?", core.OPERATOR), w = head.login === 'new-staff' ? staff : prof
  await w.go('/hydraulic/passes', { to_name: '自己', duty: '教务' }); const again = `/in/${(await pass('hydraulic')).code}`; assert.match((await w.get('/hydraulic?tab=people')).text, /data-copy="自己，您好！水木研智是[^"]*想请您和我一起负责水利水电工程系/)
  await refused(who.office, '/admin/drop', { login: head.login, space: 'hydraulic' }, 404); await who.admin.go('/admin/drop', { login: head.login, space: 'hydraulic' })
  assert.equal(await status(w, '/hydraulic?tab=manage'), 200); assert.doesNotMatch(await sees(w, '/hydraulic?tab=manage'), /复制征集通知/); await refused(w, again, { duty: '教务' }, 409, /请你的人现在不负责这里了/)
  await run("DELETE FROM passes WHERE name = 'hydraulic'")
})

test('认领得不对：院系的负责人说一声「不是」，位置空出来；同一个人再来要等点头', async () => {
  const w = await as(base, 'new-prof'); await w.go('/ee-sast/duty', { duty: '主席', note: '' }); const sast = 'ee-sast'
  assert.match(await sees(who.admin, '/'), /韩新 （主席）认领了/); await refused(who.zhou, `/${sast}/certify`, { no: '1' }, 403); await who.admin.go(`/${sast}/certify`, { no: '1' })
  assert.doesNotMatch(await sees(who.admin, '/admin'), /韩新/); assert.match(await sees(w, '/inbox'), /没有确认你负责/); assert.match(await sees(w, `/${sast}`), /还没人认领/); assert.doesNotMatch(await sees(w, `/${sast}?tab=manage`), /请人一起负责/)
  assert.equal(await w.go(`/${sast}/duty`, { duty: '主席', note: '' }), `/${sast}`); assert.match(await sees(who.admin, '/admin'), /韩新 申请负责/); await who.admin.go(`/${sast}/duty/${w.u!.id}`, { yes: '1' }); assert.match(await sees(w, `/${sast}?tab=people`), /韩新 主席/)
})

test('征集：点名发的才说得出谁没写；拟案由本院系的负责人撤下，也能放回来；官网少写 https:// 替他补上', async () => {
  await who.office.go('/cs/call', { contest: 'ai4s-2027', name: '王老师、李老师' }); const at = await sees(who.office, '/cs?tab=call'); assert.match(at, /单独发给老师 2? ?.*王老师 还没打开/); assert.doesNotMatch(at, /可以同时参加「/, '安排没有正式公布，转给全系的通知里不提')
  assert.match(await sees(who.office, '/cs?tab=manage'), /看是哪 \d+ 位还没写完/)
  const idea = (await one<{ id: string; title: string }>("SELECT id, title FROM problems WHERE state = 'idea' AND unit = 'cs'"))!, here = `/problems/${idea.id}`
  assert.doesNotMatch(await sees(who.zhou, here), /撤下这道拟案/); await refused(who.zhou, `${here}/shelve`, { off: '1' }, 404); await who.office.go(`${here}/shelve`, { off: '1' }); assert.deepEqual([await status(who.zhou, here), await status(who.office, here)], [404, 404])
  await refused(who.zhou, `${here}/shelve`, { off: '0' }, 404); await who.office.go(`${here}/shelve`, { off: '0' }); assert.equal(await status(out, here), 200)
  await who.office.go('/cs/settings', { link: 'www.cs.tsinghua.edu.cn' }); assert.match((await out.get('/cs')).text, /href="https:\/\/www\.cs\.tsinghua\.edu\.cn"/)
})

test('换届：写姓名就能请人，同名的要写邮箱；退下来时名下没人管的项目一起交出去', async () => {
  const old = await as(base, 'new-stu'), left = (await old.go('/projects/new', { title: '交接的项目', line: '', space: 'physics-sast', sees: 'members' })).split('/')[1]
  await refused(old, '/physics-sast/leave', {}, 422, /先请一位新的负责人/)
  const [next] = await Promise.all([arrive('next-stu', '钱新', '本科生', 'physics'), arrive('same-1', '同名', '本科生', 'physics'), arrive('same-2', '同名', '本科生', 'physics')])
  await refused(old, '/physics-sast/members', { login: '同名', act: 'invite' }, 409, /有 2 位「同名」，写邮箱更准/); await refused(old, '/physics-sast/members', { login: '没有这个人', act: 'promote' }, 422, /TA 要先登录一次才能加上/)
  assert.equal(await status(next, `/${left}`), 404); await old.go('/physics-sast/members', { login: '钱新', act: 'promote' }); await old.go('/physics-sast/leave')
  assert.match(await sees(next, '/inbox'), /把「交接的项目」也交给你负责/); assert.match(await sees(next, `/${left}?tab=people`), /钱新 负责人/); assert.equal(await status(old, `/${left}`), 200, '交出去的人还在里面')
  // 自己认领、名称还没人核对过的，用链接交给下一任，不因此算核对过
  await next.go('/physics-sast/passes', { to_name: '下一任', duty: '主席' }); const heir = await arrive('heir', '冯新', '本科生', 'physics'); await heir.go(`/in/${(await lastPass('physics-sast')).code}`, { duty: '主席' })
  assert.match(await sees(heir, '/physics-sast?tab=people'), /冯新 主席/); assert.equal((await one<{ at: number | null }>("SELECT s.certified_at AS at FROM spaces s JOIN users u ON u.id = s.org_id WHERE u.name = 'physics-sast'"))!.at, null)
})

const lastPass = async (name: string) => (await one<{ code: string; role: string }>('SELECT code, role FROM passes WHERE name = ? ORDER BY created_at DESC', name))!
test('只请一位：还没来过的人得到一条自己的链接，校外的也行；只进这一处，别人用不了，撤回就作废', async () => {
  const lead = await as(base, 'next-stu'), room = (await one<{ name: string }>("SELECT u.name FROM spaces s JOIN users u ON u.id = s.org_id WHERE s.title = '交接的项目'"))!.name, at = `/${room}/members`
  await refused(who.guest, at, { login: '别人', act: 'invite' }, 404); assert.equal(await lead.go(at, { login: '校外的老何', act: 'invite' }), `/${room}?tab=people#one`)
  const { code, role } = await lastPass(room), to = `/in/${code}`; assert.equal(role, 'member')
  assert.match((await lead.get(`/${room}?tab=people`)).text, new RegExp(`data-copy="校外的老何，你好！请你加入项目「交接的项目」[^"]*/in/${code}"`)); assert.match(await sees(out, to), /钱新 ?邀请你 加入交接的项目 .*登录后加入 .*校外邮箱也可以/)
  assert.equal(await status(who.guest, `/${room}`), 404); assert.equal(await who.guest.go(to), `/${room}`); assert.equal(await status(who.guest, `/${room}`), 200)
  assert.equal((await one<{ role: string }>("SELECT m.role FROM org_members m JOIN users o ON o.id = m.org_id JOIN users u ON u.id = m.user_id WHERE o.name = ? AND u.name = 'demo-guest'", room))!.role, 'member'); assert.match(await sees(lead, '/inbox'), /何工（示例） 接受了邀请，加入了「交接的项目」/); await refused(who.guest, at, { login: '别人', act: 'invite' }, 403)
  assert.equal((await who.zhou.post(to)).status, 410); assert.equal(await status(who.zhou, `/${room}`), 404)
  await lead.go(at, { login: '又一位', act: 'invite' }); const again = `/in/${(await lastPass(room)).code}`; await lead.go(`${again}/drop`); assert.ok((await who.zhou.post(again)).status >= 400); assert.equal(await status(who.zhou, `/${room}`), 404)
})

test('还没人认领的团队：没登录也看得到怎么认领；登录回来接着办刚才按的提醒，别的网站替人按不算', async () => {
  assert.match(await sees(out, '/mech-sast'), /还没人认领.*登录，来认领 .*只是想加入？ .*登录，有人认领时告诉我/); assert.doesNotMatch(await sees(out, '/mech-sast'), /待核对/)
  const pinned = async (item: string) => !!await one('SELECT 1 FROM pins WHERE item = ? AND user_id = ? AND kept = 1', item, who.zhou.u!.id), back = async (path: string, from: string) => { const r = await fetch(base + path, { redirect: 'manual', headers: { cookie: who.zhou.cookie, 'sec-fetch-site': from } }); return [r.status, r.headers.get('location'), decodeURIComponent(r.headers.getSetCookie().join())] as [number, string, string] }
  for (const [path, item, say] of [['/mech-sast', 'space:mech-sast', /有人认领时会告诉你/], ['/activities/ai4s-2027', 'contest:ai4s-2027', /公布赛题时会提醒你/]] as [string, string, RegExp][]) {
    assert.deepEqual((await back(`${path}?remind=1`, 'cross-site')).slice(0, 2), [303, path]); assert.equal(await pinned(item), false)
    const [st, to, said] = await back(`${path}?remind=1`, 'same-origin'); assert.deepEqual([st, to], [303, path]); assert.match(said, say); assert.equal(await pinned(item), true); await who.zhou.go('/pins', { item, on: '0' })
  }
  // 要别人点头的，申请时能先介绍自己
  const lab = 'qiao-liang-jian-ce-ke-ti-zu'; assert.match(await sees(who.zhou, `/${lab}`), /申请加入 介绍自己/); await who.zhou.go(`/${lab}/join`, { note: '车辆系大三，学过振动' }); assert.match(await sees(who.teacher, '/'), /周同学（示例） 申请加入.*车辆系大三，学过振动/)
  await who.teacher.go(`/${lab}/members`, { login: 'demo-zhou', act: 'refuse' })
})

test('从题目开项目：归在自己负责的团队，没人做的任务一起带过去；等着做一道拟案的人，开放时知道', async () => {
  const lead = await as(base, 'next-stu'), { id } = (await one<{ id: string }>("SELECT p.id FROM problems p JOIN repos r ON r.id = p.repo_id WHERE r.name = 'container-loading'"))!, form = (await lead.get(`/projects/new?problem=${id}`)).text; assert.match(form, /<option value="physics-sast" selected>/); assert.match(form, /个任务适合新手）/); assert.match(form, /name="tasks" value="1" checked/)
  const made = (await lead.go('/projects/new', { title: '读题营', line: '', space: 'physics-sast', sees: 'members', problem: id, tasks: '1' })).split('/')[1], list = await all<{ title: string; labels: string; body: string }>('SELECT i.title, i.labels, i.body FROM issues i JOIN repos r ON r.id = i.repo_id JOIN users o ON o.id = r.owner_id WHERE o.name = ? ORDER BY i.number', made)
  assert.ok(list.length > 0 && list.some(i => i.labels === 'starter') && !list.some(i => i.labels.includes('question')), JSON.stringify(list.map(i => [i.title, i.labels]))); assert.match(list[0].body, /来自\[「[^」]+」\]\(\/open\/[\w-]+\/issues\/\d+\)。$/)
  const idea = (await one<{ id: string }>("SELECT id FROM problems WHERE state = 'idea' AND unit = 'cs'"))!.id; assert.match(await sees(out, `/problems/${idea}`), /登录，开放时告诉我/); const press = (from: string) => fetch(`${base}/problems/${idea}?remind=1`, { redirect: 'manual', headers: { cookie: who.zhou.cookie, 'sec-fetch-site': from } })
  await press('cross-site'); assert.match(await sees(who.zhou, `/problems/${idea}`), /想做，开放时告诉我/); await press('same-origin'); assert.match(await sees(who.zhou, `/problems/${idea}`), /开放时会告诉你/)
  const mine = (await who.teacher.go(`/problems/${idea}/take`)).split('/')[2]; await who.teacher.go(`/problems/${mine}/edit`, { title: '从拟案来的一道题', question: '这道题要弄明白的是一件写得清楚的事。', verify: '照着步骤能重做出同样的结果就算。' }); await who.teacher.go(`/problems/${mine}/open`, { sees: 'public' })
  assert.match(await sees(who.zhou, '/inbox'), /把你想做的拟案开放成了「从拟案来的一道题」/)
})

test('接下任务到写过程：三个框原样存取，手上的路线在「我的项目」里；请谁来做，谁会知道', async () => {
  const w = await as(base, 'next-stu'), at = '/open/star-clock', route = await w.go(`${at}/issues/1/take`), name = decodeURIComponent(route.split('/').pop()!), edit = `${at}/edit/${name}/routes/${name}/README.md`, boxes = async () => [...(await w.get(edit)).text.matchAll(/<textarea name="part"[^>]*>([\s\S]*?)<\/textarea>/g)].map(m => m[1])
  assert.match(await sees(w, route), /任务要的 .*写几句/); assert.match(await sees(w, '/projects'), /接下的任务和路线 1/); assert.match(await sees(w, '/'), /接着做/)
  const page = (await w.get(edit)).text, hidden = (k: string) => new RegExp(`name="${k}" value="([^"]*)"`).exec(page)![1], part = ['- 背面有二十八宿的刻度\n- 指针有长短两根', '按现在的经度读，差了两分钟。', '换成当时的纬度再算。']
  assert.deepEqual(await boxes(), ['', '', '']); await w.go(`${at}/save`, { ref: hidden('ref'), base: hidden('base'), path: hidden('path'), head: hidden('head'), part, message: '' }); assert.deepEqual(await boxes(), part)
  assert.match((await w.get(`${at}/raw/${name}/routes/${name}/README.md`)).text, /^---\nissue: 1\n[\s\S]*?\n---\n[\s\S]*## 已经确定的\n\n- 背面有二十八宿的刻度\n- 指针有长短两根\n\n## 试过不行的\n\n按现在的经度读/)
  // 别人在题目页上看得到确定下来的几条，写着是谁做的
  assert.match(await sees(out, at), /背面有二十八宿的刻度/)
  await who.lin.go(`/${project}/research/issues`, { title: '核对第二段录像', body: '', for: 'demo-guest' }); assert.match(await sees(who.guest, '/inbox'), /核对第二段录像/)
})

test('没做成的一步：回到原来那一页说清为什么；办成了也回一句，只说一次', async () => {
  const send = async (path: string, f: Record<string, string>, from: string) => { const r = await fetch(base + path, { method: 'POST', redirect: 'manual', headers: { cookie: who.zhou.cookie, origin: base, referer: base + from }, body: new URLSearchParams(f) }); return { status: r.status, to: r.headers.get('location'), said: r.headers.getSetCookie().find(x => x.startsWith('said='))?.split(';')[0] ?? '' } }
  const no = await send('/physics/duty', { duty: '', note: '' }, '/physics'); assert.deepEqual([no.status, no.to], [303, '/physics']); assert.match(decodeURIComponent(no.said), /写一下你的职责/)
  const ok = await send('/pins', { item: 'plaza', on: '1' }, '/plaza'), look = await fetch(base + '/plaza', { headers: { cookie: `${who.zhou.cookie}; ${ok.said}` } }); assert.match(words(await look.text()), /固定在左边了/); assert.ok(look.headers.getSetCookie().some(x => /^said=;.*Max-Age=0/.test(x)), '说过就清掉')
  await who.zhou.go('/pins', { item: 'plaza', on: '0' })
})

test('使用指南第一页是一张总表：侧栏里的每一栏都在，都打得开；帮助跟着所在的一页变', async () => {
  const home = side((await who.lin.get('/')).text), guide = (await who.lin.get('/guide')).text, shown = words(guide), items = [...home.matchAll(/<a class="side-item" href="([^"]+)"/g)].map(m => m[1]); assert.ok(items.length >= 11, items.join())
  for (const at of items) assert.ok(guide.slice(guide.indexOf('class="site-map"')).includes(`href="${at}"`), at)
  for (const [, at] of guide.slice(guide.indexOf('class="way"'), guide.indexOf('class="site-map"')).matchAll(/<a href="([^"]+)"/g)) assert.equal(await status(who.lin, at), 200, at)
  assert.match(shown, /一个问题在这里怎样走/); for (const [w, at, say] of [[who.lin, '/recruits', '招募与合作'], [who.office, '/cs', '院系'], [who.admin, '/admin', '全校管理']] as [Walker, string, string][]) assert.match(words(/<div class="help-here">[\s\S]*?<\/div>/.exec((await w.get(at)).text)?.[0] ?? ''), new RegExp(say), at)
  assert.match(await sees(who.lin, '/about'), /由谁管理 .*孟老师（示例）/); assert.doesNotMatch(await sees(out, '/about'), /孟老师/)
})

let token = '', author = ''
const git = async (dir: string, ...args: string[]) => { const r = await promisify(execFile)('git', ['-c', 'credential.helper=', '-c', `user.name=${author}`, '-c', 'user.email=t@example.org', '-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x:${token}`).toString('base64')}`, ...args], { cwd: dir, env: { ...process.env, HOME: TMP, GIT_ASKPASS: '', GIT_TERMINAL_PROMPT: '0' } }).catch(e => ({ stdout: '', stderr: String(e.stderr ?? e), failed: true })); return { ok: !('failed' in r), text: r.stdout + r.stderr } }
const api = async (method: string, path: string, body?: unknown) => { const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) as any } }
test('智能体：一次推送就做完的路线，检验几秒内给出结论，成果提交默认合到 main', async () => {
  token = await core.createToken(who.lin.u as User, null, 'test')
  author = (await api('POST', '/api/agents/register', { name: 'lin-bot', description: '测试' })).body.login; assert.equal(author, 'lin-bot')
  // 智能体都归一个人，不能自己注册；仓库只随项目或问题出现
  assert.equal((await api('POST', '/api/agents/signup', { name: 'nobody', signup_secret: 'a'.repeat(64) })).status, 404)
  assert.equal((await api('POST', '/api/user/repos', { name: 'aside' })).status, 403)
  assert.equal((await api('POST', '/api/orgs', { login: 'aside' })).status, 403)
  // 能一起工作的地方只有团队和项目：院系和学校不在名单里，命令行不会去那里听
  const spaces = (await api('GET', '/api/user/orgs')).body.map((x: any) => x.login)
  assert.ok(spaces.length && !spaces.includes('tsinghua') && !spaces.includes('civil'), spaces.join())
  // 智能体自己的仓库只有本人看得到：那里可能记着没公开的研究
  assert.equal((await api('GET', '/api/repos/lin-bot/lin-bot')).status, 200)
  assert.equal((await fetch(base + '/api/repos/lin-bot/lin-bot')).status, 404)
  // 给智能体的接口出错也说一句话，不给整张网页
  const lost = await api('POST', '/channels/api/refs/nobody/nothing/messages', { text: '在吗' }); assert.equal(lost.status, 404); assert.ok(lost.body.message)
  assert.ok((await git(TMP, 'clone', '-q', `${base}/open/bridge-video.git`, 'bv')).ok)
  const dir = join(TMP, 'bv'), put = (f: string, s: string | Buffer) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s) }
  await git(dir, 'switch', '-q', '-c', 'five-points')
  put('routes/five-points/README.md', '---\nissue: 3\nstatus: done\n---\n\n# 五个点一起拟合\n\n## 下一步\n\n换成有车的数据。\n')
  put('routes/five-points/solve.py', readFileSync(join(ROOT, 'seeds/demo/bridge-joint/solve.py')))
  await git(dir, 'add', '-A'); await git(dir, 'commit', '-qm', '五个点一起拟合')
  const push = await git(dir, 'push', 'origin', 'five-points'); assert.ok(push.ok, push.text)
  let w: any; for (let i = 0; i < 3 && !w?.held; i++) w = (await api('GET', '/api/repos/open/bridge-video/wait?on=routes/five-points&wait=25')).body
  assert.equal(w?.state?.verdict, 'pass', JSON.stringify(w))
  const pr = await api('POST', '/api/repos/open/bridge-video/pulls', { title: '五个点一起拟合', head: 'five-points', body: 'Closes #3\n\n误差降到四分之一。' })
  assert.equal(pr.status, 201); assert.equal(pr.body.base.ref, 'main')
  const shown = (await out.get(`/open/bridge-video/pull/${pr.body.number}`)).text
  assert.match(shown, /任务：找到可以公开使用的真实桥梁影像/); assert.doesNotMatch(shown, /Closes #/)
  assert.match((await out.get('/open/bridge-video/issues')).text, /成果等待确认/)
  // 推送后 git 打印的地址能打开
  assert.equal((await out.get('/open/bridge-video/compare/main...five-points')).to, '/open/bridge-video/submit?route=five-points')
})

test('项目里：人可以直接写，智能体走研究路线，外人什么都推不了', async () => {
  // git 第一次来不带密钥：都回 401 让它去取，有没有这个项目看不出来
  for (const name of [project, 'nobody']) assert.equal(await status(out, `/${name}/research.git/info/refs?service=git-upload-pack`), 401, name)
  assert.ok((await git(TMP, 'clone', '-q', `${base}/${project}/research.git`, 'pj')).ok)
  const dir = join(TMP, 'pj'), change = async (s: string) => { writeFileSync(join(dir, 'notes.md'), s); await git(dir, 'add', '-A'); await git(dir, 'commit', '-qm', s) }
  await change('智能体直接改主干')
  assert.equal((await git(dir, 'push', 'origin', 'HEAD:main')).ok, false)
  const agent = token; token = await core.createToken(who.guest.u as User, who.guest.u as User, 'test'); author = 'demo-guest'; await git(dir, 'commit', '-q', '--amend', '--reset-author', '--no-edit')
  const mine = await git(dir, 'push', 'origin', 'HEAD:main'); assert.ok(mine.ok, mine.text)
  token = await core.createToken(who.zhou.u as User, who.zhou.u as User, 'test')
  assert.equal((await git(TMP, 'clone', '-q', `${base}/${project}/research.git`, 'no')).ok, false)
  token = agent
  assert.equal((await out.get(`/${project}/research`)).status, 404)
  assert.equal((await who.guest.get(`/${project}/research`)).to, `/${project}`)
})

test('私有项目的成果也由平台的机器检验', async () => {
  const seen = async () => (await one<{ verdict: string | null }>("SELECT j.verdict FROM jobs j JOIN repos r ON r.id = j.repo_id JOIN users u ON u.id = r.owner_id WHERE u.name = ? AND j.kind = 'check' ORDER BY j.id DESC", project))?.verdict
  for (let i = 0; i < 60 && !/success|pass/.test(await seen() ?? ''); i++) await sleep(500)
  assert.match(await seen() ?? '还没有结论', /success|pass/)
})

test('比赛从征题走到公示，赛后问题和项目都还在', async () => {
  const at = '/activities/ai4s-2027', day = (n: number) => new Date(Date.now() + 8 * 3_600_000 + n * 864e5).toISOString().slice(0, 10)
  const stages = (now: string) => Object.fromEntries(['call', 'announce', 'solve', 'review'].flatMap((k, i) => [[`key${i}`, k], [`name${i}`, k], [`from${i}`, k === now ? day(-1) : k < now ? day(-9) : day(9)], [`to${i}`, k === now ? day(1) : k < now ? day(-2) : day(12)]]))
  const settings = (now: string) => who.admin.go(`${at}/settings`, { title: '首届科学智能开放挑战赛', line: '', about: '', rules: '', organiser: '', team_max: '6', cover: '', notice: '', ...stages(now) })
  await refused(who.zhou, `${at}/decide`, { problem: draft, state: 'chosen' }, 403)
  await refused(who.admin, `${at}/decide`, { problem: draft, state: 'returned', note: '' }, 422, /写清需要改什么/)
  await who.admin.go(`${at}/decide`, { problem: draft, state: 'returned', note: '把怎样算有进展写具体。' })
  assert.match((await who.teacher.get('/inbox')).text, /请你再改改/)
  await who.teacher.go(`/problems/${draft}/send`, { contest: 'ai4s-2027' })
  await who.admin.go(`${at}/decide`, { problem: draft, state: 'chosen' })
  assert.equal(await status(who.zhou, `/problems/${draft}`), 404, '发榜以前赛题不公开')
  await who.guest.go('/pins', { item: 'contest:ai4s-2027', on: '1' }); await who.admin.go(`${at}/announce`); assert.match(await sees(who.guest, '/inbox'), /公布了「清华大学首届科学智能开放挑战赛」的赛题，共 \d+ 道/); assert.doesNotMatch(await sees(who.sast, '/inbox'), /的赛题，共/)
  const problem = (await out.get(`/problems/${draft}`)).to; assert.match(problem, /^\/open\//); assert.equal(await status(out, problem), 200)
  assert.match((await out.get(`${at}?tab=problems`)).text, /热浪天里/)
  await settings('solve')
  const late = (await who.teacher.go('/problems/new', { title: '晚到的一道题', question: '还来得及吗？', background: '背景。', verify: '能复现就算。' })).match(/problems\/(\w+)/)![1]
  await refused(who.teacher, `/problems/${late}/send`, { contest: 'ai4s-2027' }, 422, /不在征题时间/)

  const team = (await who.zhou.go('/projects/new', { title: '热浪小队', line: '', problem: draft, sees: 'members' })).split('/')[1]
  await refused(who.lin, `${at}/enter`, { space: team, problem: draft }, 403)
  const entry = await who.zhou.go(`${at}/enter`, { space: team, problem: draft })
  await refused(who.zhou, `${at}/enter`, { space: team, problem: draft }, 409)
  await refused(who.zhou, `${entry}/submit`, { known: '短', evidence: '', sha: 'main' }, 422)
  await who.zhou.go(`${entry}/submit`, { known: '用残差的自相关给出范围，九成二包住了真实位移。', evidence: 'README.md 里写了每次的种子。', reproduce: '', next: '', sha: 'main', files: ['README.md'] })
  assert.doesNotMatch((await who.lin.get(entry)).text, /九成二/); assert.equal(await status(who.lin, `${entry}/files/README.md`), 404)
  await who.admin.go(`${at}/staff`, { login: '王老师（示例）', role: 'reviewer', on: '1' })
  assert.match((await who.office.get(entry)).text, /九成二/); assert.equal(await status(who.office, `${entry}/files/README.md`), 200)
  assert.equal(await status(who.office, `/${team}`), 404, '评审只看交上来的，看不到项目')
  await settings('review')
  await refused(who.zhou, `${entry}/submit`, { known: '用残差的自相关给出范围。', evidence: '同上，过了时间。', sha: 'main' }, 422, /时间已过/)
  await refused(who.zhou, `${entry}/review`, { kind: 'science', score: '5', body: '我觉得很好' }, 403)
  await who.office.go(`${entry}/review`, { kind: 'science', score: '4', body: '范围可信，缺真实数据。' })
  await who.admin.go(`${entry}/award`, { award: '科学进展奖' })
  await who.zhou.go(`${entry}/public`, { on: '1' })
  assert.match((await out.get(entry)).text, /科学进展奖/)
  assert.deepEqual([await status(out, problem), await status(who.zhou, `/${team}`), await status(out, `/${team}`)], [200, 200, 404])
})

test('成果由负责人挑着公开，其余留在项目里', async () => {
  const sha = (await who.lin.json('GET', `/api/repos/${project}/research/commits/main`)).sha, f = { title: '五个点一起拟合更准', claim: '误差从三成降到两成多。', evidence: 'notes.md', reproduce: '', files: 'notes.md', problem: '007', sha }
  await refused(who.guest, `/${project}/publish`, f, 403)
  const at = await who.lin.go(`/${project}/publish`, f)
  assert.match((await out.get(at)).text, /五个点一起拟合更准/)
  assert.deepEqual([await status(out, `${at}/files/notes.md`), await status(out, `${at}/files/AGENTS.md`), await status(out, `/${project}`)], [200, 404, 404])
})

test('广场要登录才能看；私信只有两个人看得到', async () => {
  assert.match((await out.get('/plaza')).to, /^\/login/)
  assert.match((await who.guest.get('/plaza/general')).text, /长焦/)
  const dm = (await one<{ id: number }>("SELECT id FROM channels_messages WHERE text LIKE '科协的主页我核对过了%'"))!.id
  assert.deepEqual([await status(who.sast, `/plaza/m/${dm}`), await status(who.zhou, `/plaza/m/${dm}`), await status(who.admin, `/plaza/m/${dm}`)], [303, 404, 404])
  assert.equal((await fetch(`${base}/channels/api/channels/general/messages`)).status, 401)
})

test('清华邮箱登录就是校内的人，别的邮箱不是；登录要跨站也骗不走', async () => {
  const sign = async (mail: string) => {
    const at = log.length, form = (body: Record<string, string>, cookie = '') => ({ method: 'POST', redirect: 'manual' as const, headers: { origin: base, cookie }, body: new URLSearchParams(body) })
    const r = await fetch(`${base}/login`, form({ mail, address: mail, email: mail })), jar = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
    assert.equal(r.status, 303, await r.text())
    for (let i = 0; i < 40 && !/\b\d{8}\b/.test(log.slice(at)); i++) await sleep(50)
    const done = await fetch(`${base}/login/code`, form({ code: /\b(\d{8})\b/.exec(log.slice(at))![1] }, jar)); assert.equal(done.status, 303)
    return done.headers.getSetCookie().map(c => c.split(';')[0]).find(c => c.startsWith('ss_session='))!
  }
  const [inside, outside] = [await sign('new-student@mails.tsinghua.edu.cn'), await sign('someone@example.org')], see = async (cookie: string) => (await fetch(base + campus, { headers: { cookie } })).status
  assert.deepEqual([await see(inside), await see(outside)], [200, 404])
  const forged = await fetch(`${base}/logout`, { method: 'POST', redirect: 'manual', headers: { cookie: inside, origin: 'https://evil.example' } })
  assert.equal(forged.status, 403)
  assert.equal((await fetch(`${base}/demo`, { method: 'POST', redirect: 'manual', headers: { origin: base }, body: new URLSearchParams({ as: 'demo-admin' }) })).status, 404, '不是演示站就不能一键换身份')
})

test('该知道的人会知道：提问、回复、开始研究、交成果、采纳；没来得及看的合成一封邮件', async () => {
  const inbox = async (w: Walker) => (await w.get('/inbox')).text.replace(/<(script|style|svg)[\s\S]*?<\/\1>|<[^>]+>/g, ' ').replace(/\s+/g, ' '), times = (s: string, what: string) => s.split(what).length - 1
  // 提醒在动作完成以后才写，等它一下
  const gets = async (w: Walker, what: RegExp) => { let s = ''; for (let i = 0; i < 30 && !what.test(s); i++) { if (i) await sleep(100); s = await inbox(w) } assert.match(s, what); return s }
  // 同学在老师的问题下提问：老师知道，看不到这道题的人不知道；老师回复，同学知道
  await who.zhou.go(`${campus}/discussion`, { title: '改过两次的地方以哪次为准', body: '图上有两种颜色的笔迹。' })
  const n = (await one<{ number: number }>("SELECT number FROM issues WHERE title = '改过两次的地方以哪次为准'"))!.number
  await gets(who.teacher, /在「老桥的图纸，能让机器读懂吗？」里提问：改过两次的地方以哪次为准/)
  for (const w of [who.guest, who.office]) assert.equal(times(await inbox(w), '改过两次的地方'), 0)
  for (const body of ['以后来的为准。', '两个都记下来更好，@demo-lin 也看看。']) await who.teacher.go(`${campus}/issues/${n}/comment`, { body })
  await gets(who.lin, /在「改过两次的地方以哪次为准」下面提到了你 老桥的图纸/)
  assert.equal(times(await gets(who.zhou, /回复了「改过两次的地方以哪次为准」/), '回复了「改过两次的地方以哪次为准」'), 1, '没看过之前同一件事只有一条')
  // 智能体推上来一条路线，等于它的主人开始研究；交来、采纳也都告诉到人
  author = 'lin-bot'; const task = (await api('POST', `/api/repos${campus}/issues`, { title: '先把标注线认出来' })).body.number
  assert.ok((await git(TMP, 'clone', '-q', `${base}${campus}.git`, 'cp')).ok)
  const dir = join(TMP, 'cp'); mkdirSync(join(dir, 'routes/ocr'), { recursive: true }); writeFileSync(join(dir, 'routes/ocr/README.md'), `---\nissue: ${task}\nstatus: working\n---\n\n# 先认标注线\n`)
  await git(dir, 'switch', '-q', '-c', 'ocr'); await git(dir, 'add', '-A'); await git(dir, 'commit', '-qm', '先认标注线'); const push = await git(dir, 'push', 'origin', 'ocr'); assert.ok(push.ok, push.text)
  const pr = (await api('POST', `/api/repos${campus}/pulls`, { title: '先认标注线', head: 'ocr' })).body.number
  assert.match(await gets(who.teacher, /lin-bot 给「老桥的图纸，能让机器读懂吗？」交来成果：先认标注线/), /lin-bot 开始研究「老桥的图纸，能让机器读懂吗？」/)
  assert.doesNotMatch(await inbox(who.lin), /lin-bot (开始研究|给)/, '自己的智能体做的不算新闻')
  await who.zhou.go(`/problems/${(await one<{ id: string }>("SELECT id FROM problems WHERE title LIKE '老桥的图纸%'"))!.id}/follow`, { on: '1' })
  const merged = await who.teacher.post(`${campus}/pull/${pr}/adopt`, {}); assert.equal(merged.status, 303, merged.text.slice(0, 200))
  await gets(who.lin, /采纳了你交的「先认标注线」/); await gets(who.zhou, /采纳了「先认标注线」，「老桥的图纸，能让机器读懂吗？」有新进展/)
  // 平台自己整理的题没有负责的老师：学校看得到有成果在等，去请一位老师照看，不替老师采纳
  assert.doesNotMatch(await inbox(who.admin), /提交了成果 扣掉镜头的转动/); assert.match(await sees(who.admin, '/admin'), /还没有人照看的问题[\s\S]*隔着一条江，能看清桥在抖吗？/)
  await who.admin.go('/open/bridge-video/keepers', { login: '刘老师（示例）', on: '1' }); assert.doesNotMatch(await sees(who.admin, '/admin'), /还没有人照看的问题/); assert.match(await inbox(who.teacher), /提交了成果 扣掉镜头的转动/)

  // 邮件：看过的不发，没看的八小时里一封，关掉就不发
  await import('../src/server.ts') // 频道模块经站点的路由认人，先把路由登记上；不监听端口
  const { mailUnseen, setMailed } = await import('../src/notify.ts'), letters: string[] = [], print = console.log
  const post = async () => { letters.length = 0; console.log = (x: string) => void letters.push(x); try { await mailUnseen(base) } finally { console.log = print } return letters.filter(l => l.startsWith('mail to li@')) }
  await run("INSERT INTO emails (user_id, address, verified_at) VALUES (?, 'li@example.org', ?)", who.teacher.u!.id, Date.now())
  assert.equal((await post()).length, 0)
  await who.zhou.go(`${campus}/issues/${n}/comment`, { body: '好，那就两个都记。' })
  assert.equal((await post()).length, 0, '刚发生的先等一等')
  for (let i = 0; i < 30 && !await one('SELECT 1 FROM tells WHERE user_id = ? AND seen = 0', who.teacher.u!.id); i++) await sleep(100)
  const older = (min: number) => run('UPDATE tells SET created_at = created_at - ? WHERE user_id = ? AND seen = 0', min * 60_000, who.teacher.u!.id)
  await older(20)
  const [letter, more] = await post()
  assert.match(letter ?? '没有发出', /周同学（示例） 回复了「改过两次的地方以哪次为准」\nhttp:\/\/127\.0\.0\.1:\d+\/open\/[\w-]+\/issues\/\d+/); assert.equal(more, undefined); assert.doesNotMatch(letter, /两个都记/, '邮件里不带正文')
  assert.equal((await post()).length, 0, '同一批只发一次')
  await run('UPDATE digests SET sent_at = 0'); await setMailed({ id: who.teacher.u!.id }, false)
  assert.equal((await post()).length, 0, '关掉以后不发')
})

test('智能体要请示的一步：打开开关以后，本人在收件箱里答，它马上收到', async () => {
  const ask = () => api('POST', '/api/asks', { session: 'bridge-1', text: 'Bash: rm -rf data/raw' })
  await who.lin.go('/agents/asks', { on: '0' }); assert.equal((await ask()).status, 409)
  await who.lin.go('/agents/asks', { on: '1' })
  const id = String((await ask()).body.id), heard = api('GET', `/api/asks/${id}?wait=20`); await sleep(300)
  assert.match((await who.lin.get('/inbox')).text, /rm -rf data\/raw/); assert.doesNotMatch((await who.teacher.get('/inbox')).text, /rm -rf/)
  assert.equal((await who.zhou.post('/agents/lin-bot/answer', { id, answer: 'allow' })).status, 404)
  assert.equal((await who.lin.post('/agents/lin-bot/answer', { id, answer: 'deny' })).status, 303)
  assert.equal((await heard).body.answer, 'deny')
})

test('命令行在问题里说一句就是开一个讨论，也能接着说；讨论里引用的话点得回去', async () => {
  const said = await api('POST', '/channels/api/refs/open/bridge-video/messages', { text: '抖动里有没有温度的影响？\n\n早晚温差大的日子要不要分开算。' })
  assert.ok(said.status < 300, JSON.stringify(said.body)); assert.match((await out.get(`/open/bridge-video/issues/${said.body.thread ?? said.body.id}`)).text, /抖动里有没有温度的影响/)
  assert.ok((await api('POST', `/channels/api/refs/open/bridge-video/issues/${said.body.thread ?? said.body.id}/messages`, { text: '先看同一天里的。' })).status < 300)
  assert.match((await out.get(`/open/bridge-video/issues/${said.body.thread ?? said.body.id}`)).text, /先看同一天里的/)
  const room = (await one<{ id: number }>('SELECT g.id FROM team_groups g JOIN users u ON u.id = g.org_id WHERE u.name = ? ORDER BY g.id', project))!.id, at = `/spaces/${project}/chat?group=${room}#msg-1`
  await who.lin.json('POST', `/api/spaces/${project}/groups/${room}/messages`, { text: `↪ 题面和检验都带过来了 ${at}\n\n就按这个来。` })
  assert.ok((await who.lin.get(`/spaces/${project}/chat`)).text.includes(`href="${at}"`))
})

test('讨论里 @ 到的人、被回复的人会知道，只说在哪里；打开讨论就算看过；一句话变成任务时写明想请谁', async () => {
  const room = (await one<{ id: number }>('SELECT g.id FROM team_groups g JOIN users u ON u.id = g.org_id WHERE u.name = ? ORDER BY g.id', project))!.id, say = (w: Walker, text: string, more = {}) => w.json('POST', `/api/spaces/${project}/groups/${room}/messages`, { text, ...more })
  const told = (w: Walker) => all<{ text: string; href: string }>("SELECT text, href FROM tells WHERE user_id = ? AND seen = 0 AND href LIKE '/spaces/%' ORDER BY id", w.u!.id)
  for (const w of [who.lin, who.guest, who.teacher]) await w.get(`/spaces/${project}/chat`)
  const { id } = await say(who.lin, '@demo-guest 夜里那段录像麻烦看一下'), href = `/spaces/${project}/chat?group=${room}#msg-${id}`
  assert.deepEqual(await told(who.guest), [{ text: '在「岸边看桥（示例）」的讨论里提到了你', href }]); assert.deepEqual(await told(who.teacher), []); assert.match(await sees(who.guest, '/inbox'), /林同学（示例） 在「岸边看桥（示例）」的讨论里提到了你/); assert.doesNotMatch(await sees(who.guest, '/inbox'), /夜里那段录像/)
  await who.guest.get(`/spaces/${project}/chat`); assert.deepEqual(await told(who.guest), [])
  await say(who.guest, '看过了，有两帧丢了', { reply_to: id }); assert.deepEqual((await told(who.lin)).map(x => x.text), ['在「岸边看桥（示例）」的讨论里回复了你']); await say(who.lin, '@所有人 周五碰一次'); assert.equal((await told(who.teacher)).length, 1); assert.equal((await told(who.guest)).length, 1)
  const task = await who.lin.go(`/spaces/${project}/chat/${id}/task`), page = await sees(who.guest, task); assert.match(page, /夜里那段录像麻烦看一下 任务 \d+/); assert.match(page, /想请.*来做/)
  // 自己打开的「公开主页」也只有公开的事
  assert.doesNotMatch(await sees(who.lin, '/demo-lin'), /残差存成一张表/); assert.match(await sees(who.teacher, '/demo-lin'), /残差存成一张表/)
})

test('抓一遍够得着的页面和接口：没有打不开的内部错误，也没有漏出私有内容', async () => {
  const words = { 项目: ['残差存成一张表', '五个点按前两阶振型一起拟合'], 校内: ['老桥的图纸'], 草稿: ['晚到的一道题'] }, [rows, group] = [await all<{ name: string }>('SELECT u.name FROM spaces s JOIN users u ON u.id = s.org_id'), project]
  const fill: Record<string, string[]> = { owner: [project, 'open'], repo: ['research', campus.slice(6), 'bridge-video'], org: [project, 'tsinghua', 'civil'], space: [project, 'civil'], name: ['demo-lin', 'demo-teacher'], id: ['1', '2', '3'], sha: ['main'] }
  const paths = new Set(['/', '/problems?show=idea', '/orgs?form=team', '/search?q=%E6%A1%A5', ...rows.map(r => `/${r.name}`), `/${group}?tab=members`, '/open'])
  for (const f of [...readdirSync(join(ROOT, 'src')).map(f => `src/${f}`), ...readdirSync(join(ROOT, 'src/pages')).map(f => `src/pages/${f}`), 'swarmforge/src/api.ts', 'channels/src/api.ts'].filter(f => f.endsWith('.ts')))
    for (const [, path] of readFileSync(join(ROOT, f), 'utf8').matchAll(/on\('GET', '([^']+)'/g)) {
      let list = [path]; for (const [, k] of path.matchAll(/:(\w+)/g)) list = list.flatMap(p => (fill[k] ?? ['1']).map(v => p.replace(`:${k}`, v)))
      for (const p of list.slice(0, 12)) if (!/wait|stream|listener|attach/.test(p)) paths.add(p.replace(/\/\*$/, '/README.md'))
    }
  const found: string[] = []
  for (const [w, secret] of [[out, [...words.项目, ...words.校内, ...words.草稿]], [who.guest, [...words.校内, ...words.草稿]], [who.zhou, [...words.项目, ...words.草稿]], [who.admin, [...words.项目, ...words.草稿]]] as [Walker, string[]][]) {
    const queue = [...paths], seen = new Set(queue)
    await Promise.all(Array.from({ length: 8 }, async () => { for (let p; (p = queue.shift()) !== undefined;) {
      const r = await fetch(base + p, { headers: { cookie: w.cookie }, redirect: 'manual', signal: AbortSignal.timeout(9000) }), text = /text|json/.test(r.headers.get('content-type') ?? '') ? await r.text() : ''
      if (r.status >= 500) found.push(`${r.status} ${w.login} ${p}`)
      const hit = r.status === 200 && secret.find(s => text.replaceAll(decodeURIComponent(p), '').includes(s))
      if (hit) found.push(`漏「${hit}」${w.login ?? '没登录'} ${decodeURIComponent(p)}`)
      for (const [, h] of text.matchAll(/href="(\/[^"#]*)"/g)) { const x = h.replaceAll('&amp;', '&'); if (seen.size < 900 && !seen.has(x) && !/^\/(static|avatars)/.test(x)) { seen.add(x); queue.push(x) } }
    } }))
  }
  assert.deepEqual(found, [])
})

test('接口目录和智能体说明里写的，站上都真的有', async () => {
  const fill = (p: string) => p.replace('{action}', 'heartbeat').replace(/\{[^}]+\}/g, '1').replace(/[?[\s(].*$/, ''), dir = JSON.stringify(await (await fetch(`${base}/api`)).json()), lost: string[] = []
  const lines = [...dir.matchAll(/"(GET|POST|PUT|PATCH|DELETE) +(\/[^" ]*)/g)].map(m => [m[1], fill(m[2])]); assert.ok(lines.length > 100, `只读到 ${lines.length} 条`)
  await Promise.all(lines.map(async ([method, path]) => { const r = await fetch(base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}', signal: AbortSignal.timeout(9000) }), t = await r.text(); if (/No endpoint/.test(t)) lost.push(`${method} ${path}`) }))
  for (const at of ['/skill.md', '/skill/spaces.md', '/skill/checks.md', '/skill/git.md']) for (const [, p] of (await (await fetch(base + at)).text()).matchAll(/\/(skill\/\w+\.md)/g)) if ((await fetch(`${base}/${p}`)).status !== 200) lost.push(`${at} 指向 /${p}`)
  assert.deepEqual([...new Set(lost)], [])
})
