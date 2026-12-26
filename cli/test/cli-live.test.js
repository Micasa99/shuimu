import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { sessionRef } from '../src/inventory.js'
import { nativeCommand } from '../src/remote.js'

const key = randomUUID(), cwd = process.cwd(), log = '/tmp/unused'
const turn = randomUUID()
const agent = { sessionId: key, kind: 'interactive', pid: 1234, cwd, status: 'busy' }
function plan(kind, local, mode = 'full', grant = 'full', running = [agent]) {
  const row = { key, cwd, log, kind, state: 'working' }
  return nativeCommand([row], { ref: sessionRef(row), mode, pid: 42 }, grant, () => kind === 'codex', () => running,
    { local, desktop: () => false, shared: () => '/tmp/verified socket' })
}

test('only local shared Codex uses its native TUI while working, without changing permissions', () => {
  for (const local of [true, false]) {
    for (const kind of ['claude-code', 'codex']) {
      const p = plan(kind, local)
      if (kind === 'codex' && local) {
        assert.equal(p.bin, 'codex')
        assert.equal(p.cwd, cwd)
        assert.deepEqual(p.args, ['resume', '--remote', 'unix:///tmp/verified socket', '-c', 'tui.alternate_screen="always"', key])
      } else {
        assert.equal(p.bin, process.execPath)
        assert.deepEqual(p.args.slice(3, 6), ['live', kind, key])
        if (kind === 'claude-code') assert.equal(p.args[6], '1234')
      }
      assert.equal(plan(kind, local, 'read-only').args[3], 'view')
      assert.throws(() => plan(kind, local, 'full', true), { status: 21 })
      assert.throws(() => plan(kind, local, 'live'), { status: 21 })
      assert.throws(() => plan(kind, local, 'workspace-write'), { status: 25 })
    }
    assert.throws(() => plan('claude-code', local, 'full', 'full', [agent, { ...agent, pid: 222 }]), { status: 25 })
    assert.equal(plan('claude-code', local, 'full', 'full', [{ ...agent, kind: 'background', id: 'bg-01' }]).args[0], 'attach')
    assert.equal(plan('claude-code', local, 'full', 'full', []).args[0], '--resume')
  }
})

test('Codex only steers the observed active turn, with no replay or start on a changed turn', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  const calls = []
  const input = cliInput('codex', key, null, async params => { calls.push(params); return 'failed' })
  assert.equal(await input.send('early', null), false)
  assert.equal(await input.send('one', turn), false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].threadId, key)
  assert.equal(calls[0].expectedTurnId, turn)
  assert.equal(calls[0].input[0].text, 'one')
  assert.equal(input.state, 'failed')
})

test('Claude confirms only its own message receipt, never an echo, a different peer or a sidechain', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  let sent
  const input = cliInput('claude-code', key, agent.pid, async params => { sent = params; return 'waiting' })
  assert.ok(await input.send('one'))
  assert.equal(sent.pid, agent.pid)
  assert.equal(sent.threadId, key)
  assert.equal(input.state, 'waiting')
  const r = { sessionId: key, type: 'user', isMeta: true, origin: { kind: 'peer', msg_id: sent.id } }
  for (const change of [{ sessionId: turn }, { type: 'assistant' }, { isSidechain: true }, { origin: { kind: 'peer', msg_id: turn } }]) {
    input.observe({ ...r, ...change })
    assert.equal(input.state, 'waiting')
  }
  assert.equal(input.observe(r), 'one')
  assert.equal(input.state, 'received')
  assert.equal(input.observe(r), undefined)
})

test('a late delivery cannot overwrite the next send or register as a failure after receipt', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  let id, release
  const input = cliInput('claude-code', key, agent.pid, params => new Promise(resolve => { id = params.id; release = resolve }))
  const pending = input.send('first')
  assert.equal(await input.send('duplicate'), false)
  input.observe({ type: 'user', sessionId: key, origin: { kind: 'peer', msg_id: id } })
  release('unknown')
  assert.equal(await pending, true)
  assert.equal(input.state, 'received')
})

test('only the requested Codex turn and client id confirm delivery', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  let sent
  const input = cliInput('codex', key, null, async params => { sent = params; return 'waiting' })
  assert.ok(await input.send('hello', turn))
  const event = { type: 'item_completed', thread_id: key, turn_id: turn, item: { type: 'UserMessage', client_id: sent.clientUserMessageId } }
  for (const change of [{ thread_id: turn }, { turn_id: key }, { item: { type: 'UserMessage', client_id: randomUUID() } }]) {
    input.observe({ ...event, ...change })
    assert.equal(input.state, 'waiting')
  }
  input.observe(event)
  assert.equal(input.state, 'received')
})

test('a missing Claude process cannot receive input or start another session', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  const input = cliInput('claude-code', key, 2147483647)
  assert.equal(await input.send('draft'), false)
  assert.equal(input.state, 'failed')
})

