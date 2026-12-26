// A site of more than one process. WORKERS=1 (the default) runs it as it always ran: one process, no cluster at all.
// Anything higher starts that many workers under cluster's primary, which keeps the one listening socket and hands each
// connection on, so the workers share a port and each runs the whole site.
//
// Two things the workers cannot share are memory and the moment. A long poll on a table parks in the worker that took
// it, and the post that answers it may land in another: the primary relays the wake. And what must happen once — a mail
// sent, a credit paid, a board rewritten — happens in the oldest living worker, whose id every worker can work out from
// the same list. The database, which they all open, is the one thing they agree on.
import cluster, { type Worker } from 'node:cluster'

export const WORKERS = Math.max(1, Number(process.env.WORKERS) || 1)
export const MULTI = WORKERS > 1
// How long a stopping site lets what it is answering finish (src/server.ts), in seconds: nginx's proxy timeouts
// (deploy/nginx-shuimu.conf), so a clone or push under way when a swap stops the old release is not cut.
export const STOP_GRACE = Math.max(1, Number(process.env.STOP_GRACE) || 300)

// This worker's own polls; registered by whoever holds them (rooms.ts, and the channels: talk.ts). Each listener is
// given every key and knows its own.
const locals: ((key: string) => void)[] = []
export const onWake = (f: (key: string) => void) => void locals.push(f)
const local = (key: string) => { for (const f of locals) f(key) }
// A wake for the other workers alone, from one that has seen to its own polls already.
export function wakeOthers(key: string) {
  if (!MULTI || cluster.isPrimary) return
  // a channel closed under a worker on its way down throws, and a wake is no reason to fail a request
  try { process.send?.({ wake: key }) } catch { /* the primary is gone; this worker is on its own */ }
}
// A wake runs here and, when there are others, in every one of them.
export function wakeAll(key: string) {
  local(key)
  wakeOthers(key)
}

// The oldest living worker: the lowest id in the list, worked out the same way by everyone the primary tells.
let leader = 0
// Until the primary has said who leads, no worker sweeps: two of them would send the same mail twice, and waiting a
// moment costs nothing (the first sweep is 30 s away).
export const isSweeper = () => !MULTI || cluster.isPrimary || leader === cluster.worker?.id

if (MULTI && !cluster.isPrimary) {
  process.on('message', (m: { leader?: unknown; wake?: unknown }) => {
    if (m && typeof m === 'object') {
      if (typeof m.leader === 'number') leader = m.leader
      if (typeof m.wake === 'string') local(m.wake)
    }
  })
}

// The primary: it forks the workers, keeps one of them leading, starts another when one goes, and carries a wake from
// the worker that raised it to the rest. It serves nothing itself.
export function primary() {
  let leaving = false
  const started = new Map<number, number>() // worker id -> when it was forked
  let fast = 0 // how many in a row have gone before they could serve anything
  const fork = () => { const w = cluster.fork(); started.set(w.id as number, Date.now()); return w }
  // A send to a worker whose channel closed under it comes back as an error event on the worker, not a throw: without a
  // listener that event is an uncaught exception and takes the primary down with the workers it was stopping. EPIPE on
  // the way out is the ordinary case and is no news; anything else is worth a line.
  cluster.on('fork', w => w.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EPIPE') console.error(`worker ${w.process.pid}: ${e.message}`) }))
  // a worker on its way out closes its channel before its exit is reported: sending to it is EPIPE, which is no news
  const tell = (w: Worker, m: object) => { try { if (w.isConnected()) w.send(m) } catch { /* gone */ } }
  const elect = () => {
    const ids = Object.keys(cluster.workers ?? {}).map(Number).filter(n => n > 0)
    const lead = ids.length ? Math.min(...ids) : 0
    for (const w of Object.values(cluster.workers ?? {})) if (w) tell(w, { leader: lead })
  }
  cluster.on('online', elect)
  cluster.on('message', (from, m: { wake?: unknown }) => {
    if (!m || typeof m.wake !== 'string') return
    for (const w of Object.values(cluster.workers ?? {})) if (w && w !== from) tell(w, { wake: m.wake })
  })
  cluster.on('exit', (w, code, signal) => {
    elect()
    if (leaving || w.exitedAfterDisconnect) return
    // A worker that falls over is replaced, after a pause, so one that falls over as it starts is not a fork bomb. One
    // that keeps falling over as it starts is not going to start: after 20 in a row it stops, and says so once, since
    // nothing else would ever say why the site is down. A worker that stays up a while is a fresh count.
    const id = w.id as number, lived = Date.now() - (started.get(id) ?? Date.now())
    started.delete(id)
    fast = lived < 10_000 ? fast + 1 : 0
    if (fast > 20) return void console.error(`worker ${w.process.pid} exited 21 times in a row as it started; not starting another`)
    console.error(`worker ${w.process.pid} exited (${signal ?? code}) after ${Math.round(lived / 1000)}s; another starts in 5 s`)
    setTimeout(() => { if (!leaving) started.set(cluster.fork().id as number, Date.now()) }, 5000).unref()
  })
  // stack.sh stops the site with SIGTERM: each worker answers its own long polls, finishes what it is answering and
  // closes (STOP_GRACE at most), and this waits for them rather than leaving them to be killed.
  const stop = (signal: string) => {
    if (leaving) return process.exit(1)
    leaving = true
    const ws = Object.values(cluster.workers ?? {}).filter(w => w)
    console.log(`${signal}: stopping ${ws.length} worker${ws.length === 1 ? '' : 's'}; up to ${STOP_GRACE} s`)
    if (!ws.length) return process.exit(0)
    let left = ws.length
    cluster.on('exit', () => { if (!--left) process.exit(0) })
    for (const w of ws) w!.process.kill('SIGTERM')
    setTimeout(() => process.exit(0), (STOP_GRACE + 1) * 1000).unref()
  }
  process.once('SIGTERM', () => stop('SIGTERM'))
  process.once('SIGINT', () => stop('SIGINT'))
  for (let i = 0; i < WORKERS; i++) fork()
}

// 按一个键等：群聊、监听和长轮询停在这里，消息写下之后叫醒（可能写在另一个进程里）。
const waiting = new Map<string, Set<() => void>>()
onWake(key => {
  for (const f of waiting.get(key) ?? []) f()
  waiting.delete(key)
})
// 先登记再读：读和等之间提交的内容不会漏掉。
export function subscribeWake(key: string, done: () => void) {
  const set = waiting.get(key) ?? new Set<() => void>()
  waiting.set(key, set.add(done))
  return () => {
    set.delete(done)
    if (!set.size && waiting.get(key) === set) waiting.delete(key)
  }
}
