// 电脑写题走查会提交测试数据。用 BASE 指定测试站，例如 http://127.0.0.1:4700/challenge/。WK=1 换 Safari 的内核
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
const BASE = process.env.BASE
assert.ok(BASE, '请用 BASE 指定独立测试站的征题地址，这个脚本会交题')
const b = await (process.env.WK ? webkit : chromium).launch(), T = '隔着一条江，能看清桥在抖吗？'
const open = async (path = '007', size = [1440, 900]) => { const p = await (await b.newContext({ viewport: { width: size[0], height: size[1] } })).newPage(); p.bad = []; p.on('pageerror', e => p.bad.push(e.message)); await p.goto(BASE + path); await p.waitForFunction(() => document.querySelector('.last .q-way')); return p }
const at = p => p.evaluate(() => { const w = document.querySelector('#w'); return [w.dataset.view, w.dataset.step].filter(Boolean).join(' ') }), focus = p => p.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName)
const place = (p, s) => p.locator(s).evaluate(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) })
const all = {
  async 只用键盘就能交() {
    const p = await open(); await p.click('.hero [data-write]'); await p.waitForTimeout(500); assert.equal(await focus(p), 'f-title'); await p.keyboard.type(T); await p.keyboard.press('Enter'); await p.waitForTimeout(300)
    assert.equal(await at(p), 'write who'); assert.equal(await focus(p), 'f-contact'); await p.keyboard.type('林知远')
    // Tab 的次序就是看到的次序
    const seen = []; for (let i = 0; i < 7; i++) { await p.keyboard.press('Tab'); seen.push(await p.evaluate(() => { const e = document.activeElement; return e.name || e.id || e.ariaLabel || e.tagName })) }
    // Safari 默认只在文字框之间走 Tab，其余的不算
    const want = ['role', 'f-department', 'f-email', '邮箱后缀', 'f-phone', 'SUMMARY', 'agree']; assert.deepEqual(process.env.WK ? seen.filter(x => /^f-/.test(x)).slice(0, 3) : seen, process.env.WK ? want.filter(x => /^f-/.test(x)) : want)
    await p.fill('#f-department', ''); await p.type('#f-department', '叉院'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); assert.equal(await p.inputValue('#f-department'), '交叉信息研究院'); assert.equal(await at(p), 'write who', '挑院系的回车不能当成交')
    assert.equal(await p.innerText('.w .q-cap span'), '交叉信息研究院'); assert.equal(await p.innerText('.w .q-way li:nth-child(2)'), '林知远', '名字签在卡上')
    await p.focus('[name=role]'); await p.keyboard.press('Space'); await p.fill('#f-email', 'k' + Date.now().toString(36)); await p.focus('#agree'); await p.keyboard.press('Space'); await p.focus('#f-email'); await p.keyboard.press('Enter')
    // 留了名字接着说清楚：光标自己落在要写的那一栏，⌘ 回车往下走
    await p.waitForSelector('.w[data-step=hard]'); await p.waitForTimeout(200); assert.equal(await focus(p), 'f-problem'); await p.keyboard.type('桥面离得远，振动不到一个像素。'); await p.keyboard.press('Tab'); await p.keyboard.type('结构监测'); await p.keyboard.press('Enter'); await p.waitForSelector('.w[data-step=scene]'); await p.fill('#f-tried', '无'); await p.keyboard.press('ControlOrMeta+Enter'); await p.waitForSelector('.w[data-step=solved]'); await p.waitForTimeout(200); assert.equal(await focus(p), 'f-goal'); await p.keyboard.type('给出主频。'); await p.focus('#f-method'); await p.keyboard.type('和桥上传感器的读数对得上。'); await p.keyboard.press('ControlOrMeta+Enter'); await p.waitForSelector('.w[data-step=sign]')
    for (const k of ['open', 'naming', 'archive']) { await p.focus(`[name=${k}]`); await p.keyboard.press('Space') } await p.focus('.next'); await p.keyboard.press('Enter'); await p.waitForTimeout(300); if (await p.isVisible('#f-unit')) { await p.fill('#f-unit', '实验室全称'); await p.keyboard.press('Enter') }
    await p.waitForSelector('.w[data-view=card]'); return p
  },
  async 卡到工作台旁边接着刻_刻完回到原处() {
    const p = await open(), end = await (async () => { await p.evaluate(() => { const s = document.querySelector('.stage'); scrollTo(0, s.offsetTop + s.offsetHeight - innerHeight - 4) }); await p.waitForTimeout(1200); for (let was, i = 0; i < 20; i++) { const now = await place(p, '.last .q'); if (String(now) === was) return now; was = String(now); await p.waitForTimeout(400) } })()
    // 在最后一幕的卡上直接写，回车就接到署名
    await p.fill('#ask', T); await p.keyboard.press('Enter'); await p.waitForSelector('.w[data-step=who]'); await p.waitForTimeout(500); assert.deepEqual(await place(p, '.w .q'), end); assert.equal((await p.innerText('.w .q h3')).replace(/\s/g, ''), T)
    await p.fill('#f-contact', '林知远'); await p.click('.picks label:has-text("教师")'); await p.fill('#f-email', 'k' + Date.now().toString(36) + 'a'); await p.check('#agree'); await p.click('.next'); await p.waitForSelector('.live[data-state=hold]'); await p.waitForTimeout(1000)
    // 说清楚的时候摊成工作台：左边写，右边是同一张卡，不压着字；题目当场能改
    const side = await place(p, '.live'); assert.deepEqual(await place(p, '.w .q'), side); assert.ok(side[0] > end[0] + 300 && side[2] < end[2], '卡挪到了右边'); assert.ok(await p.evaluate(() => document.querySelector('.w-talk').getBoundingClientRect().right < document.querySelector('.w .q').getBoundingClientRect().left)); assert.match(await p.innerText('.w-left'), /还差 8 处/); assert.ok(!await p.isVisible('.w-side .primary'))
    await p.fill('.w-title', T + '（二）'); assert.match((await p.innerText('.w .q h3')).replace(/\s/g, ''), /二/); await p.fill('.w-title', T)
    // 写多少，卡上刻多少；空着一刀不刻
    const cut = () => p.evaluate(() => Number(document.querySelector('.live').style.getPropertyValue('--p'))); assert.equal(await cut(), 0); await p.click('.next'); await p.waitForTimeout(300); assert.equal(await at(p), 'write hard'); assert.equal(await cut(), 0)
    await p.fill('#f-problem', '桥面离得远，振动不到一个像素。'); await p.waitForTimeout(1200); const a = await cut(); assert.ok(a > .03 && a < .4, '刻到 ' + a); await p.fill('#f-domain', '结构监测'); await p.click('.next'); await p.waitForSelector('.w[data-step=scene]'); await p.click('.none'); await p.click('.w-left .link:has-text("预期结果")'); await p.waitForSelector('.w[data-step=solved]'); assert.equal(await focus(p), 'f-goal', '点还差的那一处就到'); await p.fill('#f-goal', '和桥上传感器的读数对得上，误差不到一成。'); await p.fill('#f-method', '拿三座桥的读数比一遍，看差多少。'); await p.waitForTimeout(1800); assert.ok(await cut() > a + .25); assert.equal(await p.evaluate(() => document.querySelector('.rays').width), 0, '没写完，线不往外跑')
    await p.click('.next'); await p.waitForSelector('.w[data-step=sign]'); for (const v of ['公开姓名', '不申请', '不同意']) await p.click(`.step:not([hidden]) .picks label:has([value=${v}])`); assert.match(await p.innerText('.w .q-cap span'), /林知远/, '选了公开，名字马上署到卡上')
    await p.click('.w-side .primary'); await p.waitForSelector('.live[data-state=cut]'); await p.waitForTimeout(1000); assert.deepEqual(await place(p, '.live'), end); assert.ok(await p.evaluate(() => document.querySelector('.rays').width > 100), '刻的时候线跑出卡外')
    await p.waitForSelector('.live[data-state=done]', { timeout: 15000 }); await p.waitForTimeout(2200); assert.match(await p.textContent('.part.done'), /桥面离得远/); assert.match(await p.innerText('.p-gifts'), /挂到首页的画廊[\s\S]*朋友圈满/); assert.deepEqual(await place(p, '.shot'), end); assert.equal(await p.evaluate(() => document.querySelector('.rays').width), 0, '刻好了线都收回去')
    assert.equal(await p.evaluate(() => { const m = document.querySelector('.w-main'); return m.scrollHeight - m.clientHeight }), 0, '1440×900 一屏放得下'); assert.ok(await p.isVisible('.p-share .primary')); return p
  },
  // 选填的几栏叠成一团，老师看不清「愿意加入学术委员会吗」，上线一整夜没人发现
  async 署名授权_选填的几栏各占一行() {
    const p = await open(''), key = await p.evaluate(async title => (await (await fetch('api/entry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idem: 'wide-sign-' + Date.now().toString(36).padStart(12, '0'), agree: true, form: { title, contact: '秦以衡', role: '教师', department: '土木工程系', email: 'q' + Date.now().toString(36) + '@tsinghua.edu.cn', problem: '桥在抖。', tried: '无', domain: '交通规划', goal: '提前半小时报出来', method: '和刷卡记录比', open: '不公开姓名', naming: '不申请', archive: '不同意' } }) })).json()).key, T)
    await p.goto('about:blank'); await p.goto(BASE + '#k=' + key); await p.click('.p-rest summary'); await p.click('.p-parts .part:last-of-type'); await p.waitForSelector('.w[data-step=sign]'); await p.waitForTimeout(400)
    const boxes = await p.locator('.step[data-key=sign] .f:visible').evaluateAll(l => l.map(e => { const r = e.getBoundingClientRect(); return [r.top, r.bottom].map(Math.round) })); assert.equal(boxes.length, 7); assert.ok(boxes.every(([top], i) => !i || top >= boxes[i - 1][1]), '有几栏叠在一起：' + JSON.stringify(boxes)); return p
  },
  async 各种窗口都不出横条不压字() {
    for (const size of [[1024, 768], [1280, 720], [1920, 1280], [2560, 1440], [834, 1112]]) {
      const p = await open('007', size); await p.click('.hero [data-write]'); await p.fill('#f-title', T); await p.keyboard.press('Enter'); await p.waitForTimeout(500)
      const [wide, over] = await p.evaluate(() => { const m = document.querySelector('.w-main'), a = document.querySelector('.w .q').getBoundingClientRect(), t = document.querySelector('.w-talk').getBoundingClientRect(); return [m.scrollWidth - m.clientWidth, a.right > t.left || a.left < 0 || t.right > innerWidth] })
      assert.ok(wide <= 0 && !over, size.join('×')); assert.deepEqual(p.bad, []); await p.context().close()
    }
  },
  async 画廊里找到本系_取下来看得见() {
    const p = await open(''); await p.click('.mast a:has-text("点赞榜")'); await p.waitForFunction(() => Math.abs(document.querySelector('#board').getBoundingClientRect().top) < 90, null, { timeout: 9000 }); await p.fill('#find', '天文'); await p.waitForSelector('.hang.here'); await p.waitForTimeout(2400)
    await p.click('.hang.here'); await p.waitForSelector('.look[open]'); await p.waitForTimeout(400); const [seen, w, ink, ground] = await p.evaluate(() => { const e = document.querySelector('.look .q'), s = getComputedStyle(e); return [s.visibility, e.getBoundingClientRect().width, getComputedStyle(document.querySelector('.look p')).color, getComputedStyle(document.querySelector('.look'), '::backdrop').backgroundColor] })
    assert.equal(seen, 'visible'); assert.ok(w > 250); assert.ok(/^rgb\(74/.test(ink) && /23[0-9]/.test(ground), `浅底深字：${ink} ${ground}`); await p.click('.look button:has-text("换成你真正想问的")'); await p.waitForSelector('.w[open]'); await p.waitForTimeout(400); assert.equal(await p.innerText('.w .q-cap span'), '天文系'); return p
  },
  async 写到一半打开问题广场_草稿留在原处() {
    const p = await open(); await p.click('.hero [data-write]'); await p.fill('#f-title', T)
    const [plaza] = await Promise.all([p.waitForEvent('popup', { timeout: 8000 }), p.click('.w-links a:has-text("问题广场")')])
    await plaza.waitForSelector('body.is-list'); assert.equal(plaza.url(), new URL('questions', BASE).href)
    await plaza.close(); assert.ok(await p.isVisible('.w[open]')); assert.equal(await p.inputValue('#f-title'), T); return p
  },
  async 点页眉哪一节就收起走过去() {
    const p = await open(); await p.click('.hero [data-write]'); await p.fill('#f-title', T); await p.click('.w-links a:has-text("赛程")'); await p.waitForFunction(() => Math.abs(document.querySelector('#path').getBoundingClientRect().top) < 90, null, { timeout: 8000 }); assert.ok(!await p.isVisible('.w[open]')); return p
  }
}
let bad = 0
await Promise.all(Object.entries(all).map(async ([name, f]) => { const t = Date.now(); try { const p = await f(); if (p) { assert.deepEqual(p.bad, []); await p.context().close() } console.log('通过　' + name + `　${((Date.now() - t) / 1000).toFixed(1)}s`) } catch (e) { bad++; console.log('没过　' + name + '　' + e.message.split('\n').slice(0, 14).join(' ')) } }))
await b.close(); process.exit(bad ? 1 : 0)
