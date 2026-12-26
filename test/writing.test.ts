// 写作页的栏目和平台存的四栏互相换算：填好的读回来一样，别处写的（接口、智能体、旧草稿）一个字也不丢。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recall, store } from '../public/writing/form.js'

test('填好的一份存下去再读回来，每一栏都一样', () => {
  const v = { problem: '只给一张气压图，能不能预测明天的气压？\n\n直接沿用当天的图，误差 3.2 hPa。', stuck: ['计算或推理出错', '其他'], tried: '一名博士生搭好了基线。', data: '有脱敏样本。\n\n```\n### 数据与文献\n```', power: '- 一张 24 GB 的卡', compute: ['GPU', '普通电脑'],
    goal: '误差低于 2.6 hPa。', method: '#### 比较基准\n\n组内模型。', verify: ['脚本自动检验'], cycle: '1 小时内' }
  const p = store(v)
  assert.equal(p.question, '只给一张气压图，能不能预测明天的气压？')
  assert.match(p.materials, /^- 算力与设备　GPU、普通电脑$/m); assert.match(p.verify, /^- 检验方式　脚本自动检验\n- 验证周期　1 小时内$/m)
  assert.deepEqual(recall(p), v); assert.deepEqual(store(recall(p)), p)
})
test('认不出的文字归进最接近的一栏，选项以外的写法留在正文里', () => {
  const p = { question: '一句话。', background: '', materials: '三段视频。\n\n### 自己起的标题\n\n说明\n\n### 遇到的困难\n\n说不清为什么\n\n- 算力与设备　两台 A100', verify: '### 怎么算对\n\n差不到 1%。' }, back = recall(p), again = store(back)
  assert.deepEqual([back.stuck, back.compute], [undefined, undefined])
  for (const x of ['三段视频。', '自己起的标题', '说不清为什么', '- 算力与设备　两台 A100']) assert.ok(again.materials.includes(x), x)
  assert.ok(again.verify.includes('怎么算对') && again.verify.includes('差不到 1%。'))
  assert.deepEqual(store(recall(again)), again, '存第二遍就不再变')
})
test('第一段太长时在句末断开，接起来还是原来的话', () => {
  const problem = '这是一句话。'.repeat(80), p = store({ problem })
  assert.ok(p.question.length <= 300 && p.question.endsWith('。')); assert.equal(p.question + p.background, problem)
})
