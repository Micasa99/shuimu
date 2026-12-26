import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { desktopInput, desktopStatus } from './codex-desktop.js'
import { preferred, t, useLang } from './lang.js'
import { controlSocket, desktopWriter, sessionBin } from './project.js'
import { openHistory } from './session-dialog.js'
import { turnCompleted } from './sessions.js'

function permissions(context) {
  const p = context?.sandbox_policy
  const networkAccess = !!p?.network_access
  let sandbox = { type: 'readOnly', networkAccess }
  if (p?.type === 'danger-full-access') sandbox = { type: 'dangerFullAccess' }
  if (p?.type === 'workspace-write') sandbox = { type: 'workspaceWrite', writableRoots: p.writable_roots || [], networkAccess,
    excludeTmpdirEnvVar: !!p.exclude_tmpdir_env_var, excludeSlashTmp: !!p.exclude_slash_tmp }
  return { sandbox, approvalPolicy: context?.approval_policy || 'on-request', approvalsReviewer: context?.approvals_reviewer || 'user' }
}

export function appThread(threadId, history, rpc, send, input, owns) {
  let context, attached = false, dirty = false, refreshing, pending, current, closed = false
  const seen = new Set(), receipts = new Map()
  const status = () => history.turn ? { type: 'active', activeFlags: [] } : { type: 'idle' }
  const notify = (method, params) => send({ method, params: { threadId, ...params } })
  const changed = () => new Error(t('Session changed. Reopen it before sending.'))
  function observe(event) {
    if (!event || closed) return
    if (event.type === 'turn_context') context = event.payload
    if (['task_started', 'turn_started', 'item_completed'].includes(event.type) ||
        turnCompleted('codex', { type: 'event_msg', payload: event })) dirty = true
    if (!pending) return
    input.observe(event)
    if (input.state === 'steered' || input.state === 'later') {
      if (event.item?.client_id && pending.clientId) receipts.set(event.item.client_id, pending.clientId)
      pending.finish(event.turn_id)
    }
  }
  // A read from a different process labels the open turn interrupted until its owner finishes it.
  function live(turn) {
    if (turn.id !== history.turn?.id) return turn
    return { ...turn, status: 'inProgress', completedAt: null, durationMs: null, error: null }
  }
  const recent = () => rpc('thread/turns/list', { threadId, limit: 2, itemsView: 'full' })
  const header = turn => ({ ...turn, items: [] })
  async function update() {
    await history.read(0)
    if (!attached || !dirty) return
    dirty = false
    const { data } = await recent()
    if (!attached || closed) return
    for (const raw of data.reverse()) {
      const turn = live(raw)
      const fresh = turn.id !== current?.id
      if (fresh) {
        if (turn.id !== data.at(-1).id) continue
        seen.clear()
        notify('thread/status/changed', { status: status() })
        notify('turn/started', { turn: { ...header(turn), status: 'inProgress' } })
      }
      for (const item of turn.items) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        const clientId = receipts.get(item.clientId)
        if (clientId) receipts.delete(item.clientId)
        const entry = { turnId: turn.id, item: clientId ? { ...item, clientId } : item }
        notify('item/started', { ...entry, startedAtMs: item.startedAtMs ?? Date.now() })
        notify('item/completed', { ...entry, completedAtMs: item.completedAtMs ?? Date.now() })
      }
      if (turn.status !== 'inProgress' && (fresh || current?.status === 'inProgress')) {
        notify('turn/completed', { turn: header(turn) })
        notify('thread/status/changed', { status: status() })
      }
      current = header(turn)
    }
  }
  const refresh = () => refreshing ??= update().finally(() => { refreshing = null })
  async function submit(method, params) {
    if (pending) throw new Error(desktopStatus('sending'))
    const turn = history.turn?.id
    if (!attached || closed || !owns()) throw changed()
    if (method === 'turn/steer' ? !turn || params.expectedTurnId !== turn : !!turn) throw changed()
    if (!params.input?.length || params.input.some(i => i.type !== 'text' || typeof i.text !== 'string' || i.text_elements?.length))
      throw new Error(t('Only plain text can be sent to Codex App.'))
    const text = params.input.map(i => i.text).join('\n')
    if (!text.trim()) throw changed()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(), 65000)
      function finish(id) {
        if (pending?.finish !== finish) return
        clearTimeout(timer)
        pending = null
        input.close()
        if (!id || (turn && turn !== id))
          return reject(new Error(desktopStatus(['permission', 'queued', 'failed', 'later'].includes(input.state) ? input.state : 'unknown')))
        resolve(method === 'turn/steer' ? { turnId: id } : { turn: { id, items: [], itemsView: 'full', status: 'inProgress' } })
      }
      pending = { finish, clientId: params.clientUserMessageId }
      input.send(text, turn).then(ok => { if (!ok || input.state === 'permission') finish() }, () => finish())
    })
  }
  async function request(method, params) {
    if (params.threadId !== threadId || closed) throw changed()
    if (method === 'thread/unsubscribe') {
      attached = false
      pending?.finish()
      return { status: 'unsubscribed' }
    }
    if (method === 'thread/resume') {
      attached = false
      await refresh()
      const [{ thread }, { data }] = await Promise.all([rpc('thread/read', { threadId, includeTurns: !params.excludeTurns }), recent()])
      if (thread.id !== threadId || !owns()) throw changed()
      current = data[0] && live(data[0])
      dirty = false
      seen.clear()
      for (const item of current?.items || []) seen.add(item.id)
      attached = true
      const { model, modelProvider, cwd, reasoningEffort } = thread
      return { thread: { ...thread, status: status(), turns: thread.turns.map(live) }, model, modelProvider, cwd, reasoningEffort,
        ...permissions(context), disabledPluginIds: [], runtimeWorkspaceRoots: [cwd], instructionSources: [], multiAgentMode: 'explicitRequestOnly' }
    }
    if (method === 'thread/turns/list') {
      const page = await rpc(method, params)
      return { ...page, data: page.data.map(live) }
    }
    if (method === 'turn/start' || method === 'turn/steer') {
      await refresh()
      return submit(method, params)
    }
    throw new Error(t('Use Codex App for this action.'))
  }
  function close() {
    closed = true
    attached = false
    pending?.finish()
    input.close()
  }
  return { observe, refresh, request, close }
}

