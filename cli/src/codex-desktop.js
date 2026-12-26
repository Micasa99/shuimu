import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { VERSION } from './home.js'
import { sessionBin } from './project.js'
import { turnCompleted } from './sessions.js'
import { t } from './lang.js'

async function submit(threadId, text, clientUserMessageId) {
  const child = spawn(sessionBin('codex'), ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 10000 })
  child.on('error', () => {})
  child.stdin.on('error', () => {})
  const write = data => child.stdin.write(JSON.stringify(data) + '\n')
  let sent = false
  try {
    write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'shuimu', title: 'Shuimu', version: VERSION }, capabilities: { experimentalApi: true } } })
    for await (const line of createInterface({ input: child.stdout })) {
      const m = JSON.parse(line)
      if (m.id === 1 && !sent && m.result) {
        write({ method: 'initialized' })
        sent = true
        write({ id: 2, method: 'thread/queue/add', params: { threadId, clientUserMessageId, input: [{ type: 'text', text, text_elements: [] }] } })
      } else if (m.id === 2 && m.result?.queuedSubmission?.clientUserMessageId === clientUserMessageId) return 'queued'
      else if ((m.id === 1 || m.id === 2) && m.error) return 'failed'
    }
  } catch {} finally { child.kill() }
  return sent ? 'unknown' : 'failed'
}

const script = fileURLToPath(new URL('./codex-steer.jxa', import.meta.url))
function steer(thread, text, signal) {
  return new Promise(resolve => {
    const child = execFile('/usr/bin/osascript', ['-l', 'JavaScript', script, thread], { timeout: 60000, signal },
      (error, out) => resolve(error ? false : out.trim() === 'permission' ? 'permission' : out.trim() === 'pressed'))
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(text))
  })
}

export function desktopInput(thread) {
  let state = '', pending
  const close = () => pending?.controller.abort()
  return {
    get state() { return state },
    close,
    observe(p) {
      if (!pending || !p) return
      if (pending.turn && (p.turn_id === pending.turn || !p.turn_id) && turnCompleted('codex', { type: 'event_msg', payload: p })) close()
      if (pending.turn && p.turn_id !== pending.turn && ['task_started', 'turn_started'].includes(p.type)) close()
      if (p.type !== 'item_completed' || p.thread_id !== thread || !p.turn_id ||
          p.item?.type !== 'UserMessage' || p.item.client_id !== pending.id) return
      state = p.turn_id === pending.turn ? 'steered' : 'later'
      close()
      pending = null
    },
    async send(message, turn, queue = submit, press = steer) {
      if (state === 'sending' || state === 'locating') return false
      const id = randomUUID(), controller = new AbortController()
      const text = turn ? message + ' [Shuimu ' + id.slice(-12) + ']' : message
      pending = { id, turn, controller }
      state = 'sending'
      const result = await queue(thread, text, id).catch(() => 'unknown')
      if (pending?.id !== id) return true
      state = result
      if (result === 'failed') { pending = null; return false }
      if (result === 'queued' && turn && !controller.signal.aborted) {
        state = 'locating'
        const pressed = await press(thread, text, controller.signal).catch(() => false)
        if (pending?.id === id) state = pressed === true ? 'waiting' : pressed === 'permission' ? 'permission' : 'queued'
      }
      return true
    },
  }
}

export function desktopStatus(state, running) {
  switch (state) {
    case 'sending': return t('Sending to Codex App…')
    case 'locating': return t('Queued · Waiting for Steer in the app…')
    case 'failed': return t('Not sent · Check Codex and retry')
    case 'unknown': return t('Delivery unknown · Check the app before retrying')
    case 'queued': return t('Queued · Check the app to steer')
    case 'permission': return t('Queued · Allow Accessibility on the host to steer')
    case 'waiting': return t('Steer requested · Waiting for Codex')
    case 'steered': return t('Received in the original turn')
    case 'later': return t('Received in a new turn')
    default: return running ? t('Enter to steer in Codex App · May queue · Esc back') : t('Enter to send to Codex App · Esc back')
  }
}
