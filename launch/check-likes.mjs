// 点赞、排行榜、纪念品、问题广场的走查，电脑和手机一起：node launch/check-likes.mjs [名字]     WK=1 换 Safari 的内核
// 自己起站、用临时目录，放几道假题和假赞，走完就删；不碰别的站
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium, webkit } from 'playwright'

const dir = mkdtempSync(join(tmpdir(), 'likes-')), port = 21000 + Math.floor(Math.random() * 9000), at = n => `http://127.0.0.1:${port + n}/challenge/`, only = process.argv[2]
const start = (n, extra = {}) => new Promise((ok, no) => { const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')], { env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port + n), DATA_DIR: join(dir, String(n)), DESK_KEYS: '走查:desk-key-for-test', SHOW: '1', ...extra } }); let said = ''; for (const s of [c.stdout, c.stderr]) s.on('data', d => { said += d; if (/征题站/.test(said)) ok(c) }); c.on('exit', () => no(Error(said))) })
const kids = await Promise.all([start(0), start(1, { GIFTS: '0' })])
/* ---------- 放题、放赞 ---------- */
const LONG = '在没有任何标注、只有一台普通手机拍下来的三十秒视频里，能不能分辨出一座建成四十年的老桥，是在正常地晃，还是已经开始出问题了？'
const keys = [], TITLES = ['为什么同一批钙钛矿电池，放到夏天衰减快三倍？', '一片叶子被咬了一口，隔壁那棵怎么知道的？', LONG, '电梯里的人为什么总往四个角站？'], nos = []
const post = async (path, body, head = {}) => { const r = await fetch(at(0) + path, { method: 'POST', headers: { 'content-type': 'application/json', ...head }, body: JSON.stringify(body) }); return [await r.json(), r] }
const cookie = (await post('api/desk/login', { key: 'desk-key-for-test' }))[1].headers.get('set-cookie').split(';')[0]
for (const [i, title] of TITLES.entries()) { const [v] = await post('api/entry', { idem: 'check-likes-idem-' + i, agree: true, open: true, form: { title, contact: '林知远', role: '研究生', department: ['材料学院', '生命科学学院', '土木工程系', '心理系'][i], email: `check${i}@mails.tsinghua.edu.cn`, problem: '第一段说背景。\n\n第二段说最难的地方。', domain: '老化、寿命', tried: '试过两种办法。', compute: ['GPU'], goal: '误差不到一成。', method: '和传感器读数比。', verify: ['实测或实验'], open: '不公开姓名', naming: '不申请', archive: '不同意' } }); nos.push(v.no); keys.push(v.key); assert.equal((await post('api/desk/open', { no: v.no, on: true }, { cookie }))[1].status, 200) }
const db = new DatabaseSync(join(dir, '0/challenge.db')), put = (table, col, key, k) => { for (let i = 0; i < k; i++) db.prepare(`INSERT INTO ${table}(${col}, who, net, at) VALUES (?, ?, ?, ?)`).run(key, 'w' + i, 'n' + i, Date.now()) }
// 最后一道配过插图：有自己的图，才说得上换
db.prepare(`INSERT INTO art(no, title, state, next_at, made_at, done_at) VALUES (?, ?, 'ready', ?, ?, ?)`).run(nos[3], TITLES[3], Date.now() - 6e4, Date.now() - 6e4, Date.now()); mkdirSync(join(dir, '0/art'), { recursive: true }); copyFileSync(join(import.meta.dirname, 'page/a/p-013.webp'), join(dir, '0/art', String(db.prepare('SELECT MAX(id) AS id FROM art').get().id)))
for (const [i, k] of [9, 9, 4, 0].entries()) put('likes', 'no', nos[i], k); for (const [n, k] of [['007', 12], ['062', 5], ['013', 5]]) put('unit_likes', 'n', n, k)

const wk = !!process.env.WK, browser = await (wk ? webkit : chromium).launch(wk ? {} : { args: ['--use-mock-keychain', '--password-store=basic', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] })
const open = async (path = '', [w, h] = [1440, 900], { n = 0, ...more } = {}) => { const phone = w < 761, c = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone && !wk, locale: 'zh-CN', ...more }), p = await c.newPage(); p.bad = []; p.setDefaultTimeout(9000); p.on('pageerror', e => p.bad.push(e.message)); p.on('response', r => { if (r.status() >= 400) p.bad.push(r.status() + ' ' + r.url()) }); await p.goto(at(n) + path); return p }
const done = async p => { assert.deepEqual(p.bad, []); await p.context().close() }, nap = (p, t = 350) => p.waitForTimeout(t), wide = p => p.evaluate(() => document.documentElement.scrollWidth - innerWidth), PHONE = [390, 664]
const to = async (p, sel) => { await p.waitForSelector(sel, { state: 'attached' }); await p.evaluate(() => document.querySelector('#path').scrollIntoView()); await p.waitForFunction(() => document.querySelector('.film').offsetHeight > 300);      // 赛制那段走近了才长出来，会把下面的往下推：先等它长完
  for (let i = 0; i < 3; i++) { await p.evaluate(s => { const e = document.querySelector(s); scrollTo({ top: e.getBoundingClientRect().top + scrollY - 70, behavior: 'instant' }) }, sel); await nap(p, 260) } await p.waitForSelector('.mid .hang', { state: 'attached' }); await nap(p, 500) }