test('Claude mid-turn delivery is a queued_command attachment, not queue removal or an unrelated attachment', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  let sent
  const input = cliInput('claude-code', key, agent.pid, async params => { sent = params; return 'waiting' })
  await input.send('during a tool')
  const origin = { kind: 'peer', msg_id: sent.id }
  for (const [type, attachment] of [['queue-operation', { origin }], ['attachment', { type: 'unrelated', origin }],
    ['attachment', { type: 'queued_command', origin: { ...origin, msg_id: turn } }]]) {
    input.observe({ type, sessionId: key, attachment })
    assert.equal(input.state, 'waiting')
  }
  assert.equal(input.observe({ type: 'attachment', sessionId: key, attachment: { type: 'queued_command', origin } }), 'during a tool')
  assert.equal(input.state, 'steered')
})

test('two queued Claude prompts both show up without an earlier receipt confirming the newer one', async () => {
  const { cliInput } = await import('../src/cli-live.js')
  const ids = []
  const input = cliInput('claude-code', key, agent.pid, async params => { ids.push(params.id); return 'waiting' })
  await input.send('A')
  await input.send('B')
  const event = msg_id => ({ type: 'user', sessionId: key, origin: { kind: 'peer', msg_id } })
  assert.equal(input.observe(event(ids[0])), 'A')
  assert.equal(input.state, 'waiting')
  assert.equal(input.observe(event(ids[1])), 'B')
  assert.equal(input.state, 'received')
})

test('Codex sends only initialize, initialized and one conditional steer over the local socket', async t => {
  if (process.platform === 'win32') return t.skip()
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  const { createHash } = await import('node:crypto')
  const { steerTurn } = await import('../src/codex-control.js')
  const dir = mkdtempSync('/tmp/shuimu-control-'), socketPath = dir + '/control.sock'
  const server = createServer(), requests = []
  t.after(() => { server.close(); rmSync(dir, { force: true, recursive: true }) })
  let respond
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + (respond === 'invalid' ? 'bad' : accept) + '\r\n\r\n')
    const reply = data => {
      const body = Buffer.from(JSON.stringify(data))
      socket.write(Buffer.from([129, body.length]))
      socket.write(body)
    }
    let buf = Buffer.alloc(0)
    socket.on('error', () => {}).on('data', chunk => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 6) {
        assert.equal(buf[0], 129)
        assert.ok(buf[1] & 128)
        const start = buf[1] === 254 ? 4 : 2
        const len = start === 4 ? buf.readUInt16BE(2) : buf[1] & 127
        if (buf.length < start + 4 + len) return
        const payload = buf.subarray(start + 4, start + 4 + len)
        for (let i = 0; i < payload.length; i++) payload[i] ^= buf[start + i % 4]
        buf = buf.subarray(start + 4 + len)
        const m = JSON.parse(payload)
        requests.push(m)
        if (m.method === 'initialize') reply({ id: m.id, result: {} })
        if (m.method === 'turn/steer') {
          if (respond === 'drop') socket.destroy()
          else if (respond === 'error') reply({ id: m.id, error: { code: -1 } })
          else reply({ id: m.id, result: { turnId: turn } })
        }
      }
    })
  })
  server.listen(socketPath)
  await once(server, 'listening')
  const params = { threadId: key, expectedTurnId: turn, input: [{ type: 'text', text: '继续'.repeat(120) }] }
  for (const [mode, expected] of [['ok', 'waiting'], ['error', 'failed'], ['drop', 'unknown'], ['invalid', 'failed']]) {
    requests.length = 0
    respond = mode
    assert.equal(await steerTurn(params, new AbortController().signal, socketPath), expected)
    assert.deepEqual(requests.map(r => r.method), mode === 'invalid' ? [] : ['initialize', 'initialized', 'turn/steer'])
    if (mode !== 'invalid') assert.deepEqual(requests[2].params, params)
  }
})

test('live history hides Codex CLI instructions without a directory, keeping actual prompts', async () => {
  const { visibleMessage } = await import('../src/session-dialog.js')
  const user = (...parts) => visibleMessage({ type: 'response_item', payload: { type: 'message', role: 'user',
    content: parts.map(text => ({ type: 'input_text', text })) } })
  const guide = '# AGENTS.md instructions\n\n<INSTRUCTIONS>private</INSTRUCTIONS>'
  assert.equal(user(guide, '<environment_context>local</environment_context>'), null)
  assert.equal(user(guide, 'continue').text, 'continue')
  assert.equal(user('# AGENTS.md instructions\nPlease review').text, '# AGENTS.md instructions\nPlease review')
})

test('native local entry never uses a client-supplied server or scans the transcript', () => {
  const row = { key, cwd, log, kind: 'codex', state: 'idle' }
  const req = { ref: sessionRef(row), mode: 'full', remote: 'unix:///wrong' }
  let checks = 0
  const opts = { local: true, desktop: () => false, shared: () => { checks++; return '/tmp/service' },
    ended: () => assert.fail('local native entry should not scan the transcript') }
  const open = () => nativeCommand([row], req, 'full', () => true, undefined, opts)
  assert.equal(open().args[2], 'unix:///tmp/service')
  assert.equal(checks, 1)
  opts.desktop = () => true
  assert.match(open().args[0], /codex-app-terminal\.js$/)
  assert.equal(checks, 1)
  opts.desktop = () => false
  opts.shared = () => null
  assert.ok(!open().args.includes('--remote'))
})
