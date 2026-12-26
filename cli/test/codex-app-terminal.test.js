import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { appThread, decodeFrames, frame } from '../src/codex-app-terminal.js'

const threadId = randomUUID(), turnId = randomUUID()
const text = { threadId, input: [{ type: 'text', text: 'continue' }], expectedTurnId: turnId }
function fixture() {
  const history = { turn: { id: turnId }, async read() {} }
  const events = [], sent = []
  const turn = { id: turnId, status: 'interrupted', items: [{ id: 'old' }] }
  const rpc = async method => {
    if (method === 'thread/read') return { thread: { id: threadId, cwd: '/tmp', model: 'model', turns: [] } }
    assert.equal(method, 'thread/turns/list')
    return { data: [structuredClone(turn)] }
  }
  const input = { send: async (...args) => { sent.push(args); return true }, close() {}, observe() {} }
  const app = appThread(threadId, history, rpc, m => events.push(m), input, () => true)
  return { app, events, sent, history, turn, input }
}

test('desktop owner stays active on resume, only new items appear and completion comes from the log', async () => {
  const { app, turn, history, events } = fixture()
  const { thread } = await app.request('thread/resume', { threadId })
  assert.equal(thread.status.type, 'active')
  assert.equal((await app.request('thread/turns/list', { threadId })).data[0].status, 'inProgress')
  turn.items.push({ id: 'next', type: 'agentMessage', text: 'step' })
  app.observe({ type: 'item_completed', turn_id: turnId, item: { id: 'next' } })
  await app.refresh()
  await app.refresh()
  assert.deepEqual(events.filter(e => e.method === 'item/completed').map(e => e.params.item.id), ['next'])
  turn.status = 'completed'
  history.turn = null
  app.observe({ type: 'task_complete', turn_id: turnId })
  await app.refresh()
  assert.equal(events.find(e => e.method === 'turn/completed').params.turn.status, 'completed')
  app.close()
})

test('reject interrupts, stale turns, foreign targets, unsupported attachments and duplicate pending steers', async () => {
  const { app, sent, input } = fixture()
  await app.request('thread/resume', { threadId })
  await assert.rejects(app.request('turn/interrupt', text))
  await assert.rejects(app.request('turn/steer', { ...text, threadId: randomUUID() }))
  await assert.rejects(app.request('turn/steer', { ...text, expectedTurnId: randomUUID() }))
  await assert.rejects(app.request('turn/steer', { ...text, input: [...text.input, { type: 'image' }] }))
  assert.equal(sent.length, 0)
  const pending = app.request('turn/steer', text)
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(app.request('turn/steer', text))
  assert.deepEqual(sent, [['continue', turnId]])
  input.state = 'steered'
  app.observe({ type: 'item_completed', thread_id: threadId, turn_id: turnId, item: { type: 'UserMessage' } })
  assert.deepEqual(await pending, { turnId })
  app.close()
})

test('closing an unconfirmed steer never reports success or retries', async () => {
  const { app, sent } = fixture()
  await app.request('thread/resume', { threadId })
  const pending = app.request('turn/steer', text)
  await new Promise(resolve => setImmediate(resolve))
  app.close()
  await assert.rejects(pending)
  assert.equal(sent.length, 1)
})

test('local socket accepts split masked frames, rejects unmasked and oversized requests, and sends long history', () => {
  const got = []
  const read = decodeFrames((op, body) => got.push([op, body.toString()]))
  const bytes = Buffer.from([129, 130, 1, 2, 3, 4, 65, 66])
  read(bytes.subarray(0, 5))
  read(Buffer.concat([bytes.subarray(5), bytes]))
  assert.deepEqual(got, [[1, '@@'], [1, '@@']])
  assert.throws(() => read(Buffer.from([129, 0])))
  assert.throws(() => decodeFrames(() => {})(Buffer.from([129, 255, 1, 0, 0, 0, 0, 0, 0, 0])))
  assert.equal(frame('a'.repeat(66000)).readBigUInt64BE(2), 66000n)
})

test('native composer sees its own client ID after the app accepts an instruction', async () => {
  const { app, turn, input, events } = fixture()
  const clientUserMessageId = randomUUID(), receipt = randomUUID()
  await app.request('thread/resume', { threadId })
  const pending = app.request('turn/steer', { ...text, clientUserMessageId })
  await new Promise(resolve => setImmediate(resolve))
  turn.items.push({ type: 'userMessage', id: randomUUID(), clientId: receipt })
  input.state = 'steered'
  app.observe({ type: 'item_completed', thread_id: threadId, turn_id: turnId, item: { type: 'UserMessage', client_id: receipt } })
  await pending
  await app.refresh()
  assert.equal(events.find(e => e.method === 'item/completed').params.item.clientId, clientUserMessageId)
  app.close()
})

test('daemon connection masks requests and accepts only unmasked server messages', () => {
  const got = []
  const server = decodeFrames((op, body) => got.push(body.toString()), false)
  const client = decodeFrames((op, body) => got.push(body.toString()))
  const payload = '測'.repeat(25000)
  server(frame('hello'))
  client(frame(payload, 1, true))
  assert.deepEqual(got, ['hello', payload])
  assert.throws(() => server(frame('wrong direction', 1, true)))
})

test('an idle composer cannot silently send its draft to a newly running task', async () => {
  const { app, history, sent } = fixture()
  history.turn = null
  await app.request('thread/resume', { threadId })
  history.turn = { id: randomUUID() }
  await assert.rejects(app.request('turn/start', { threadId, input: text.input }))
  assert.equal(sent.length, 0)
  app.close()
})

test('a failed turn ends Working, and detaching cancels an unconfirmed steer', async () => {
  const { app, events, turn, history } = fixture()
  await app.request('thread/resume', { threadId })
  await app.refresh()
  turn.status = 'failed'
  history.turn = null
  app.observe({ type: 'turn_failed', turn_id: turnId })
  await app.refresh()
  assert.equal(events.find(e => e.method === 'turn/completed')?.params.turn.status, 'failed')
  history.turn = { id: turnId }
  const pending = app.request('turn/steer', text)
  await new Promise(resolve => setImmediate(resolve))
  await app.request('thread/unsubscribe', { threadId })
  const result = await Promise.race([pending.then(() => 'sent', () => 'cancelled'), new Promise(resolve => setImmediate(resolve, 'waiting'))])
  app.close()
  assert.equal(result, 'cancelled')
})