export function frame(data, opcode = 1, masked = false) {
  const body = Buffer.from(data), n = body.length
  const head = Buffer.alloc(n < 126 ? 2 : n <= 65535 ? 4 : 10)
  head[0] = 128 | opcode
  head[1] = n < 126 ? n : n <= 65535 ? 126 : 127
  if (head.length === 4) head.writeUInt16BE(n, 2)
  if (head.length === 10) head.writeBigUInt64BE(BigInt(n), 2)
  if (!masked) return Buffer.concat([head, body])
  head[1] |= 128
  const mask = randomBytes(4)
  for (let i = 0; i < n; i++) body[i] ^= mask[i % 4]
  return Buffer.concat([head, mask, body])
}

export function decodeFrames(receive, masked = true) {
  let data = Buffer.alloc(0)
  return chunk => {
    data = Buffer.concat([data, chunk])
    while (data.length >= 2) {
      const op = data[0] & 15, l = data[1] & 127, offset = l < 126 ? 2 : l === 126 ? 4 : 10
      if ((data[0] & 240) !== 128 || !!(data[1] & 128) !== masked || ![1, 8, 9, 10].includes(op)) throw Error('Invalid frame')
      if (data.length < offset) return
      const n = offset === 2 ? l : offset === 4 ? data.readUInt16BE(2) : Number(data.readBigUInt64BE(2))
      if (n > (masked ? 16 : 128) * 1024 * 1024 || (op !== 1 && n > 125)) throw Error('Frame too large')
      const start = offset + (masked ? 4 : 0)
      if (data.length < start + n) return
      const body = data.subarray(start, start + n)
      if (masked) for (let i = 0; i < n; i++) body[i] ^= data[offset + i % 4]
      data = data.subarray(start + n)
      receive(op, body)
    }
  }
}

const acceptKey = key => createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')

async function daemon() {
  const socketPath = controlSocket()
  if (!socketPath) return null
  const key = randomBytes(16).toString('base64')
  return new Promise(resolve => {
    const req = request({ socketPath, path: '/', agent: false, headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': 13, 'Sec-WebSocket-Key': key,
    } })
    req.setTimeout(1200, () => req.destroy())
    req.on('error', () => resolve(null)).on('response', res => { res.destroy(); resolve(null) })
    req.on('upgrade', (res, socket, head) => {
      socket.setTimeout(0)
      socket.on('error', () => socket.destroy())
      if (res.statusCode !== 101 || res.headers['sec-websocket-accept'] !== acceptKey(key)) {
        socket.destroy()
        return resolve(null)
      }
      if (head.length) socket.unshift(head)
      resolve(socket)
    })
    req.end()
  })
}

