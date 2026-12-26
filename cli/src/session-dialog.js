import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { DIR, keep, readJson } from './home.js'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { codexUserText, sessionLogPath, sha256, textParts, turnCompleted, visibleUserText } from './sessions.js'
import { maskSecrets } from './secrets.js'
import { edit, field, fit, keyReader, plain, rowBy, width } from './term.js'
import { cliInput } from './cli-live.js'
import { desktopInput, desktopStatus } from './codex-desktop.js'
import { flow, rich } from './rich.js'
import { bold, dim, lagoon } from './ui.js'
import { sessionBin, typed } from './project.js'
import { preferred, t, useLang } from './lang.js'
import { clientName } from './people.js'

export function visibleMessage(record) {
  // Claude Code's log: what its person typed and what it said, without tools, a subagent's own talk or the client's notes
  if (['user', 'assistant'].includes(record?.type) && record.message) {
    if (record.isSidechain || record.isMeta || record.isCompactSummary) return null
    const text = textParts(record.message.content).filter(part => record.type === 'assistant' || typed(part)).map(part => record.type === 'user' ? visibleUserText(part) : part).join('\n')
    return text.trim() ? { role: record.type, text: plain(maskSecrets(text), true).trim() } : null
  }
  const msg = record?.payload
  if (record?.type !== 'response_item' || msg?.type !== 'message' || !['user', 'assistant'].includes(msg.role)) return null
  if (msg.channel && !['commentary', 'final'].includes(msg.channel)) return null
  const text = msg.role === 'user' ? visibleUserText(codexUserText(msg.content)) : textParts(msg.content).join('\n')
  if (msg.role === 'user' && text.trimStart().startsWith('<turn_aborted>')) return null // Codex's note to its model that Esc was pressed
  return text.trim() ? { role: msg.role, text: plain(maskSecrets(text), true) } : null
}

export function runningAfter(running, record) {
  if (record?.type !== 'event_msg') return running
  if (['task_started', 'turn_started'].includes(record.payload?.type)) return true
  return turnCompleted('codex', record) ? false : running
}

export function turnProgress(turn, record) {
  const p = record?.payload
  if (!p) return turn
  if (record.type === 'event_msg' && ['task_started', 'turn_started'].includes(p.type)) {
    const time = Date.parse(record.timestamp)
    return { since: Number.isFinite(time) ? time : Date.now(), activity: 'started', id: p.turn_id, source: p.turn_attribution?.turn_trigger }
  }
  if (!turn) return null
  if (!runningAfter(true, record)) return turn.id && p.turn_id && p.turn_id !== turn.id ? turn : null
  if (record.type === 'event_msg' && p.type === 'item_completed' && p.item?.type === 'UserMessage' &&
      turn.id && p.turn_id === turn.id && !turn.inputHash) {
    return { ...turn, inputHash: sha256(textParts(p.item.content).join('\n')) }
  }
  if (record.type !== 'response_item') return turn
  switch (p.type) {
    case 'function_call': case 'custom_tool_call':
      return { ...turn, activity: 'tool', tool: typeof p.name === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(p.name) ? p.name : '' }
    case 'function_call_output': case 'custom_tool_call_output':
      return { ...turn, activity: 'returned' }
    case 'reasoning':
      return { ...turn, activity: 'processing' }
    case 'message':
      return p.role === 'assistant' && (!p.channel || ['commentary', 'final'].includes(p.channel))
        ? { ...turn, activity: 'reply' } : turn
    default: return turn
  }
}

export const maySend = (turn, ownedId) => !turn || (!!ownedId && turn.id === ownedId)
export const matchesSubmission = (turn, sent) => !!turn?.id && turn.source === 'queue' &&
  !!turn.inputHash && turn.inputHash === sent.hash && turn.since >= sent.at

