// 帮手：对着一个假的模型服务，看发出去的有什么、回来的怎么拆、不答话时怎么换人。跑法：node --test launch/*.test.ts
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, test } from 'node:test'

const asked: any[] = []; let reply: (body: any, res: any) => void
const model = createServer(async (req, res) => { let s = ''; for await (const x of req) s += x; const b = JSON.parse(s); asked.push({ ...b, auth: req.headers.authorization }); reply(b, res) }).listen(0, '127.0.0.1'); await new Promise(ok => model.once('listening', ok)); after(() => { model.closeAllConnections(); model.close() })
Object.assign(process.env, { AI_URL: `http://127.0.0.1:${(model.address() as any).port}/v1/chat/completions`, AI_KEY: 'k', AI_MODEL: 'one@low,two', AI_WAIT: '300' })
const { ask, on } = await import('./talk.ts'), stop = () => new AbortController().signal
// 像真的那样一小截一小截地来，一个汉字也可能被切成两半
const stream = (res: any, text: string) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); const all = Buffer.from([...text].map(c => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`).join('') + 'data: [DONE]\n\n'); for (let i = 0; i < all.length; i += 37) res.write(all.subarray(i, i + 37)); res.end() }

test('先说出问题，再理进各栏；发出去的没有姓名和联系方式；认不得的栏目和选项不要', async () => {
  assert.ok(on()); reply = (_, res) => stream(res, '{"ask":"有不动的参照物吗？","choices":["有座塔","没有[不确定]"],"fields":{"problem":"相机也在抖。","verify":["专家评审","没有这一项"],"contact":"李四","email":"a@b.c","cycle":"当天"},"done":false}')
  const heard: any[] = [], v = await ask('挑战赛', { title: '桥在抖吗', problem: '岸边拍视频', contact: '张三', email: 'zhangsan@tsinghua.edu.cn', department: '土木系', phone: '13800000000' }, [{ ask: '难在哪', say: '相机抖，问张三 zhangsan@tsinghua.edu.cn 或 138 0013 8000' }], ['problem', '瞎写的'], x => heard.push(x), stop())
  assert.deepEqual(heard, [{ ask: '有不动的参照物吗？' }, { choices: ['有座塔', '没有[不确定]'] }]); assert.deepEqual(v, { ask: '有不动的参照物吗？', choices: ['有座塔', '没有[不确定]'], fields: { problem: '相机也在抖。', verify: ['专家评审'], cycle: '当天' }, done: false })
  const said = JSON.stringify(asked.at(-1).messages); assert.match(said, /桥在抖吗/); assert.match(said, /岸边拍视频/); assert.match(said, /相机抖/); assert.ok(!/张三|zhangsan|土木系|138|瞎写/.test(said), '正文里带的名字、邮箱、电话也去掉'); assert.match(said, /他亲手写的.{0,8}problem/); assert.equal(asked.at(-1).reasoning_effort, 'low'); assert.equal(asked.at(-1).auth, 'Bearer k')
})
test('不答话、回错误，就换后面那个；一整块回来的也认；都不行才算没答上来', async () => {
  asked.length = 0; reply = (b, res) => { if (b.model === 'one') return; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '好的：{"ask":"","fields":{},"done":true}' } }] })) }
  assert.deepEqual(await ask('挑战赛', { title: '桥' }, [], [], () => {}, stop()), { ask: '', choices: [], fields: {}, done: true }); assert.deepEqual(asked.map(x => x.model), ['one', 'two']); assert.ok(!('reasoning_effort' in asked[1]))
  reply = (_, res) => { res.writeHead(503); res.end('busy') }; await assert.rejects(ask('挑战赛', { title: '桥' }, [], [], () => {}, stop()), /503/)
  reply = (_, res) => stream(res, '这不是 JSON'); await assert.rejects(ask('挑战赛', { title: '桥' }, [], [], () => {}, stop()))
})