function backendFor(upstream, receive, stop) {
  if (upstream && !upstream.destroyed) {
    const decode = decodeFrames((op, body) => {
      if (op === 8) return stop()
      if (op === 9) upstream.write(frame(body, 10, true))
      if (op === 1) receive(body)
    }, false)
    upstream.on('close', stop).on('data', chunk => { try { decode(chunk) } catch { stop() } })
    return { write: line => upstream.write(frame(line, 1, true)), close: () => upstream.destroy() }
  }
  const child = spawn(sessionBin('codex'), ['app-server', '--stdio'], { stdio: ['pipe', 'pipe', 'ignore'] })
  child.on('error', stop).on('exit', stop)
  child.stdin.on('error', stop)
  createInterface({ input: child.stdout }).on('line', receive)
  return { write: line => child.stdin.write(line + '\n'), close: () => child.kill() }
}

function connect(socket, head, threadId, history, owns, upstream) {
  const calls = new Map()
  const send = m => { if (!socket.destroyed) socket.write(frame(JSON.stringify(m))) }
  const forward = m => backend.write(JSON.stringify(m))
  const stop = () => socket.destroy()
  function rpc(method, params) {
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { calls.delete(id); reject(Error('Codex timed out')) }, 20000)
      calls.set(id, m => {
        clearTimeout(timer)
        calls.delete(id)
        if (m.error) reject(Error(m.error.message))
        else resolve(m.result)
      })
      forward({ method, id, params })
    })
  }
  const app = appThread(threadId, history, rpc, send, desktopInput(threadId), owns)
  const timer = setInterval(() => app.refresh().catch(stop), 350)
  socket.once('close', () => {
    clearInterval(timer)
    app.close()
    for (const done of calls.values()) done({ error: { message: 'Disconnected' } })
    backend.close()
  })
  const backend = backendFor(upstream, line => {
    try {
      const m = JSON.parse(line)
      if (calls.has(m.id)) calls.get(m.id)(m)
      else if (!socket.destroyed) socket.write(frame(line))
    } catch { stop() }
  }, stop)
  const decode = decodeFrames((op, body) => {
    if (op === 8) return socket.end(frame(body, 8))
    if (op === 9) return socket.write(frame(body, 10))
    if (op !== 1) return
    const m = JSON.parse(body), { method, id, params } = m
    if (params?.threadId !== threadId) return forward(m)
    if (['account/rateLimits/read', 'app/installed', 'app/read'].includes(method)) delete params.threadId
    if (method === 'thread/turns/list' || (/^(thread|turn)\//.test(method) &&
        !/\/(read|list|get)$/.test(method) && method !== 'thread/readState/update')) {
      app.request(method, params).then(result => send({ id, result }), e => send({ id, error: { code: -32600, message: e.message } }))
    } else forward(m)
  })
  const read = chunk => { try { decode(chunk) } catch { stop() } }
  socket.on('data', read)
  if (head.length) read(head)
  return app
}

async function run([key, log]) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !/^[a-f0-9-]{36}$/.test(key) || !log?.endsWith(key + '.jsonl')) return 1
  useLang(preferred())
  const owns = () => desktopWriter({ kind: 'codex', key, log })
  let socket, app, upstream
  const history = await openHistory(log, event => app?.observe(event))
  const dir = mkdtempSync('/tmp/shuimu-codex-'), path = dir + '/cli.sock'
  const server = createServer((req, res) => res.writeHead(403).end())
  server.on('upgrade', (req, client, head) => {
    const token = req.headers['sec-websocket-key']
    if (socket || !token || req.headers.origin || req.headers.upgrade?.toLowerCase() !== 'websocket') return client.destroy()
    socket = client
    client.on('error', () => client.destroy())
    const digest = acceptKey(token)
    client.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + digest + '\r\n\r\n')
    app = connect(client, head, key, history, owns, upstream)
  })
  try {
    upstream = await daemon()
    server.listen(path)
    await once(server, 'listening')
    const cli = spawn(sessionBin('codex'), ['resume', '--remote', 'unix://' + path, '-c', 'tui.alternate_screen="always"', key], { stdio: 'inherit' })
    const stop = () => cli.kill()
    const signals = ['SIGHUP', 'SIGTERM', 'SIGINT']
    for (const signal of signals) process.once(signal, stop)
    try {
      const [code] = await once(cli, 'exit')
      return code ?? 1
    } finally {
      for (const signal of signals) process.off(signal, stop)
    }
  } finally {
    app?.close()
    socket?.destroy()
    upstream?.destroy()
    server.close()
    await history.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(code => { process.exitCode = code }, () => { process.exitCode = 1 })