const hit = async (p, h) => { await h.evaluate(e => { const r = e.getBoundingClientRect(); if (r.bottom > innerHeight - 20) scrollBy({ top: r.bottom - innerHeight + 120, behavior: 'instant' }) }); await nap(p, 120); const r = await h.boundingBox(); await p.mouse.click(r.x + r.width - 16, r.y + r.height / 2) }      // 从印章右侧按下，和实际点击的位置一致
const stamp = (p, where, title) => p.evaluateHandle(([where, title]) => [...document.querySelectorAll(where + ' .stamp')].find(b => b.x.title.startsWith(title)), [where, title]), state = b => b.evaluate(b => [b.getAttribute('aria-pressed'), b.querySelector('b').textContent])
const ranks = p => p.evaluate(() => [...document.querySelectorAll('.strip:not(.blank-slip)')].map(s => ({ n: +s.querySelector('.rank').textContent, likes: +s.querySelector('.stamp b').textContent, t: s.querySelector('.stamp').x.title.slice(0, 6), h: Math.round(s.offsetHeight), x: s.getBoundingClientRect().left })).sort((a, b) => a.x - b.x))

const all = {
  async 榜和绳上点的是同一个赞_刷新还在_再点收回() {
    for (const size of [[1440, 900], PHONE]) {
      const p = await open('', size); await to(p, '#board'); const first = TITLES[1].slice(0, 6); assert.deepEqual((await ranks(p)).slice(0, 2).map(r => r.likes), [9, 9])
      const b = await stamp(p, '.strips', first); await hit(p, b); assert.deepEqual(await state(b), ['true', '10']); assert.deepEqual(await state(await stamp(p, '.ropes', first)), ['true', '10'], '绳上那张跟着变')
      const before = await b.boundingBox()
      await nap(p, 1700)
      const after = await b.boundingBox()
      assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 1, '指针还在榜里，按钮不能先跳到别处')
      await p.mouse.move(4, 4)
      await p.waitForFunction(t => document.querySelector('.strip[data-n="1"] .stamp').x.title.startsWith(t), first); await nap(p, 1500); const r = await ranks(p); assert.equal(r[0].t, first, '超过去就换到最前'); assert.deepEqual(r.map(x => x.n), [1, 2, 3, 0]); assert.ok(r[0].h > r[2].h, '赞多的纸条长')
      await p.reload(); await to(p, '#board'); const again = await stamp(p, '.strips', first); assert.deepEqual(await state(again), ['true', '10']); await hit(p, again); assert.deepEqual(await state(again), ['false', '9']); await nap(p, 800); await done(p)
    }
  },
  async 扫过卡片也能点中_印章原地盖下和收回() {
    for (const [area, sel] of [['#board', '.strips .stamp'], ['#cards', '.mid .stamp']]) {
      const p = await open()
      await to(p, area)
      const stamp = await p.evaluateHandle(s => [...document.querySelectorAll(s)].find(b => {
        const r = b.getBoundingClientRect()
        return r.left > 80 && r.right < innerWidth - 80 && getComputedStyle(b).visibility === 'visible'
      }), sel)
      await stamp.evaluate(b => b.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }))
      await nap(p, 300)
      const mark = await stamp.$('i'), box = await stamp.boundingBox(), pos = await mark.boundingBox()
      assert.ok(box.width >= 48 && box.height >= 46)
      const x = pos.x + pos.width / 2, y = pos.y + pos.height / 2
      await p.mouse.move(x - 70, y)
      await p.mouse.move(x + 45, y, { steps: 10 })
      await p.mouse.move(x, y, { steps: 5 })
      const before = await state(stamp)
      await p.mouse.click(x, y)
      await nap(p, 350)
      assert.notEqual((await state(stamp))[0], before[0])
      const next = await mark.boundingBox(), drift = Math.hypot(next.x - pos.x, next.y - pos.y)
      assert.ok(drift < 1, area + ' 印章偏移 ' + drift)
      await p.mouse.click(x, y); await nap(p, 450)
      assert.deepEqual(await state(stamp), before)
      await done(p)
    }
  },
  async 拖绳子不算点赞_没成会变回来() {
    const p = await open(); await to(p, '#cards'); const b = await p.evaluateHandle(() => [...document.querySelectorAll('.mid .stamp')].find(b => { const r = b.getBoundingClientRect(); return r.left > 760 && r.right < innerWidth - 60 })), was = await state(b); await b.evaluate(b => { window.at = b.closest('.hang').getBoundingClientRect().left }); const r = await b.boundingBox()
    await p.mouse.move(r.x + 20, r.y + 20); await p.mouse.down(); for (let i = 1; i <= 12; i++) { await p.mouse.move(r.x + 20 - i * 14, r.y + 22); await nap(p, 24) } await nap(p, 200); await p.mouse.up(); await nap(p, 120); assert.deepEqual(await state(b), was, '拖的时候松手在印上'); assert.ok(await b.evaluate(b => window.at - b.closest('.hang').getBoundingClientRect().left) > 90, '绳子跟着手走')
    await nap(p, 900); await p.route('**/api/like', x => x.abort()); await hit(p, b); await nap(p, 300); assert.deepEqual(await state(b), was); assert.match(await p.innerText('#notice'), /网络断了/); await done(p)
  },
  async 纪念品挂在上面_点开看大图_送几样绳上有几样() {
    for (const size of [[1876, 1076], PHONE]) {
      const p = await open('', size); await to(p, '.prizes'); assert.equal(await p.locator('.prize').count(), 3); assert.match(await p.innerText('.extra'), /朋友圈 20 个赞\s*图版卡一套，凭截图领/); assert.match((await p.innerText('.how')).replace(/\s/g, ''), /你的题攒到10、20、50个赞，绳上的东西一样一样归你/)
      const boxes = await p.evaluate(() => [...document.querySelectorAll('.prize .price')].map(e => e.getBoundingClientRect()).map(r => [r.left, r.right])); assert.ok(boxes.every(([l, r]) => l >= 0 && r <= size[0]), '价签出了画面 ' + JSON.stringify(boxes)); assert.ok(boxes.slice(1).every((b, i) => b[0] > boxes[i][1]), '价签叠在一起')
      await p.evaluate(() => document.querySelector('.prize.g-tshirt').click()); await p.waitForFunction(() => document.querySelector('.gift img')?.naturalWidth > 400); assert.match(await p.innerText('.gift'), /月面\sT\s恤\s*你的题在网站上满 50 个赞，就送/); await p.click('.gift .quiet'); await p.waitForSelector('.gift', { state: 'detached' }); await done(p)
    }
    const p = await open('', [1440, 900], { n: 1 }); await to(p, '#wall'); assert.equal(await p.locator('.prize').count(), 0); assert.ok(!/纪念品|归你|个赞，送/.test(await p.innerText('#wall')), '不送的时候一句也不提'); await done(p)
  },
  async 标题再长也不压着赞() {
    for (const size of [[1440, 900], PHONE]) { const p = await open('', size); await to(p, '#board'); const bad = await p.evaluate(() => [...document.querySelectorAll('.strip:not(.blank-slip), .mid .hang')].filter(c => c.style.visibility === 'visible' && c.querySelector('.stamp')).flatMap(c => { const t = c.querySelector('.lines, .q-face b').getBoundingClientRect(), s = c.querySelector('.stamp i').getBoundingClientRect(), k = c.querySelector('.rank')?.getBoundingClientRect(), hit = r => t.left < r.right - 1 && t.right > r.left + 1 && t.top < r.bottom - 1 && t.bottom > r.top + 1; return hit(s) || (k?.width && hit(k)) ? [[c.className, Math.round(c.offsetWidth), ...[t, s].flatMap(r => [r.left, r.top, r.right, r.bottom].map(Math.round))].join(' ')] : [] })); assert.deepEqual(bad, []); await done(p) }
  },
  async 拿到眼前_左右翻_赞了那句话跟着变() {
    const p = await open(); await to(p, '#board'); await p.evaluate(t => [...document.querySelectorAll('.strip')].find(s => s.querySelector('.stamp')?.x.title.startsWith(t)).querySelector('.open').click(), TITLES[0].slice(0, 6)); await p.waitForSelector('.look[open]'); assert.match(await p.innerText('.look .look-line'), /再来 1 个赞，出题的人就能得到贴纸一套/)
    await p.click('.look .heart'); await p.waitForFunction(() => /再来 10 个赞，出题的人就能得到月面徽章/.test(document.querySelector('.look .look-line').innerText)); await p.click('.look .heart'); await nap(p, 300); const a = await p.innerText('.look .q b'); await p.keyboard.press('ArrowRight'); await nap(p, 400); assert.notEqual(await p.innerText('.look .q b'), a); assert.match(await p.getAttribute('.look-do a', 'href'), /\/questions\/\d+$/); await p.keyboard.press('Escape'); await done(p)
  },
  async 广场只有大家交来的_题少时不摆筛选_示例从首页点开() {
    for (const size of [[1440, 900], PHONE]) { const p = await open('questions', size); await p.waitForSelector('.ques'); assert.equal(await p.locator('.ques').count(), 4); for (const x of ['.fields', '.sift', '.seek']) assert.equal(await p.isVisible(x), false, x); const text = await p.innerText('body'); assert.doesNotMatch(text, /拟题示例/); assert.match(text, /大家交来的 4 道[\s\S]*下一道，写你的。/); assert.ok(await wide(p) <= 0); await done(p) }
    const q = await open('questions/e007'); await q.waitForSelector('.near a'); assert.match(await q.innerText('.crumb'), /首页的拟题示例/); assert.ok(await q.evaluate(() => [...document.querySelectorAll('.near a,.pages a')].every(a => /questions\/e\d{3}$/.test(a.href))), '示例只和示例相邻'); assert.match(await q.title(), /拟题示例$/); await done(q)
  },
  async 广场题多了_能搜能筛_选了什么写在地址里_退回来还在() {
    const p = await open(), from = ['土木工程系', '材料学院', '数学科学系', '生命科学学院'], rows = () => p.locator('.ques').count(), be = n => p.waitForFunction(n => document.querySelectorAll('.ques').length === n, n)
    await p.route('**/api/questions', async r => { const v = await (await r.fetch()).json(); for (let i = 0; i < 12; i++) v.list.push({ ...v.list[0], no: 900 + i, title: i === 5 ? 'Supercalifragilisticexpialidocious桥怎么晃？' : i === 6 ? '同一块石头上的青苔从哪一侧先长出来，桥也是？' : `凑数的第 ${i} 道，桥怎么晃？`, from: from[i % 4], say: '', likes: 0 }); await r.fulfill({ json: v }) }); await p.goto(at(0) + 'questions'); await be(16)
    for (const [width, height] of [PHONE, [1440, 900]]) { await p.setViewportSize({ width, height }); await nap(p); assert.ok(await p.evaluate(() => document.querySelector('.sorts').getBoundingClientRect().bottom <= document.querySelector('.ques .meta').getBoundingClientRect().top), `${width} 怎么排压着第一道题`); assert.ok(await wide(p) <= 0) }
    await p.fill('#q', '桥'); await be(13); await p.fill('#q', ''); await be(16); await p.click('.fields button:has-text("工程与能源")'); const n = await rows(); assert.ok(n > 2 && n < 16); assert.equal(await p.innerText('.fields button[aria-pressed=true] small'), String(n)); await p.click('.group button:has-text("GPU")'); assert.match(p.url(), /\?f=\d&need=3$/); await p.click('.clear'); await be(16)
    await p.fill('#q', '钙钛矿'); await be(1); const href = await p.getAttribute('.ques h2 a', 'href'); await p.click('.ques h2 a'); await p.waitForURL('**' + href); await p.waitForSelector('.block'); await p.goBack(); await be(1); await p.fill('#q', '没有这样的题'); await p.waitForSelector('.nothing'); assert.equal(await p.locator('.next-one').count(), 0); await done(p)
  },
  async 一道题_真题只露该露的_示例有出处_赞和首页是同一个() {
    for (const size of [[1440, 900], PHONE]) {
      const p = await open('questions/' + nos[0], size); await p.waitForSelector('.block'); const text = await p.innerText('main'); for (const x of ['难在哪里', '第二段说最难的地方', '试过什么', '怎样才算解决', '怎么检验', '再来 1 个赞，出题的人就能得到贴纸一套']) assert.ok(text.replace(/\n/g, '').includes(x.replace(/\n/g, '')), '少了 ' + x); assert.ok(!/null|undefined|NaN/.test(text)); assert.ok(!/林知远|check0@/.test(await p.content()))
      await p.locator('.heart').click(); await p.waitForFunction(() => document.querySelector('.ladder li').classList.contains('got')); assert.equal(await p.getAttribute('.peg .stamp', 'aria-pressed'), 'true'); await nap(p, 300); await p.goto(at(0)); await to(p, '#board'); assert.deepEqual(await state(await stamp(p, '.strips', TITLES[0].slice(0, 6))), ['true', '10']); await hit(p, await stamp(p, '.strips', TITLES[0].slice(0, 6))); await nap(p, 300)
      await p.goto(at(0) + 'questions/e007'); await p.waitForSelector('.near a'); assert.match(await p.innerText('main'), /没有经过院系审定[\s\S]*已经做到哪一步[\s\S]*打算怎么检验[\s\S]*第一步可以做什么/); assert.match(await p.getAttribute('.out', 'href'), /^https:\/\/www\.civil\.tsinghua\.edu\.cn/); assert.equal(await p.innerText('.peg .stamp b'), '12'); assert.ok(await wide(p) <= 0); await done(p)
    }
    const p = await open('questions/' + nos[1]); await p.waitForSelector('.block'); await p.click('.note .primary'); await p.waitForSelector('.w[open] #f-title'); assert.equal(await p.getAttribute('#f-title', 'placeholder'), '例如：' + TITLES[1], '带着那句话回首页去写'); await done(p)
  },
  async 公开了的题_自己那一页说得对_能换上自己的图() {
    const q = await open('#k=' + keys[1], PHONE); await q.waitForSelector('.p-gifts'); assert.match(await q.innerText('.p-gifts'), /题目公开了，首页的画廊里就有，扫题卡上的码也能点赞/); assert.equal(await q.locator('.hang-up').count(), 0, '卡面本来就是月亮，没有可换的'); const [there] = await Promise.all([q.context().waitForEvent('page'), q.locator('.p-open a:has-text("去广场看看")').tap()]); await there.waitForSelector('.head h1'); assert.match(await there.innerText('.head h1'), /一片叶子/); await done(q)
    const p = await open('#k=' + keys[3], PHONE), block = () => p.innerText('.p-gifts'); await p.waitForSelector('.hang-up'); assert.match(await block(), /题目公开了，首页的画廊里就有，请大家来点赞[\s\S]*换上我的图[\s\S]*先画着一轮月亮/)
    for (let i = 0; i < 30 && await p.innerText('.hang-up') === '换上我的图'; i++) { await p.locator('.hang-up').tap(); await nap(p, 700) } assert.match(await block(), /换回月亮[\s\S]*组委会看过，就换上你题卡上的图/)      // 题卡刻好才换得了
    assert.equal((await post('api/desk/hang', { no: nos[3], on: false, why: '图和题目对不上' }, { cookie }))[1].status, 200); await done(p)
    const r = await open('#k=' + keys[3], PHONE); await r.waitForSelector('.hang-up'); assert.match(await r.innerText('.p-gifts'), /挂出去[\s\S]*这次没有挂出来：图和题目对不上/); await done(r)
    assert.equal((await post('api/desk/hang', { no: nos[3], on: true }, { cookie }))[1].status, 200)
  },
  async 没有自己的图的题_月亮个个不同_哪儿都是同一轮() {
    const p = await open(''); await to(p, '#board'); const moons = await p.evaluate(() => [...document.querySelectorAll('.strip:not(.blank-slip)')].map(s => [s.querySelector('.stamp').x.no, s.querySelector('img').src.split('/').pop()]).filter(([, f]) => /^n-\d\d/.test(f))); assert.ok(moons.length >= 3, JSON.stringify(moons)); assert.equal(new Set(moons.map(m => m[1])).size, moons.length)
    for (const [no, f] of moons) assert.equal(f, `n-${String((no - 1) % 24 + 1).padStart(2, '0')}.webp`); await p.goto(at(0) + 'questions/' + moons[0][0]); await p.waitForSelector('.head h1'); assert.ok(await p.evaluate(f => [...document.images].some(i => i.src.endsWith(f) && i.naturalWidth), moons[0][1]))
    await p.goto(at(0) + 'questions/' + nos[3]); await p.waitForSelector('.crumb'); assert.match(await p.innerText('.crumb'), /问题广场\s*\/?\s*\S+/, '院系填的是简称，也归得进学科'); assert.equal(await p.locator('.crumb a').count(), 2); await done(p)
  },
  async 各种宽度都不横向溢出() { await Promise.all([[320, 600], [390, 664], [768, 1024], [1024, 768], [1440, 900], [2200, 1200]].map(async size => { const p = await open('', size); await to(p, '#board'); assert.ok(await wide(p) <= 0, size + ' 首页'); for (const x of ['questions', 'questions/e034', 'questions/' + nos[2]]) { await p.goto(at(0) + x); await p.waitForSelector(x === 'questions' ? '.ques' : '.near a, .pages'); assert.ok(await wide(p) <= 0, `${size} ${x}`) } await done(p) })) },
  async 不要动效也能用() { const p = await open('', [1440, 900], { reducedMotion: 'reduce' }); await to(p, '#board'); const b = await stamp(p, '.strips', TITLES[2].slice(0, 6)); await hit(p, b); assert.deepEqual(await state(b), ['true', '5']); await hit(p, b); await nap(p, 300); assert.ok(await p.evaluate(() => getComputedStyle(document.querySelector('.prize')).visibility === 'visible')); await p.goto(at(0) + 'questions/e007'); await p.waitForSelector('.block'); assert.equal(await p.evaluate(() => document.querySelector('.peg').style.visibility), 'visible'); await done(p) }
}
let failed = 0; const list = Object.entries(all).filter(([k]) => !only || k.includes(only))
for (const [k, f] of list) { const t = Date.now(); try { await f(); console.log(`通过　${k}　${((Date.now() - t) / 1000).toFixed(1)}s`) } catch (e) { failed++; console.log(`没过　${k}　${String(e.message).split('\n').slice(0, 8).join(' ').slice(0, 600)}`) } }
await browser.close(); db.close(); await Promise.all(kids.map(c => new Promise(ok => { c.removeAllListeners('exit'); c.on('exit', ok); c.kill() }))); rmSync(dir, { recursive: true, force: true }); console.log(failed ? `${failed} 项没过` : `${list.length} 项全过（${wk ? 'WebKit' : 'Chromium'}）`); process.exit(failed ? 1 : 0)