export function ownerPrompt(turn, queuedAt, now = Date.now(), ownedId = null) {
  if (!turn && queuedAt === null) return '› '
  const seconds = Math.max(0, Math.floor((now - (turn?.since ?? queuedAt)) / 1000))
  if (!turn) return t('Queued · waiting for Codex · {n}s', { n: seconds }) + ' '
  let detail = t('Turn started')
  if (turn.activity === 'tool') detail = t('Tool called') + (turn.tool ? ' ' + turn.tool : '')
  else if (turn.activity === 'returned') detail = t('Tool returned')
  else if (turn.activity === 'processing') detail = t('Processing')
  else if (turn.activity === 'reply') detail = t('Reply updated')
  const state = t('Working · {n}s · {detail}', { n: seconds, detail })
  return state + ' · ' + (maySend(turn, ownedId) ? t('Type to follow up') : t('View only')) + ' '
}

export async function openHistory(path, observe) {
  const file = await open(path, 'r')
  let offset = 0, carry = '', turn = null, starts = 0
  const decoder = new TextDecoder(), buf = Buffer.alloc(65536)
  async function read(limit = Infinity) {
    const messages = [], { size } = await file.stat()
    while (offset < size) {
      const { bytesRead } = await file.read(buf, 0, Math.min(buf.length, size - offset), offset)
      if (!bytesRead) break
      offset += bytesRead
      const lines = (carry + decoder.decode(buf.subarray(0, bytesRead), { stream: true })).split('\n')
      carry = lines.pop()
      for (const line of lines) {
        let row
        try { row = JSON.parse(line) } catch { continue }
        const receipt = observe?.(row?.type === 'event_msg' ? row.payload : row)
        const next = turnProgress(turn, row)
        if (row?.type === 'event_msg' && ['task_started', 'turn_started'].includes(row.payload?.type)) starts++
        turn = next
        if (limit === 0) continue
        const message = receipt ? { role: 'user', text: plain(maskSecrets(receipt), true) } : visibleMessage(row)
        if (message) {
          messages.push(message)
          if (messages.length > limit) messages.shift()
        }
      }
    }
    return messages
  }
  return { read, get turn() { return turn }, get starts() { return starts }, close: () => file.close() }
}

