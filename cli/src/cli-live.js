import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { readJson } from './home.js'
import { t } from './lang.js'
import { sha256 } from './sessions.js'
import { claudeAgents } from './project.js'
import { steerTurn } from './codex-control.js'

function owned(path, type, mask) {
  const stat = lstatSync(path)
  return stat.uid === process.getuid() && !(stat.mode & mask) && stat[type]()
}

function inbox(pid, threadId) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !process.getuid) return
  const dir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions')
  const file = join(dir, pid + '.json')
  if (!owned(dir, 'isDirectory', 0o022) || !owned(file, 'isFile', 0o022)) return
  const meta = readJson(file), path = meta?.messagingSocketPath
  if (meta?.pid !== pid || meta.sessionId !== threadId || meta.kind !== 'interactive' || meta.peerProtocol !== 1 ||
      typeof path !== 'string' || !path.startsWith('/') || basename(path) !== pid + '.sock' ||
      !owned(dirname(path), 'isDirectory', 0o077) || !owned(path, 'isSocket', 0o077)) return
  const peers = claudeAgents()?.filter(a => a.sessionId === threadId)
  if (peers?.length !== 1 || peers[0].pid !== pid || peers[0].kind !== 'interactive') return
  const key = join(dir, pid + '.' + sha256(path) + '.key')
  if (!owned(key, 'isFile', 0o077)) return
  const auth = readJson(key)
  if (!auth?.peerToken || !meta.procStart || meta.procStart !== auth.procStart) return
  return { path, token: auth.peerToken }
}

async function sendClaude({ pid, threadId, text, id }, signal) {
  const peer = inbox(pid, threadId)
  if (!peer || signal.aborted) return 'failed'
  return new Promise(resolve => {
    const socket = connect(peer.path)
    let sent = false
    const stop = () => socket.destroy()
    signal.addEventListener('abort', stop, { once: true })
    socket.on('error', stop).setTimeout(3000, stop)
    socket.on('close', () => {
      signal.removeEventListener('abort', stop)
      resolve(sent ? 'waiting' : 'failed')
    })
    socket.on('connect', () => {
      if (signal.aborted) return stop()
      const auth = JSON.stringify({ type: 'auth', token: peer.token })
      const message = { type: 'user', message: { role: 'user', content: '[Shuimu] ' + text }, priority: 'next', msgV: 1, msg_id: id }
      sent = true
      socket.end(auth + '\n' + JSON.stringify(message) + '\n')
    })
  })
}

export function cliInput(kind, key, pid, submit = kind === 'codex' ? steerTurn : sendClaude) {
  const codex = kind === 'codex', controller = new AbortController()
  const pending = new Map()
  let state = '', latest, sending = false
  return {
    title: codex ? 'Codex CLI' : 'Claude Code CLI',
    get state() { return state },
    close: () => controller.abort(),
    status() {
      if (state === 'sending') return t('Sending to the running session…')
      if (state === 'failed') return t('Not sent · Check the original session · Esc back')
      if (state === 'unknown') return t('Delivery unknown · Check the original session before retrying')
      if (state === 'waiting') return codex ? t('Steer requested · Waiting for Codex') : t('Awaiting receipt · Claude Code may ask for approval')
      if (state === 'steered') return t('Received in the original turn')
      if (state === 'received') return codex ? t('Received in the original turn') : t('Received by the original Claude Code session')
      return t('Enter to follow up · Esc back')
    },
    observe(row) {
      if (!pending.size || !row) return
      const attachment = row.type === 'attachment' && row.attachment?.type === 'queued_command'
      const origin = row.type === 'user' ? row.origin : attachment ? row.attachment.origin : null
      const id = codex ? row.item?.client_id : origin?.msg_id
      const sent = pending.get(id)
      if (!sent) return
      if (codex) {
        if (row.type !== 'item_completed' || row.thread_id !== key || row.turn_id !== sent.turn || row.item.type !== 'UserMessage') return
      } else if (row.isSidechain || row.sessionId !== key || origin.kind !== 'peer') return
      if (latest === id) state = attachment ? 'steered' : 'received'
      pending.delete(id)
      if (!codex) return sent.text
    },
    async send(text, turn) {
      if (sending || controller.signal.aborted) return false
      if (codex && !turn) { state = 'failed'; return false }
      const id = randomUUID()
      if (pending.size >= 64) pending.delete(pending.keys().next().value)
      pending.set(id, { text, turn })
      latest = id
      state = 'sending'
      sending = true
      const params = codex
        ? { threadId: key, expectedTurnId: turn, clientUserMessageId: id, input: [{ type: 'text', text, text_elements: [] }] }
        : { threadId: key, pid, text, id }
      const result = await submit(params, controller.signal).catch(() => 'failed')
      sending = false
      if (!pending.has(id)) return true
      state = result
      if (state === 'failed') pending.delete(id)
      return state !== 'failed'
    },
  }
}
