// 几个只算字符串的小函数，错了不容易从页面上看出来
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { renamed } from '../scripts/rename.ts'
import { inLang, worded } from '../src/lang.ts'
import { plain } from '../src/render.ts'
import { isCampusMail } from '../src/people.ts'
import { readNotes } from '../src/route-notes.ts'

test('校内邮箱：清华的域名和它下面的院系邮箱，长得像的不算', () => {
  for (const a of ['li@tsinghua.edu.cn', 'li@mails.tsinghua.edu.cn', 'li@CS.Tsinghua.edu.cn']) assert.ok(isCampusMail(a), a)
  for (const a of ['li@tsinghua.edu.cn.evil.com', 'li@nottsinghua.edu.cn', 'li@tsinghua.edu', 'tsinghua.edu.cn']) assert.ok(!isCampusMail(a), a)
})
test('上游改名：只换命令和目录的名字，出处和上游地址留着，跑两遍一样', () => {
  const s = 'shoal push; ~/.shoal/x; SHOAL_HOME; 取自 Shoal 的内核；ScienceGradient/shoal；https://shoal.club/a'
  assert.equal(renamed(s), 'shuimu push; ~/.shuimu/x; SHUIMU_HOME; 取自 Shoal 的内核；ScienceGradient/shoal；https://shoal.club/a'); assert.equal(renamed(renamed(s)), renamed(s))
})
test('给人看的错误一律是中文，原话留在后面；接口照旧说英文', () => {
  assert.equal(inLang('zh', () => worded('Pull request #7 is already open for this branch.')), '这条路线已经有一份成果提交（#7），新的改动会自动进到那一份里。')
  assert.match(inLang('zh', () => worded('Nobody has translated this one.')), /^没有完成。系统的原话是：Nobody/)
  assert.equal(inLang('en', () => worded('Nobody has translated this one.')), 'Nobody has translated this one.')
})
test('路线说明：中文和英文的标题都认', () => {
  const zh = readNotes('---\nissue: 2\ncontinues: a\n---\n\n# 五个点一起拟合\n\n## 已经确定的\n\n- 误差降到四分之一\n\n## 试过不行的\n\n- 只用两个点\n\n## 下一步\n\n换成有车的数据。\n'), en = readNotes('---\nissue: 2\ncontinues: a\n---\n\n# Fit\n\n## Established\n\n- a quarter\n\n## Tried\n\n- two points\n\n## Next\n\nUse traffic.\n')
  for (const n of [zh, en]) { assert.equal(n.continues, 'a'); assert.equal(n.established.length, 1); assert.ok(n.step) }
})
test('摘要：去掉标题和强调的记号，编号和下划线留着', () => {
  assert.equal(plain('## 结论\n\n误差 **27%**，见 #2 和 `solve_five.py`。'), '结论 误差 27%，见 #2 和 solve_five.py。')
})
test('字号只有七档，圈里的数字用 11：差半号的字放在一起，看不出谁大谁小', () => {
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8'), sizes = [...css.matchAll(/(?:font-size:\s*|font:[^;}]*?)([\d.]+)px/g)].map(m => Number(m[1]))
  assert.deepEqual([...new Set(sizes)].sort((a, b) => a - b), [11, 13, 14.5, 16, 20, 25, 32, 40])
})
test('一个类名只在一处打底：两个部件撞了名，后写的会把先写的那个改坏，页面照样能打开，看不出来', () => {
  const css = readFileSync(new URL('../public/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), seen = new Map<string, number>()
  let inside = 0, top = '' // 媒体查询和容器查询里是同一个部件的另一种样子，不算
  for (const [part] of css.matchAll(/@(?:media|container)[^{]*\{|[{}]|[^{}@]+|@/g)) { if (inside) inside += part.endsWith('{') ? 1 : part === '}' ? -1 : 0; else if (/^@(media|container)/.test(part)) inside = 1; else top += part }
  for (const [, name] of top.matchAll(/(?<=^|\})\s*(\.[a-z][\w-]*)(?=\{)/g)) seen.set(name, (seen.get(name) ?? 0) + 1)
  assert.ok(seen.size > 200); assert.deepEqual([...seen].filter(([, n]) => n > 1), [])
})