let client = 'Codex'
const label = m => m.role === 'user' ? t('you') : client
async function preview(messages, history, canChat, title, channel) {
  const { stdin, stdout } = process
  const keys = keyReader()
  let top = Infinity, lines, columns, last = 0, was = [], draft = { text: '', at: 0 }
  let closed = false, sending = false, shownState
  function draw() {
    if (closed) return
    if (!lines || columns !== stdout.columns) {
      columns = stdout.columns || 80
      const wide = Math.max(1, Math.min(columns - 3, 110))
      lines = messages.flatMap(m => [m.role === 'user' ? lagoon('● ' + label(m)) : bold('◆ ' + label(m)), ...rich(m.text, { cols: wide }).flatMap(l => flow(l.text, wide, l.hang)).map(l => '  ' + l), ''])
      was = []
      if (!lines.length) lines = [t('No conversation messages yet.')]
    }
    // whose conversation this is stays at the top, however far one reads
    const context = channel?.title || (channel ? 'Codex App · ' + t(history.turn ? 'working' : 'idle') : client)
    const head = (stdout.rows || 24) >= 10 ? [bold(fit(plain(title) || t('Untitled session'), Math.max(8, columns - width(context) - 6))) + dim(' · ' + context), dim('─'.repeat(columns - 1))] : []
    const high = stdout.rows || 24
    const input = channel && field(draft.text, draft.at, Math.max(1, columns - 3), Math.max(1, Math.min(5, high - 3)))
    const height = Math.max(1, high - 2 - head.length - (input ? input.rows.length : 0))
    const next = Math.max(0, lines.length - height)
    top = top >= last ? next : Math.min(top, next)
    last = next
    shownState = channel?.state
    const hint = channel?.status ? channel.status() : channel ? desktopStatus(shownState, !!history.turn)
      : canChat ? t('History · ↑↓ PgUp PgDn · Home End · Enter chat · Space back')
      : t('Original session · Read-only · ↑↓ PgUp PgDn · Space back')
    const place = last ? `${Math.round(100 * top / last)}% ` : ''
    const page = [...head, ...lines.slice(top, top + height)]
    while (page.length < head.length + height) page.push('')
    if (input) page.push(...input.rows.map((r, i) => (i ? '  ' : '› ') + r))
    page.push(dim(fit(place + hint, columns - 1)))
    while (page.length < was.length) page.push('')
    // one frame, and in it the rows that changed: nothing flickers while a key is held
    const text = page.map((r, i) => (r === was[i] ? '' : `\x1b[${i + 1};1H\x1b[2K${r}`)).join('')
    const cursor = input ? `\x1b[${head.length + height + input.row + 1};${input.column + 3}H\x1b[?25h` : ''
    if (text || cursor) stdout.write('\x1b[?2026h\x1b[?7l' + text + '\x1b[?7h' + cursor + '\x1b[?2026l')
    was = page
  }
  stdin.setEncoding('utf8')
  stdin.setRawMode(true)
  stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[?2004h')
  const again = () => { was = []; stdout.write('\x1b[2J'); draw() }
  stdout.on('resize', again)
  let reading
  const refresh = () => {
    const turn = history.turn
    return reading ??= history.read().then(more => {
      if (more.length) { messages.push(...more); lines = null }
      if (more.length || (channel && (shownState !== channel.state || turn !== history.turn))) draw()
    }).finally(() => { reading = null })
  }
  const follow = setInterval(() => refresh().catch(() => {}), 700)
  try {
    draw()
    for await (const chunk of stdin) { let moved = false; for (const k of keys(chunk)) {
      if (channel && !['wheelUp', 'wheelDown', 'pageUp', 'pageDown'].includes(k.name)) {
        if (['escape', 'interrupt', 'eof'].includes(k.name)) return 0
        if (k.name === 'enter') {
          const message = draft.text.trim()
          if (message === '/exit' || message === '/quit') return 0
          if (!message || sending) continue
          await refresh()
          const turn = history.turn?.id
          sending = true
          draft = { text: '', at: 0 }
          channel.send(message, turn).then(sent => {
            if (!sent) {
              const prefix = message + (draft.text ? '\n' : '')
              draft = { text: prefix + draft.text, at: prefix.length + draft.at }
            }
          }).finally(() => { sending = false; draw() })
          top = Infinity
        } else if (['up', 'down'].includes(k.name)) draft = rowBy(draft, k.name === 'up') || draft
        else draft = edit(draft, k)
        moved = true
        continue
      }
      if (k.pasted) continue
      if (canChat && k.name === 'enter') return 42
      if (['escape', 'interrupt', 'eof'].includes(k.name) || [' ', 'q'].includes(k.text)) return 0
      const page = Math.max(1, stdout.rows - 5)
      const step = { up: -1, down: 1, wheelUp: -3, wheelDown: 3, pageUp: -page, pageDown: page, home: -Infinity, end: Infinity }[k.name]
      if (step !== undefined) { top = Math.max(0, Math.min(last, Math.min(top, last) + step)); moved = true }
    } if (moved) draw() }
  } finally {
    closed = true
    channel?.close()
    clearInterval(follow)
    stdout.off('resize', again)
    if (!stdin.destroyed) stdin.setRawMode(false)
    stdout.write('\x1b[?2004l\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l')
  }
  return 0
}

export async function enqueue(key, message) {
  return new Promise((resolve, reject) => {
    const child = spawn(sessionBin('codex'), ['queue', '--thread', key, '--message', message], { stdio: 'ignore' })
    child.once('error', reject)
    child.once('close', code => resolve(code === 0))
  })
}

async function chat(history, messages, key) {
  const { stdin, stdout } = process
  const show = m => stdout.write(label(m) + '\n' + m.text + '\n\n')
  messages.slice(-2).forEach(show)
  stdout.write(t('Shuimu live view · original Codex session. Output follows the session log. /exit to return.') + '\n')
  const input = new PassThrough()
  input.isTTY = true
  input.setRawMode = value => stdin.setRawMode(value)
  const rl = createInterface({ input, output: stdout, terminal: true, prompt: '› ' })
  const ownership = join(DIR, 'terminal', 'turns', sha256(key) + '.json')
  let ownedId = readJson(ownership)?.turn, submissions = []
  let refresh, waitingForStart = null, queuedAt = null, lastPrompt
  const readOnly = () => !maySend(history.turn, ownedId)
  function claimSubmittedTurn() {
    const match = submissions.findIndex(sent => matchesSubmission(history.turn, sent))
    if (match < 0) return
    ownedId = history.turn.id
    submissions.splice(match, 1)
    try { keep(ownership, { turn: ownedId }) } catch {}
  }
  function prompt() {
    lastPrompt = fit(ownerPrompt(history.turn, queuedAt, Date.now(), ownedId), Math.max(8, (stdout.columns || 80) - 2))
    rl.setPrompt(lastPrompt)
    rl.prompt(true)
  }
  const forward = bytes => {
    if (!readOnly()) input.write(bytes)
    else if (bytes.includes(3) || bytes.includes(4)) rl.close()
  }
  const tick = () => {
    if (!refresh) {
      const was = readOnly(), previousTurn = history.turn, previousStarts = history.starts
      refresh = history.read().then(batch => {
        claimSubmittedTurn()
        if (waitingForStart !== null && history.starts !== waitingForStart) {
          waitingForStart = null
          queuedAt = null
        }
        const changed = fit(ownerPrompt(history.turn, queuedAt, Date.now(), ownedId), Math.max(8, (stdout.columns || 80) - 2)) !== lastPrompt
        if (!rl.closed && (batch.length || changed)) {
          if (readOnly() && !was) rl.write(null, { ctrl: true, name: 'u' })
          stdout.write('\r\x1b[2K')
          batch.forEach(show)
          if ((previousTurn || history.starts !== previousStarts) && !history.turn) stdout.write(t('Turn ended · you can type again') + '\n')
          prompt()
        }
      }).catch(() => rl.close()).finally(() => { refresh = null })
    }
    return refresh
  }
  stdin.on('data', forward)
  const timer = setInterval(tick, 250)
  try {
    prompt()
    for await (const line of rl) {
      if (line.trim() === '/exit') { rl.close(); break }
      await tick()
      if (line.trim() && !readOnly()) {
        waitingForStart = history.starts
        queuedAt = Date.now()
        const submission = { at: queuedAt, hash: sha256(line) }
        const sent = await enqueue(key, line).catch(() => false)
        if (sent) {
          submissions.push(submission)
          if (submissions.length > 64) submissions.shift()
          claimSubmittedTurn()
        } else { waitingForStart = null; queuedAt = null }
        stdout.write((sent ? t('Queued in this session.') : t('Codex could not queue the message.')) + '\n')
      }
      prompt()
    }
  } finally {
    clearInterval(timer)
    stdin.off('data', forward)
    rl.close()
    input.destroy()
    stdin.setRawMode(false)
    stdin.pause()
    await refresh
  }
  return 0
}

async function run([log, title, mode, kind, key, pid]) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !['codex', 'claude-code'].includes(kind) || !['live','desktop','chat','preview','view'].includes(mode) || (['desktop','chat'].includes(mode) && kind !== 'codex') || !/^[a-f0-9-]{36}$/.test(key)) return 1
  useLang(preferred())
  client = clientName(kind)
  const channel = mode === 'live' ? cliInput(kind, key, Number(pid)) : mode === 'desktop' ? desktopInput(key) : null
  const history = await openHistory(log || sessionLogPath(kind, key), channel?.observe)
  try {
    const messages = await history.read(mode === 'chat' ? 2 : Infinity)
    return mode === 'chat' ? await chat(history, messages, key) : await preview(messages, history, mode === 'preview', title || '', channel)
  } finally { await history.close() }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  run(process.argv.slice(2)).then(code => { process.exitCode = code }, () => { console.error(t('Cannot read the session history.')); process.exitCode = 1 })
