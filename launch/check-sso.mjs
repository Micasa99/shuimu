// 右上角的登录，在页面上走一遍：从首页去回到首页，写到一半去回到写的地方，能带的先填好，没登录时交的记到名下、能取消，替别人交，换设备找回，公用的电脑，退出，登录不成。
// 手机和电脑一起。node launch/check-sso.mjs [名字里的字]      自己起站，登录站是本机假的，碰不到正式站。SHOTS=目录 就留图，WK=1 换成 iPhone 的浏览器内核
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
process.env.SSO_KEY = 'ab'.repeat(32)
const { seal } = await import('./sso.ts'), port = 20000 + Math.floor(Math.random() * 3000) * 10, dirs = [], kids = [], TITLE = '隔着一条江，能看清桥在抖吗？', only = process.argv[2]
// 假的登录站：一张等着点的页面。p.who 定这个人登录以后怎样；went 数被送来几次
const people = {}, idp = createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), who = people[/Walk\/(\w+)/.exec(q.headers['user-agent'] ?? '')?.[1]]
  if (!who) return r.writeHead(307, { location: 'https://id.tsinghua.edu.cn/' }).end()                         // 征题站自己来问还在不在
  const s = new URL(u.searchParams.get('returnTo'), u).searchParams.get('state'), back = `${who.site}sso/back?p=${who.bad ? 'x' : seal({ id: who.id, name: who.name ?? '林知远', ...who.more }, s)}`; who.went++
  if (who.hold) r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>学校登录页</title><a id="ok" href="${back.replace(/&/g, '&amp;')}">登录</a>`); else r.writeHead(303, { location: back }).end()
}); await new Promise(r => idp.listen(port + 9, '127.0.0.1', r))
async function site(n, env, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sso-page-')); dirs.push(dir); for (const f in files) writeFileSync(join(dir, f), files[f])
  const s = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: port + n, DATA_DIR: dir, SSO_KEY: process.env.SSO_KEY, SSO_ON: '1', SSO_AT: `http://127.0.0.1:${port + 9}`, ...env } }); kids.push(s)
  await new Promise((ok, no) => { s.stdout.once('data', ok); s.stderr.once('data', d => no(Error(d))) }); return `http://127.0.0.1:${port + n}/challenge/`
}
const [full, dead, shut, off] = await Promise.all([site(0, {}), site(1, { SSO_AT: 'http://127.0.0.1:1' }), site(2, {}, { 'pause.txt': '正在处理，十点恢复。' }), site(3, { SSO_KEY: '', SSO_ON: '' })])
const b = await (process.env.WK ? webkit.launch() : chromium.launch({ args: ['--use-mock-keychain', '--password-store=basic', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })), PHONE = { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, WIDE = { viewport: { width: 1440, height: 900 } }
let n = 0
async function person(o, at, path = '', store = {}) {
  const k = ++n, tag = 'P' + k, p = await (await b.newContext({ ...o, locale: 'zh-CN', userAgent: `Mozilla/5.0 (iPhone) Walk/${tag}` })).newPage(); people[tag] = p.who = { site: at, id: '2024' + String(100000 + k), went: 0 }; p.wrong = []; p.setDefaultTimeout(9000); p.on('pageerror', e => /Importing a module script failed/.test(e.message) || p.wrong.push(e.message))   // Safari：跳走时没下完的脚本
  await p.addInitScript(x => { if (!sessionStorage.seeded) { sessionStorage.seeded = 1; for (const k in x) localStorage.setItem('challenge:' + k, JSON.stringify(x[k])) } }, store); await p.goto(at + path); return p
}
const shot = (p, name) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }), calm = (p, ms = 700) => p.waitForTimeout(ms), end = async p => { assert.deepEqual(p.wrong, []); await p.context().close() }
const press = p => p.locator('.hero .primary').click(), step = (p, s) => p.waitForSelector(`.w[open][data-step=${s}]`), says = (p, t) => p.waitForSelector(`#notice:has-text("${t}")`), shutUp = async p => { await p.locator('.w-x').click(); await p.waitForSelector('.w:not([open])', { state: 'attached' }); await calm(p, 250) }
const corner = p => p.locator('.w[open] .w-top [data-me], body:not(.writing) .mast [data-me]'), card = p => p.locator('.who-card'), login = async p => { await corner(p).click(); await card(p).locator('.primary').click() }, shutCard = async p => { await p.keyboard.press('Escape'); await card(p).waitFor({ state: 'detached' }) }
const field = (p, k) => p.inputValue('#f-' + k), role = p => p.evaluate(() => document.querySelector('.step[data-key=who] .picks input:checked')?.value ?? ''), line = p => p.innerText('.step[data-key=who] .sso'), mine = p => p.evaluate(() => JSON.parse(localStorage['challenge:mine'] || '[]').length), closedUp = p => p.evaluate(() => !document.querySelector('#w').open)
const toWho = async p => { await p.fill('#f-title', TITLE); await p.locator('.next').click(); await step(p, 'who'); await calm(p) }
// 不登录，把一道题先记下
const plain = async (p, contact = '林知远', title = TITLE) => { await press(p); await step(p, 'ask'); await p.fill('#f-title', title); await p.locator('.next').click(); await step(p, 'who'); await p.fill('#f-contact', contact); await p.click('.picks label:has([value=研究生])'); await p.fill('#f-department', '土木工程系'); await p.fill('#f-email', 'lin24'); await p.check('#agree'); await p.locator('.next').click(); await step(p, 'hard'); await shutUp(p) }
const walks = {
  async 从首页登录_回到首页_不打开写题([o, name]) {
    const p = await person(o, full, '007?s=p'); assert.equal(await corner(p).innerText(), '登录'); await calm(p, 900); await corner(p).click(); assert.match(await card(p).innerText(), /换一台设备，也找得回你交过的题[\s\S]*不登录也能写、能交/); await calm(p, 300); await shot(p, `${name}-1-首页点开登录`)
    p.who.hold = true; await card(p).locator('.primary').click(); await p.waitForURL(u => u.pathname.startsWith('/api/auth/tsinghua/start')); await p.click('#ok'); await says(p, '林知远，登录好了'); assert.ok(await closedUp(p), '从首页去的，回来还在首页'); assert.match(p.url(), /\/challenge\/007\?s=p$/)
    assert.equal(await corner(p).innerText(), '林知远'); await corner(p).click(); assert.match(await card(p).innerText(), /林知远[\s\S]*已用清华统一身份认证登录[\s\S]*身份、院系、清华邮箱还没有。写题时填一次，以后替你填好[\s\S]*退出登录/); await calm(p, 300); await shot(p, `${name}-2-登录以后点开`); await shutCard(p)
    await press(p); await step(p, 'ask'); await toWho(p); assert.equal(await field(p, 'contact'), '林知远'); assert.match(await line(p), /林知远，已登录，姓名替你填好了。身份、清华邮箱请自己填。/); await shot(p, `${name}-3-怎么联系你已登录`)
    await p.click('.picks label:has([value=研究生])'); await p.fill('#f-email', 'lin24'); await p.check('#agree'); await p.locator('.next').click(); await step(p, 'hard'); await shot(p, `${name}-4-说清楚那几步`); await shutUp(p)
    await corner(p).click(); assert.match(await card(p).innerText(), /研究生[\s\S]*土木工程系[\s\S]*lin24@mails.tsinghua.edu.cn[\s\S]*你的题　1 道/); await calm(p, 300); await shot(p, `${name}-5-信息都有了`); await card(p).locator('.who-mine').click(); await step(p, 'hard'); await end(p)
  },
  async 点写题不跳登录_写到一半去登录_回到写的地方([o, name]) {
    const p = await person(o, full); await press(p); await step(p, 'ask'); assert.equal(p.who.went, 0); await p.fill('#f-title', TITLE); await calm(p, 400); await corner(p).click(); await calm(p, 300); await shot(p, `${name}-6-写第一句时点开登录`); await p.keyboard.press('Escape'); await card(p).waitFor({ state: 'detached' }); assert.ok(!await closedUp(p), 'Esc 先收小卡，不收面板')
    await login(p); await says(p, '登录好了'); await step(p, 'ask'); assert.equal(await field(p, 'title'), TITLE); assert.equal(await corner(p).innerText(), '林知远'); await p.locator('.next').click(); await step(p, 'who'); assert.equal(await field(p, 'contact'), '林知远'); await end(p)
  },
  async 怎么联系你那一行_很轻_填过的都还在([o, name]) {
    const p = await person(o, full); await press(p); await step(p, 'ask'); await toWho(p); assert.equal(await line(p), '登录，自动填好'); await shot(p, `${name}-7-怎么联系你没登录`); await p.fill('#f-phone', '13900000000'); await p.click('.picks label:has([value=教师])')
    await p.locator('.sso .link').click(); await says(p, '登录好了'); await step(p, 'who'); assert.deepEqual([await field(p, 'title'), await field(p, 'phone'), await role(p), await field(p, 'contact')], [TITLE, '13900000000', '教师', '林知远']); await end(p)
  },
  async 对方给得全_四栏都填好_院系不以海报为准([o]) {
    const p = await person(o, full, '007'); p.who.more = { department: '清华大学计算机科学与技术系', email: 'lin24@mails.tsinghua.edu.cn', kind: '博士研究生' }; await press(p); await step(p, 'ask'); await toWho(p); await p.locator('.sso .link').click(); await says(p, '登录好了'); await step(p, 'who')
    assert.deepEqual([await field(p, 'contact'), await role(p), await field(p, 'department'), await field(p, 'email')], ['林知远', '研究生', '计算机科学与技术系', 'lin24']); assert.match(await line(p), /姓名、身份、院系、清华邮箱替你填好了。不对就改。/); assert.doesNotMatch(await line(p), /请自己填/); await end(p)
  },
  async 没登录时交的_同名记到名下_能取消_换设备找得回([o, name]) {
    const p = await person(o, full); await plain(p); await login(p); await says(p, '也记到你名下了'); const no = await p.evaluate(() => JSON.parse(localStorage['challenge:mine'])[0].no); await corner(p).click(); assert.match(await card(p).innerText(), new RegExp(`这台设备上的第\\s${no}\\s题也记到你名下了。\\s*取消`)); await calm(p, 300); await shot(p, `${name}-8-记到名下`)
    await card(p).locator('.link:has-text("取消")').click(); await card(p).locator('.link:has-text("也记到我名下")').waitFor(); const q = await person(o, full); q.who.id = p.who.id; await login(q); await says(q, '登录好了'); assert.equal(await mine(q), 0, '取消了，别处就找不到')
    await card(p).locator('.link:has-text("也记到我名下")').click(); await card(p).locator('.link:has-text("取消")').waitFor(); await corner(q).click(); await card(q).locator('.who-out .link').click(); await says(q, '已经退出'); await login(q); await says(q, '你在别处交过的 1 道题也找回来了'); assert.equal(await mine(q), 1); await end(q); await end(p)
  },
  async 名字对不上的不自动记([o]) { const p = await person(o, full); await plain(p, '王老师'); await login(p); await says(p, '登录好了'); assert.doesNotMatch(await p.innerText('#notice'), /名下/); await corner(p).click(); assert.match(await card(p).innerText(), /这台设备上还有第\s\d+\s题，不在你名下。\s*也记到我名下/); await end(p) },
  async 退出_题和联系方式都收走([o, name]) {
    const p = await person(o, full); await login(p); await says(p, '登录好了'); await plain(p); assert.equal(await mine(p), 1); await corner(p).click(); await card(p).locator('.who-out .link').click(); await says(p, '记在你名下的题从这台设备上收走了，登录就回来'); assert.equal(await mine(p), 0); assert.equal(await corner(p).innerText(), '登录'); assert.equal(await p.evaluate(() => localStorage['challenge:me'] ?? null), null); assert.match(await p.innerText('.hero .primary'), /写下你的问题/)
    await press(p); await step(p, 'ask'); await toWho(p); assert.deepEqual([await field(p, 'contact'), await field(p, 'email')], ['', '']); await shutUp(p); await login(p); await says(p, '你在别处交过的 1 道题也找回来了'); await end(p)
  },
  async 公用的电脑_上一个人没退出([o]) {
    // 上一个人登录过、交过题、又写了一半；十二小时过去，登录自己过期了
    const p = await person(o, full); await login(p); await says(p, '登录好了'); await plain(p); await p.evaluate(() => { localStorage['challenge:draft'] = JSON.stringify({ idem: 'walk-walk-walk-half', form: { ...JSON.parse(localStorage['challenge:me']), phone: '13800000000', title: '写了一半的话' }, at: 'who', u: '' }) }); await p.context().clearCookies(); await p.reload(); assert.equal(await corner(p).innerText(), '登录')
    p.who.id = '2024999' + p.who.id.slice(-3); p.who.name = '周其他'; await login(p); await says(p, '周其他，登录好了'); assert.equal(await mine(p), 0, '上一个人的题不留给他'); assert.ok(await p.evaluate(() => { const [n, k] = ['#notice', '.peek'].map(s => document.querySelector(s).getBoundingClientRect()); return !n.width || n.bottom <= k.top || n.top >= k.bottom || n.right <= k.left || n.left >= k.right }), '提示条压着「接着写」'); await p.locator('.peek').click(); await step(p, 'who')
    assert.deepEqual([await field(p, 'title'), await field(p, 'contact'), await field(p, 'email'), await field(p, 'phone'), await role(p)], ['写了一半的话', '周其他', '', '', '']); await end(p)
  },
  async 到登录页又退回来([o]) {
    const p = await person(o, full); p.who.hold = true; await login(p); await p.waitForURL(u => u.pathname.startsWith('/api/auth')); await p.goBack(); await calm(p); assert.ok(await closedUp(p), '从首页去的，退回来还在首页')
    await press(p); await step(p, 'ask'); await toWho(p); await p.fill('#f-contact', '林知远'); await p.fill('#f-phone', '13900000000'); await p.locator('.sso .link').click(); await p.waitForURL(u => u.pathname.startsWith('/api/auth')); await p.goBack(); await step(p, 'who'); assert.deepEqual([await field(p, 'title'), await field(p, 'contact'), await field(p, 'phone')], [TITLE, '林知远', '13900000000'], '写的都还在'); await end(p)
  },
  async 没登录成_连不上([o]) {
    const p = await person(o, full); p.who.bad = true; await login(p); await says(p, '没有登录成功。不登录也能写、能交'); assert.ok(await closedUp(p)); await press(p); await step(p, 'ask'); await toWho(p); await p.locator('.sso .link').click(); await says(p, '没有登录成功'); await step(p, 'who'); assert.equal(await field(p, 'title'), TITLE); await end(p)
    const q = await person(o, dead); await login(q); await says(q, '清华登录现在连不上'); await end(q)
  },
  async 替别人交_登录的人记成代交人([o, name]) {
    const p = await person(o, full); p.who.more = { department: '土木工程系', email: 'mishu@tsinghua.edu.cn' }; await login(p); await says(p, '登录好了'); await press(p); await step(p, 'ask'); await toWho(p); await p.locator('.sso .link:has-text("替别人交")').click(); await calm(p, 300)
    assert.deepEqual([await field(p, 'contact'), await field(p, 'email'), await field(p, 'department'), await field(p, 'agent')], ['', '', '', '林知远 mishu@tsinghua.edu.cn']); assert.match(await line(p), /林知远，已登录，记作代交人。下面填出题人。/); assert.ok(await p.isVisible('#f-agent'), '代交人那栏看得见'); await shot(p, `${name}-9-替别人交`)
    await p.fill('#f-contact', '王老师'); await p.click('.picks label:has([value=教师])'); await p.fill('#f-department', '土木工程系'); await p.fill('#f-email', 'wang'); await p.check('#agree'); await p.locator('.next').click(); await step(p, 'hard')
    const x = await p.evaluate(async () => { const m = JSON.parse(localStorage['challenge:mine']).at(-1); return fetch('api/entry', { headers: { 'x-key': m.key } }).then(r => r.json()) }); assert.deepEqual([x.form.contact, x.form.email, x.form.agent, x.sso], ['王老师', 'wang@tsinghua.edu.cn', '林知远 mishu@tsinghua.edu.cn', true])
    await shutUp(p); await corner(p).click(); assert.match(await card(p).innerText(), /林知远[\s\S]*mishu@tsinghua.edu.cn/, '小卡里是登录的人自己的信息，不是老师的'); await end(p)
  },
  async 改着交过的题去登录_回到那道题([o]) { const p = await person(o, full); await plain(p); await press(p); await step(p, 'hard'); await p.fill('#f-problem', '风一大桥面就抖。'); await calm(p, 500); await p.evaluate(() => import(document.querySelector('script[type=module]').src.replace('main.js', 'me.js')).then(m => { m.signIn() })); await says(p, '登录好了'); await p.waitForSelector('.w[open]'); assert.equal(await p.inputValue('#f-problem'), '风一大桥面就抖。'); await end(p) },
  async 交完题告诉他登录的好处([o, name]) { const p = await person(o, full); await plain(p); const no = await p.evaluate(() => JSON.parse(localStorage['challenge:mine'])[0].no); await p.evaluate(() => import(document.querySelector('script[type=module]').src.replace('main.js', 'write.js')).then(async m => { const x = await (await fetch('api/entry', { headers: { 'x-key': JSON.parse(localStorage['challenge:mine'])[0].key } })).json(); m.remember(x); m.list() })); await step(p, 'hard'); await p.locator('.prev').click().catch(() => {}); await p.waitForSelector('.w[data-view=card]'); const l = p.locator('.line:has-text("以后就不用记链接")'); await l.scrollIntoViewIfNeeded(); await shot(p, `${name}-11-交完题`); await l.locator('.link:text-is("登录")').click(); await says(p, '也记到你名下了'); assert.equal(await p.evaluate(() => JSON.parse(localStorage['challenge:mine'])[0].sso), true); assert.ok(no); await end(p) },
  async 窄手机_超长的名字_页眉不挤([o, name]) {
    if (name === '电脑') return
    for (const width of [320, 360, 390]) { const p = await person({ ...o, viewport: { width, height: 640 } }, full); p.who.name = '阿卜杜拉·买买提·艾合买提江'; await login(p); await says(p, '登录好了'); await plain(p); const row = () => p.evaluate(() => ['.mast .home', '[data-meet]', '.mast .mine', '[data-me]'].map(s => document.querySelector(s).getBoundingClientRect()).filter(r => r.width).map(r => [Math.round(r.left), Math.round(r.right), Math.round(r.height)])), fits = x => x.every((r, i) => r[1] <= width - 8 && r[2] <= 48 && (!i || x[i - 1][1] + 8 <= r[0])); const signed = await row(); assert.ok(signed.length === 3 && fits(signed), `${width} 登录后：${signed.join(' ')}`); await corner(p).click(); const r = await card(p).boundingBox(); assert.ok(r.x >= 0 && r.x + r.width <= width, `${width} 小卡出了画面`); await calm(p, 300); await shot(p, `${name}-12-窄${width}`); await end(p); const q = await person({ ...o, viewport: { width, height: 640 } }, full); await plain(q); const x = await q.evaluate(() => ['.mast .home', '[data-meet]', '.mast .mine', '[data-me]'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)] })); assert.ok(fits(x), `${width} 没登录、有题：${x.join(' ')}`); await end(q) }
  },
  async 找回([o, name]) { const p = await person(o, full); await p.locator('[data-find]').scrollIntoViewIfNeeded(); await calm(p, 1500); await p.locator('[data-find]').click(); await p.waitForSelector('.w[open] .finding .soft'); await calm(p, 400); await shot(p, `${name}-10-找回`); await p.locator('.finding .soft').click(); await says(p, '登录好了'); await p.waitForSelector('.w[data-view=list]:has-text("你名下还没有题")'); await end(p) },
  async 认不出是谁_停收_没开登录([o]) {
    const p = await person(o, full, '#in=ok'); await says(p, '没有登录成功'); assert.equal(p.who.went, 0, '不会来回打转'); await end(p)
    const q = await person(o, shut); await press(q); await says(q, '十点恢复'); await end(q)
    const r = await person(o, off); assert.equal(await r.locator('[data-me]:visible').count(), 0); await press(r); await step(r, 'ask'); await toWho(r); assert.ok(!await r.isVisible('.sso')); await end(r)
  }
}
let bad = 0
const jobs = Object.entries(walks).filter(([k]) => !only || k.includes(only)).flatMap(([what, f]) => [[PHONE, '手机'], [WIDE, '电脑']].map(v => () => f(v).then(() => console.log('走通', v[1], what), e => { bad++; console.log('没走通', v[1], what, '\n   ', String(e.stack).split('\n').filter(x => !/node:internal/.test(x)).slice(0, 7).join('\n    ')) })))
try { await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift());) await j() })) } finally { await b.close(); idp.close(); idp.closeAllConnections(); kids.forEach(k => k.kill()); await new Promise(r => setTimeout(r, 300)); dirs.forEach(d => rmSync(d, { recursive: true, force: true })) }
console.log(bad ? `${bad} 项没走通` : '都走通了'); process.exitCode = bad ? 1 : 0
