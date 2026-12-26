import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { sessionRef } from '../src/inventory.js'
import { nativeCommand } from '../src/remote.js'

const s = { kind: 'codex', key: randomUUID(), cwd: process.cwd(), log: '/tmp/test.jsonl' }
const ref = sessionRef(s)
test('only Full Access can steer a desktop-owned session, on its own host, including from preview', () => {
  const plan = (mode, grant, local, desktop = true) => nativeCommand([s], { mode, ref }, grant, () => true, undefined,
    { local, desktop: () => desktop, shared: () => null })
  const native = plan('full', 'full', true)
  assert.equal(native.cwd, s.cwd)
  assert.match(native.args[0], /codex-app-terminal\.js$/)
  assert.deepEqual(native.args.slice(1), [s.key, s.log])
  assert.deepEqual(plan('full', 'full', false).args.slice(-3), ['desktop', 'codex', s.key])
  for (const local of [true, false]) {
    assert.equal(plan('preview', 'full', local).args.at(-3), 'preview')
    assert.equal(plan('read-only', 'full', local).args.at(-3), 'view')
    assert.throws(() => plan('full', true, local), { status: 21 })
    assert.throws(() => plan('desktop', 'full', local), { status: 21 })
    assert.throws(() => plan('workspace-write', true, local), { status: 25 })
  }
  assert.equal(plan('full', 'full', true, false).bin, 'codex')
  assert.equal(plan('full', 'full', false, false).args.at(-3), 'chat')
})

test('a successful queue, button press or assistant echo is not proof of steering', async () => {
  const { desktopInput } = await import('../src/codex-desktop.js')
  const id = randomUUID(), turn = randomUUID(), thread = s.key
  const input = desktopInput(thread)
  let submitted
  const send = async (key, msg, client) => { submitted = { key, msg, client }; return 'queued' }
  const msg = 'test instruction'
  let calls = 0
  const buttons = async (key, text) => { calls++; assert.equal(key, thread); assert.equal(text, submitted.msg); return true }
  assert.equal(await input.send(msg, turn, send, buttons), true)
  assert.equal(calls, 1)
  assert.equal(submitted.key, thread)
  assert.ok(submitted.msg.includes(msg))
  assert.equal(input.state, 'waiting')
  const event = { thread_id: thread, turn_id: turn, type: 'item_completed', item: { type: 'UserMessage', client_id: submitted.client } }
  for (const e of [{ ...event, thread_id: id }, { ...event, item: { ...event.item, type: 'AgentMessage' } }, { ...event, item: { ...event.item, client_id: id } }]) input.observe(e)
  assert.equal(input.state, 'waiting')
  input.observe(event)
  assert.equal(input.state, 'steered')
  await input.send(msg, turn, send, buttons)
  input.observe({ ...event, turn_id: id, item: { ...event.item, client_id: submitted.client } })
  assert.equal(input.state, 'later')
})

test('keep the draft on definite refusal, never resend automatically or press after a turn change', async () => {
  const { desktopInput } = await import('../src/codex-desktop.js')
  const input = desktopInput(s.key), turn = randomUUID()
  let calls = 0
  const press = async () => { calls++; return false }
  assert.equal(await input.send('one', turn, async () => 'failed', press), false)
  assert.equal(input.state, 'failed')
  await input.send('two', turn, async () => {
    input.observe({ type: 'turn_aborted', turn_id: turn })
    return 'queued'
  }, press)
  assert.equal(input.state, 'queued')
  await input.send('three', null, async () => 'queued', press)
  assert.equal(calls, 0)
  await input.send('four', turn, async () => 'queued', press)
  assert.equal(input.state, 'queued')
  assert.equal(calls, 1)
})

test('press only the unique Steer beside this exact queued text, never a transcript or an adjacent button', () => {
  const ctx = { ObjC: { import() {} } }
  runInNewContext(readFileSync(new URL('../src/codex-steer.jxa', import.meta.url), 'utf8'), ctx)
  const match = ctx.uniqueTarget
  const text = 'test input [Shuimu 123456789abc]'
  const row = { text, action: '引导', remove: '删除队列中第 1 条消息', target: 1 }
  assert.equal(match([row, { ...row, text: 'other', target: 2 }], text), 1)
  assert.equal(match([{ ...row, action: 'Steer', remove: 'Delete queued message 1' }], text), 1)
  for (const rows of [[row, row], [{ ...row, action: '停止' }], [{ ...row, remove: 'Copy' }], [{ ...row, text: 'other ' + text }], []])
    assert.equal(match(rows, text), null)
})

test('a delayed button is cancelled on a turn change or exit, one submit at a time', async () => {
  const { desktopInput } = await import('../src/codex-desktop.js')
  for (const reason of ['leave', 'end', 'next']) {
    const input = desktopInput(s.key), turn = randomUUID()
    let signal, count = 0
    const press = (key, text, abort) => new Promise(resolve => {
      signal = abort
      abort.addEventListener('abort', () => resolve(false))
    })
    const queue = async () => { count++; return 'queued' }
    const sending = input.send('first', turn, queue, press)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(input.state, 'locating')
    assert.equal(await input.send('duplicate', turn, queue, press), false)
    assert.equal(count, 1)
    if (reason === 'leave') input.close()
    else if (reason === 'end') input.observe({ type: 'task_complete', turn_id: turn })
    else input.observe({ type: 'task_started', turn_id: randomUUID() })
    assert.ok(signal.aborted)
    await sending
    assert.equal(input.state, 'queued')
  }
})

test('wait for a slow app to show the queued message and recheck it before pressing once', () => {
  for (const changed of [true, false]) {
    const text = 'test input [Shuimu 123456789abc]'
    let polls = 0, opens = 0, presses = 0
    const task = { get launch() { opens++ } }
    const ctx = {
      ObjC: { import() {}, unwrap: x => x }, delay() {},
      $: Object.assign(x => x, {
        AXIsProcessTrusted: () => true,
        NSRunningApplication: { runningApplicationsWithBundleIdentifier: () => ({ count: 1, objectAtIndex: () => ({}) }) },
        AXUIElementCreateApplication: () => ({}),
        NSFileHandle: { fileHandleWithStandardInput: {} },
        NSString: { alloc: { initWithDataEncoding: () => JSON.stringify(text) } },
        NSTask: { alloc: { init: task } },
        AXUIElementPerformAction(button, action) { assert.equal(action, 'AXPress'); assert.equal(button, 'Steer'); presses++; return 0 },
      }),
    }
    runInNewContext(readFileSync(new URL('../src/codex-steer.jxa', import.meta.url), 'utf8'), ctx)
    ctx.find = () => ++polls >= 40 && opens > 1 ? {} : null
    ctx.children = () => [changed ? 'different' : text, 'Steer', 'Delete queued message 1']
    ctx.value = ctx.rowText = x => x
    assert.equal(ctx.run([s.key]), changed ? 'unavailable' : 'pressed')
    assert.equal(presses, changed ? 0 : 1)
    assert.equal(task.arguments.at(-1), 'codex://threads/' + s.key)
  }
})
